import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {publicPaymentAvailability,savePaymentAvailability,validatePaymentAvailability} from '../payment-availability.js';
import availabilityRoutes from '../payment-availability-routes.js';
import {createNorthSession,confirmNorthSession} from '../north-payments.js';
import {directNorthPayment} from '../north-direct.js';
import {runNorthRecurring} from '../north-recurring-worker.js';
import {seal} from '../north-core.js';
import {invoiceSolanaSettings} from '../north-invoice-routes.js';

after(async()=>{await pool.end();await northStore.end();});
const admin=body=>({user:{id:'fixture-admin',role:'super_admin'},ip:'127.0.0.1',body});
test('availability is fail-closed and public data contains only the approved fields',()=>{
 assert.deepEqual(publicPaymentAvailability(null),{success:true,card:'coming_soon',ebt:'coming_soon',solana_pay:'available',version:0});
 assert.deepEqual(publicPaymentAvailability({card_status:'unexpected',ebt_status:'available',version:4,private_key:'must-not-escape'}),{success:true,card:'coming_soon',ebt:'available',solana_pay:'available',version:4});
});
test('only an unimpersonated Super Admin may set recognized payment statuses',()=>{
 const body={card:'coming_soon',ebt:'available',version:0};
 assert.throws(()=>validatePaymentAvailability({body}),e=>e.status===401);
 for(const role of ['admin','merchant_owner','merchant_admin','ambassador','customer'])assert.throws(()=>validatePaymentAvailability({body,user:{role}}),e=>e.status===403);
 assert.throws(()=>validatePaymentAvailability({...admin(body),merchantPreview:true}),e=>e.status===403);
 for(const b of [{...body,solana_pay:'unavailable'},{...body,version:'0'},{...body,version:-1},{...body,card:'yes'}])assert.throws(()=>validatePaymentAvailability(admin(b)),e=>e.status===400);
 assert.equal(validatePaymentAvailability(admin(body)),body);
});
test('availability updates reject stale versions and roll back if their audit fails',async()=>{
 let row={card_status:'coming_soon',ebt_status:'coming_soon',version:0},audits=0,failAudit=false;
 const store={getConnection:async()=>{let before;return {beginTransaction:async()=>{before=structuredClone(row);},commit:async()=>{},rollback:async()=>{row=before;},release:()=>{},query:async(sql,v)=>{
  if(sql.startsWith('SELECT')){assert.match(sql,/FOR UPDATE/);return [[structuredClone(row)]];}
  if(sql.startsWith('UPDATE')){Object.assign(row,{card_status:v[0],ebt_status:v[1],version:row.version+1});return [{}];}
  if(sql.includes('audit_logs')){if(failAudit)throw Error('Audit unavailable');audits++;assert.equal(v[0],'fixture-admin');return [{}];}throw Error('Unexpected fixture query');
 }};}};
 const first=await savePaymentAvailability(admin({card:'available',ebt:'coming_soon',version:0}),store);assert.equal(first.version,1);assert.equal(audits,1);
 await assert.rejects(savePaymentAvailability(admin({card:'coming_soon',ebt:'coming_soon',version:0}),store),e=>e.status===409);assert.equal(row.card_status,'available');
 failAudit=true;await assert.rejects(savePaymentAvailability(admin({card:'coming_soon',ebt:'available',version:1}),store),/Audit unavailable/);assert.equal(row.card_status,'available');assert.equal(row.ebt_status,'coming_soon');assert.equal(row.version,1);
});
test('coming-soon cards cannot create sessions, terminal payments or recurring cycles',async()=>{
 const old={query:northStore.query,conn:pool.getConnection,fetch:globalThis.fetch};let reads=0;
 northStore.query=async sql=>{assert.match(sql,/payment_availability_settings/);reads++;return [[{card_status:'coming_soon',version:0}]];};
 pool.getConnection=async()=>{throw Error('No invoice cycle may be claimed');};globalThis.fetch=async()=>{throw Error('No provider call may occur');};
 try{await assert.rejects(createNorthSession({kind:'order',id:'o1',merchantId:'m1',amount:1}),e=>e.code==='PAYMENT_COMING_SOON');await assert.rejects(directNorthPayment({id:'o1',merchantId:'m1',amount:1,mode:'terminal'}),e=>e.code==='NORTH_TERMINAL_INTEGRATION_REQUIRED');await runNorthRecurring();assert.equal(reads,2);}finally{northStore.query=old.query;pool.getConnection=old.conn;globalThis.fetch=old.fetch;}
});
test('existing card payment verification remains available after cards become coming soon',async()=>{
 const old={query:northStore.query,fetch:globalThis.fetch,secret:process.env.JWT_SECRET};process.env.JWT_SECRET='test-payment-availability-secret'.repeat(2);const secret=process.env.JWT_SECRET;let statusCalls=0;
 const attempt={id:'a1',state:'open',merchant_id:'m1',config_scope:'m1',amount_cents:100,checkout_id:'c1',profile_id:'p1',token_cipher:seal('fixture-session',secret)};
 northStore.query=async(sql,v)=>{if(sql.includes('FROM north_payment_attempts'))return [[attempt]];if(sql.includes('FROM north_merchant_configs'))return [[{scope_key:'m1',checkout_id:'c1',profile_id:'p1',private_key_cipher:seal('fixture-key',secret,'credential'),environment:'production',currency:'USD',enabled:0,certified:0}]];if(sql.startsWith('UPDATE north_payment_attempts')){assert.match(sql,/state IN \('open','declined','uncertain','approved'\)/);assert.equal(v[0],'approved');assert.equal(v.at(-1),attempt.id);return [{affectedRows:1}];}throw Error('Availability must not prevent existing settlement confirmation');};
 globalThis.fetch=async(url,o)=>{assert.equal(o.method,'GET');assert.ok(url.endsWith('/api/sessions/status'));statusCalls++;return {ok:true,json:async()=>({status:'Approved',body:{auth_resp:'00',auth_guid:'fixture-receipt',auth_amount:'1.00'}})};};
 try{assert.equal((await confirmNorthSession({kind:'order',id:'o1',merchantId:'m1',amount:1,attemptId:'a1'})).status,'paid');assert.equal(statusCalls,1);}finally{northStore.query=old.query;globalThis.fetch=old.fetch;if(old.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old.secret;}
});
test('the global Available status cannot bypass North production certification',async()=>{
 const old={query:northStore.query,secret:process.env.JWT_SECRET};process.env.JWT_SECRET='test-certification-gate-secret'.repeat(2);
 northStore.query=async sql=>{if(sql.includes('payment_availability_settings'))return [[{card_status:'available',version:1}]];if(sql.includes('card_gateway_availability'))return [[{provider:'north',enabled:1,version:1}]];if(sql.includes('north_merchant_configs'))return [[{scope_key:'m1',checkout_id:'c1',profile_id:'p1',private_key_cipher:seal('fixture-key',process.env.JWT_SECRET,'credential'),environment:'production',currency:'USD',enabled:1,certified:0}]];throw Error('Uncertified checkout cannot create an attempt');};
 try{await assert.rejects(createNorthSession({kind:'order',id:'o1',merchantId:'m1',amount:1}),e=>e.code==='NORTH_NOT_CONFIGURED');}finally{northStore.query=old.query;if(old.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old.secret;}
});
test('public availability works anonymously and EBT remains processor-verified rather than trusting browser approval codes',async()=>{
 const old=northStore.query;let ebt='coming_soon';northStore.query=async sql=>{assert.match(sql,/payment_availability_settings/);return [[{card_status:'coming_soon',ebt_status:ebt,version:0}]];};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-role'])req.user={id:'fixture',role:req.headers['x-test-role']};next();});app.use(availabilityRoutes);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const post=async(name,role)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-test-role':role}:{})},body:JSON.stringify({approval_code:'fake-browser-code'})});return {status:r.status,body:await r.json()};};
 try{assert.equal((await post('getPaymentAvailability')).body.card,'coming_soon');assert.equal((await post('savePaymentAvailability')).status,401);assert.equal((await post('processEBTPayment')).status,401);const coming=await post('processEBTPayment','merchant_owner');assert.equal(coming.status,409);assert.equal(coming.body.code,'PAYMENT_COMING_SOON');ebt='available';const unavailable=await post('processEBTPayment','merchant_owner');assert.equal(unavailable.status,503);assert.equal(unavailable.body.code,'EBT_NOT_CONFIGURED');}finally{northStore.query=old;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('invoice Solana metadata is allowlisted and never offered for recurring, demo or platform invoices',()=>{
 const merchant={status:'active',settings:{solana_pay:{enabled:true,wallet_address:'11111111111111111111111111111111',accepted_token:'USDC',network:'mainnet',secret:'must-not-escape'}}};
 const publicSettings=invoiceSolanaSettings(merchant,{},null);assert.equal(publicSettings.enabled,true);assert.equal(publicSettings.accepted_token,'USDC');assert.equal(publicSettings.secret,undefined);
 for(const [m,i,t]of [[merchant,{invoice_type:'subscription_plan_change'},null],[merchant,{},{}],[{...merchant,is_demo:true},{},null],[{...merchant,status:'suspended'},{},null],[{...merchant,settings:{solana_pay:{enabled:true,wallet_address:'invalid'}}},{},null]])assert.deepEqual(invoiceSolanaSettings(m,i,t),{enabled:false});
});
