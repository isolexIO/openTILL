// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router from '../ambassador-stripe-routes.js';
import {amountCents,residualCents,recipientReady,canExecute,matchingTransfer} from '../ambassador-payout-policy.js';
import {validateSubagentReview} from '../north-subagent-routes.js';
import {assignedNorthAgent} from '../merchant-referral.js';
after(()=>pool.end());
test('USD parsing and residual arithmetic do not round up or accept malformed money',()=>{
 assert.equal(amountCents('400'),40000);assert.equal(residualCents(10001,6000),6000);
 for(const n of ['-1','1.001','1e3',Infinity,'0','1000001'])assert.throws(()=>amountCents(n));
});
test('recipient and payout decisions fail closed',()=>{
 const account={metadata:{opentill_entity:'Ambassador',opentill_id:'a'},details_submitted:true,payouts_enabled:true,capabilities:{transfers:'active'}};
 assert.equal(recipientReady(account,'a'),true);assert.equal(recipientReady(account,'b'),false);assert.equal(recipientReady({...account,capabilities:{transfers:'pending'}},'a'),false);
 for(const status of ['processing','transferred','reversed_or_partial'])assert.equal(canExecute({status,currency:'usd',amount_cents:1},'1'),false);
 assert.equal(canExecute({status:'reviewed',currency:'usd',amount_cents:1},'2'),false);
 const row={id:'p',ambassador_id:'a',amount_cents:100,destination:'acct_a'};const t={id:'tr_1',destination:'acct_a',amount:100,currency:'usd',metadata:{opentill_payout_id:'p',ambassador_id:'a'}};
 assert.ok(matchingTransfer(t,row));assert.equal(matchingTransfer({...t,destination:'acct_b'},row),false);
});
test('agency-paid North approval and attribution require explicit provider confirmation',()=>{
 const p={parent_agent_id:'424242'},body={state:'approved',north_agent_id:'22',agreement_reference:'agreement',approval_reference:'approval',residual_reference:'agency-remittance',payout_model:'agency_usdc',agency_residuals_confirmed:true};
 assert.equal(validateSubagentReview(body,{},p).model,'agency_usdc');assert.throws(()=>validateSubagentReview({...body,agency_residuals_confirmed:false}, {},p));
 const a={...body,parent_agent_id:'424242'};assert.equal(assignedNorthAgent({}, {id:'a'},p,a).north_agent_id,'22');assert.throws(()=>assignedNorthAgent({}, {id:'a'},p,{...a,agency_residuals_confirmed:false}));
 for(const payout_model of ['agency_stripe','unknown'])assert.throws(()=>assignedNorthAgent({}, {id:'a'},p,{...a,payout_model,direct_residuals_confirmed:true}));
});
test('routes isolate owners, reject preview/staff, and never resend an attempted transfer',async()=>{
 const original={query:pool.query,conn:pool.getConnection,fetch:globalThis.fetch,key:process.env.STRIPE_SECRET_KEY};process.env.STRIPE_SECRET_KEY='sk_test_fixture';
 let payout={id:'p',ambassador_id:'a',kind:'platform_commission',amount_cents:40000,currency:'usd',status:'reviewed'},identity='verified',transfers=0,timeout=false;
 const account={id:'acct_a',metadata:{opentill_entity:'Ambassador',opentill_id:'a'},details_submitted:true,payouts_enabled:true,capabilities:{transfers:'active'}};
 async function query(sql,v=[]){
  if(sql.includes('FROM users'))return [[{id:v[0],role:v[0],status:'active',profile:{ambassador_id:'a'}}]];
  if(sql.includes('FROM entity_records'))return [[{id:'a',record_json:{status:'active',name:'Fixture A'}},{id:'b',record_json:{status:'active',name:'Fixture B'}}]];
  if(sql.includes('FROM ambassador_stripe_accounts'))return [[{ambassador_id:'a',account_id:'acct_a',identity_session_id:'vs_a'}]];
  if(sql.includes('FROM ambassador_usd_payouts'))return [[{...payout}]];
  if(sql.startsWith('UPDATE ambassador_usd_payouts')){if(sql.includes("SET status='processing'")){payout.status='processing';payout.destination=v[0];}else if(sql.includes("status='transferred'")){payout.status='transferred';payout.transfer_id=v[0];}return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs'))return [{}];throw Error('Unexpected SQL: '+sql);
 }
 pool.query=query;pool.getConnection=async()=>{let saved;return {query,beginTransaction:async()=>{saved={...payout};},commit:async()=>{},rollback:async()=>{payout=saved;},release(){}};};
 globalThis.fetch=async(url,opts)=>{
  if(!String(url).startsWith('https://api.stripe.com/'))return original.fetch(url,opts);
  let data;if(url.endsWith('/accounts/acct_a'))data=account;
  else if(url.includes('/identity/'))data={status:identity,metadata:{ambassador_id:'a'}};
  else if(url.endsWith('/balance'))data={available:[{currency:'usd',amount:50000}]};
  else if(url.endsWith('/transfers')){transfers++;assert.equal(opts.headers['Idempotency-Key'],'ambassador-payout-p');if(timeout)throw Error('fixture timeout');data={id:'tr_a',amount:40000,currency:'usd',destination:'acct_a',metadata:{opentill_payout_id:'p',ambassador_id:'a'}};}
  else throw Error('Unexpected Stripe call');return new Response(JSON.stringify(data),{status:200});
 };
 const app=express();app.use(express.json());app.use((req,res,next)=>{const role=req.headers['x-role'];if(role)req.user={id:role,role,profile:{ambassador_id:'a'}};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture error'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const post=async(path,body={},role,preview=false)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api/ambassador-payments/${path}`,{method:'POST',headers:{'content-type':'application/json',...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify(body)});return r.status;};
 try{
  assert.equal(await post('status'),401);for(const role of ['dealer_staff','merchant_owner','builder','admin'])assert.equal(await post('status',{},role),403);
  assert.equal(await post('status',{},'super_admin',true),403);assert.equal(await post('status',{ambassador_id:'b'},'ambassador'),403);
  assert.equal(await post('execute',{payout_id:'p',confirm_amount_cents:40000},'ambassador'),403);
  for(const status of ['reviewed','processing','transferred']){payout.status=status;assert.equal(await post('execute',{payout_id:'p',confirm_amount_cents:40000},'super_admin'),410);}
  assert.equal(await post('onboarding',{},'ambassador'),410);assert.equal(transfers,0);
 }finally{pool.query=original.query;pool.getConnection=original.conn;globalThis.fetch=original.fetch;process.env.STRIPE_SECRET_KEY=original.key;server.closeAllConnections();await new Promise(r=>server.close(r));}
});

