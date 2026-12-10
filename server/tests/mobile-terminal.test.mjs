import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {dispatchMobileTerminalPayment,readMobileTerminalPaymentStatus} from '../mobile-workflows.js';
const originalSecret=process.env.JWT_SECRET;
process.env.JWT_SECRET='isolated-mobile-terminal-test-secret-at-least-32-chars';
after(async()=>{if(originalSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=originalSecret;await pool.end();await northStore.end();});
function fixture(){
 const station={id:'station-a',merchant_id:'merchant-a',mobile_access_enabled:true,is_active:true,mobile_station_token:'test-link',mobile_session_version:2,allow_mobile_cashier_controls:true};
 const merchant={id:'merchant-a',status:'active',is_demo:false};
 const order={id:'order-a',merchant_id:merchant.id,station_record_id:station.id,payment_method:'card',payment_status:'unpaid',status:'pending',total:12.34};
 const records={Station:station,Merchant:merchant,Order:order};const writes=[],calls=[];let provider='north',attempt=null;const locks=[];
 const db={query:async(sql,args)=>{
  if(sql.startsWith('SELECT id,state,merchant_id,amount_cents FROM north_payment_attempts'))return [attempt?[attempt]:[]];
  if(sql.startsWith('SELECT provider FROM card_terminal_preferences'))return [[{provider}]];
  if(sql.startsWith('SELECT id,record_json')){if(args[0]==='Order')locks.push(sql.includes('FOR UPDATE'));const record=records[args[0]];return [record?.id===args[1]?[{id:record.id,record_json:record}]:[]];}
  if(sql.startsWith('UPDATE entity_records')){const record=JSON.parse(args[0]);records[args[1]]=record;writes.push(record);return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs'))return [{}];
  throw Error('Unexpected fixture query');
 }};
 function request(overrides={}){const proof={station_id:station.id,merchant_id:merchant.id,link_hash:crypto.createHash('sha256').update(station.mobile_station_token).digest('hex'),version:2,cashier:true,...overrides};return {body:{order_id:order.id,mobile_access_token:jwt.sign(proof,process.env.JWT_SECRET,{issuer:'opentill-smpf',audience:'mobile-station',...(proof.exp===undefined?{expiresIn:'5m'}:{})}),amount:0.01,device_id:'attacker-device',status:'paid'},ip:'127.0.0.1'};}
 const send=async args=>{calls.push(args);return {status:'paid',session_id:'terminal-attempt-a'};};
 return {station,merchant,order,records,db,writes,calls,request,send,locks,setAttempt:value=>attempt=value,setProvider:value=>provider=value};
}
test('mobile terminal uses PIN-backed station proof, persisted total, and only verified provider approval',async()=>{
 const f=fixture();const result=await dispatchMobileTerminalPayment(f.request(),f.db,f.send);
 assert.deepEqual(f.calls,[{kind:'order',id:'order-a',merchantId:'merchant-a',amount:12.34,mode:'terminal'}]);
 assert.equal(result.status,'paid');assert.equal(result.order.payment_status,'paid');assert.equal(result.order.payment_details.channel,'terminal');assert.equal(result.order.transaction_id,'terminal-attempt-a');
 assert.equal((await dispatchMobileTerminalPayment(f.request(),f.db,f.send)).status,'paid');assert.equal(f.calls.length,1,'duplicate completion must not dispatch again');
});
test('mobile terminal rejects missing, read-only, revoked and expired cashier proofs',async()=>{
 for(const kind of ['missing','readonly','revoked','expired','disabled','no-cashier','preview']){
  const f=fixture();let req=f.request();
  if(kind==='missing')req.body.mobile_access_token='';
  if(kind==='readonly')req=f.request({cashier:false});
  if(kind==='revoked')f.station.mobile_session_version++;
  if(kind==='expired')req=f.request({exp:1});
  if(kind==='disabled')f.station.mobile_access_enabled=false;
  if(kind==='no-cashier')f.station.allow_mobile_cashier_controls=false;
  if(kind==='preview')req.merchantPreview=true;
  await assert.rejects(dispatchMobileTerminalPayment(req,f.db,f.send),e=>[401,403].includes(e.status),kind);assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
 }
});
test('mobile terminal rejects cross-merchant/station, demo, inactive and conflicting payment orders',async()=>{
 for(const mutate of [f=>f.order.merchant_id='other',f=>f.order.station_record_id='other',f=>f.merchant.is_demo=true,f=>f.order.is_demo=true,f=>f.merchant.status='inactive',f=>f.setProvider('shift4'),f=>f.order.status='cancelled',f=>f.order.payment_method='solana_pay',f=>f.order.payment_status='paid',f=>f.order.wallet_checkout_session_id='legacy',f=>f.order.mobile_stripe_session_id='legacy',f=>f.order.transaction_id='legacy']){
  const f=fixture();mutate(f);await assert.rejects(dispatchMobileTerminalPayment(f.request(),f.db,f.send),e=>[403,404,409].includes(e.status));assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
 }
});
test('declined, pending and uncertain terminal results never mark an order paid',async()=>{
 for(const status of ['declined','pending','uncertain']){
  const f=fixture();const send=async()=>{if(status==='uncertain')throw Object.assign(Error('Reconcile terminal result before retrying'),{status:409});return {status,session_id:'terminal-attempt-a'};};
  if(status==='uncertain')await assert.rejects(dispatchMobileTerminalPayment(f.request(),f.db,send),/Reconcile/);else assert.equal((await dispatchMobileTerminalPayment(f.request(),f.db,send)).status,status);
  assert.equal(f.writes.length,0);assert.equal(f.order.payment_status,'unpaid');
 }
});


test('mobile status check serializes with dispatch and never starts or invents a payment',async()=>{
 for(const state of [null,'creating','uncertain','approved','declined']){
  const f=fixture();if(state)f.setAttempt({id:'terminal-attempt-a',state,merchant_id:'merchant-a',amount_cents:1234});
  const result=await readMobileTerminalPaymentStatus(f.request(),f.db);
  assert.equal(result.status,state===null?'not_started':state==='declined'?'declined':'pending');assert.deepEqual(f.locks,[true]);assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
 }
 const f=fixture();await dispatchMobileTerminalPayment(f.request(),f.db,f.send);
 assert.equal((await readMobileTerminalPaymentStatus(f.request(),f.db)).status,'paid');assert.equal(f.calls.length,1);
});
test('mobile status check cannot expose or release another station, merchant, or changed attempt',async()=>{
 for(const mutate of [f=>f.order.station_record_id='other',f=>f.order.merchant_id='other',f=>f.setAttempt({id:'a',state:'declined',merchant_id:'other',amount_cents:1234}),f=>f.setAttempt({id:'a',state:'declined',merchant_id:'merchant-a',amount_cents:1})]){
  const f=fixture();mutate(f);await assert.rejects(readMobileTerminalPaymentStatus(f.request(),f.db),e=>[404,409].includes(e.status));assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
 }
 const f=fixture();await assert.rejects(readMobileTerminalPaymentStatus(f.request({cashier:false}),f.db),e=>e.status===403);
});
