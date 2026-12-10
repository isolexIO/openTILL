import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {seal} from '../north-core.js';
import {fullNorthReversalBody,verifyNorthReversalResponse,createNorthFullReversal,getNorthFullReversalStatus} from '../north-reversals.js';
import {northReversalRouter} from '../north-reversal-routes.js';
const secret='reversal-unit-test-secret-only-not-production';
after(async()=>{await pool.end();await northStore.end();});

function fixture(kind='onlineorder'){
 const source={id:'attempt-1',target_key:kind+':target-1',merchant_id:'m1',config_scope:'m1',checkout_id:'checkout-1',profile_id:'profile-1',amount_cents:1000,session_id:'session-1',token_cipher:seal('fixture-session',secret),state:'approved',receipt_reference:'SALE123'};
 let records=new Map([['Merchant:m1',{id:'m1',status:'active'}],[`${kind==='invoice'?'Invoice':'OnlineOrder'}:target-1`,{id:'target-1',merchant_id:'m1',status:kind==='invoice'?'paid':'confirmed',payment_status:'paid',payment_method:'card',total:10,amount:10,transaction_id:source.id,payment_provider:'north',payment_details:{provider:'north',north_reference:source.id}}]]),attempt={...source},adjustment=null,tail=Promise.resolve();
 const calls=[],audits=[];let recurrence=false,raw={auth_resp:'00',auth_guid:'REV123',auth_amount:'0.00',orig_auth_guid:'SALE123',tran_type:'CCE7'},original={status:'Approved',body:{auth_resp:'00',auth_guid:source.receipt_reference,auth_amount:10}},failure=null,beforePut=null,failAudit=false;
 const config={environment:'production',currency:'USD',checkoutId:source.checkout_id,profileId:source.profile_id,privateKey:'fixture-only',enabled:false};
 const query=async(sql,args=[])=>{
  if(sql.startsWith('SELECT * FROM north_payment_attempts'))return [args[0]===attempt.id?[structuredClone(attempt)]:[]];
  if(sql.startsWith('SELECT * FROM north_payment_reversals'))return [adjustment&&args[0]===adjustment.original_attempt_id?[structuredClone(adjustment)]:[]];
  if(sql.startsWith('SELECT id,record_json FROM entity_records')){const r=records.get(args[0]+':'+args[1]);return [r?[{id:r.id,record_json:structuredClone(r)}]:[]];}
  if(sql.startsWith('SELECT invoice_id FROM north_recurring_agreements'))return [recurrence?[{invoice_id:'target-1'}]:[]];
  if(sql.startsWith('INSERT INTO north_payment_reversals')){
   if(adjustment)throw Error('Duplicate adjustment');const keys=sql.match(/\((.*?)\)/)[1].split(',');adjustment=Object.fromEntries(keys.map((key,i)=>[key,args[i]]));return [{affectedRows:1}];
  }
  if(sql.startsWith('UPDATE north_payment_attempts')){
   if(sql.includes("SET state='reversal_pending'")){if(attempt.state!=='approved')return [{affectedRows:0}];attempt.state='reversal_pending';}
   else if(sql.includes("SET state='reversal_uncertain'")){if(attempt.state!=='reversal_pending')return [{affectedRows:0}];attempt.state='reversal_uncertain';}
   else attempt.state=args[0];return [{affectedRows:1}];
  }
  if(sql.startsWith('UPDATE north_payment_reversals')){
   if(sql.includes("state='uncertain'")){if(adjustment.state==='dispatching')adjustment.state='uncertain';}
   else if(sql.includes("state='needs_attention'")){if(adjustment.state==='dispatching')Object.assign(adjustment,{state:'needs_attention',receipt_reference:args[0],response_code:args[1]});}
   else Object.assign(adjustment,{state:args[0],receipt_reference:args[1],response_code:args[2],updated_at_ms:args[3]});return [{affectedRows:1}];
  }
  if(sql.startsWith('UPDATE entity_records')){records.set(args[1]+':'+args[2],JSON.parse(args[0]));return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO audit_logs')){if(failAudit)throw Error('Audit unavailable');audits.push(args);return [{affectedRows:1}];}
  throw Error('Unexpected query '+sql);
 };
 const db={query,async getConnection(){let release,before;return {query,async beginTransaction(){const old=tail;tail=new Promise(r=>release=r);await old;before={records:structuredClone(records),attempt:structuredClone(attempt),adjustment:structuredClone(adjustment)};},async commit(){before=null;},async rollback(){if(before){records=before.records;attempt=before.attempt;adjustment=before.adjustment;}},release(){release?.();}};}};
 const req={user:{id:'owner-1',role:'merchant_owner',merchant_id:'m1'},ip:'127.0.0.1',body:{merchant_id:'m1',attempt_id:source.id,reason:'Customer cancelled online order'}};
 const deps={db,secret:()=>secret,now:()=>1817040000000,configFor:async(id,confirming)=>{assert.equal(id,'m1');assert.equal(confirming,true);return config;},api:async(c,path,options)=>{
  calls.push({path,options:structuredClone(options)});assert.equal(c.checkoutId,'checkout-1');
  if(path==='/api/sessions/status')return structuredClone(original);
  assert.equal(path,'/api/payments/reversal');assert.equal(options.method,'PUT');assert.equal(options.secondary,true);assert.deepEqual(options.body,fullNorthReversalBody(source.receipt_reference));
  assert.equal(attempt.state,'reversal_pending');assert.equal(adjustment.state,'dispatching');
  if(beforePut)await beforePut();if(failure)throw failure;return structuredClone(raw);
 }};
 return {req,deps,calls,audits,config,source,get attempt(){return attempt;},get adjustment(){return adjustment;},get target(){return records.get((kind==='invoice'?'Invoice':'OnlineOrder')+':target-1');},get merchant(){return records.get('Merchant:m1');},setRaw:r=>raw=r,setOriginal:r=>original=r,setFailure:e=>failure=e,setBeforePut:f=>beforePut=f,setRecurrence:()=>recurrence=true,setFailAudit:v=>failAudit=v};
}

test('full reversal omits amount and success requires exact original GUID, CCE7 and zero remaining authorization',()=>{
 const body=fullNorthReversalBody('ORIGINAL1');assert.equal(Object.hasOwn(body,'amount'),false);assert.equal(body.orig_auth_guid,'ORIGINAL1');
 assert.throws(()=>fullNorthReversalBody('not a receipt'));
 const receipt={auth_resp:'00',auth_guid:'REV1',auth_amount:'0.00',orig_auth_guid:'ORIGINAL1',tran_type:'CCE7'},options={originalReference:'ORIGINAL1'};
 assert.equal(verifyNorthReversalResponse(receipt,options).status,'reversed');
 assert.equal(verifyNorthReversalResponse({status:'Approved',body:receipt},options).status,'reversed');
 for(const patch of [{auth_resp:'10'},{auth_amount:5},{auth_amount:10},{auth_amount:undefined},{auth_guid:null},{is_partial_auth:true},{orig_auth_guid:'OTHER'},{orig_auth_guid:undefined},{tran_type:'CCE1'},{tran_type:undefined},{auth_resp:'EC'}])assert.throws(()=>verifyNorthReversalResponse({...receipt,...patch},options));
 assert.throws(()=>verifyNorthReversalResponse({status:'Declined',body:receipt},options));
 assert.equal(verifyNorthReversalResponse({status:'Declined',body:{...receipt,auth_resp:'05'}},options).status,'declined');
});

test('approved full online reversal persists before PUT, preserves receipt history and cannot be dispatched twice',async()=>{
 const f=fixture(),paidAt='2026-11-30T01:00:00Z';f.target.paid_at=paidAt;
 const result=await createNorthFullReversal(f.req,f.deps);
 assert.equal(result.status,'reversed');assert.equal(result.can_retry,false);assert.equal(result.void_fallback_available,false);
 assert.equal(f.target.payment_status,'reversed');assert.equal(f.target.status,'confirmed');assert.equal(f.target.transaction_id,'attempt-1');assert.equal(f.target.paid_at,paidAt);assert.equal(f.attempt.receipt_reference,'SALE123');assert.equal(f.attempt.state,'reversed');
 assert.equal((await createNorthFullReversal(f.req,f.deps)).adjustment_id,result.adjustment_id);assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,1);
 assert.equal((await getNorthFullReversalStatus({...f.req,body:{merchant_id:'m1',attempt_id:'attempt-1'}},f.deps)).status,'reversed');
 assert.equal(JSON.stringify(result).includes('SALE123'),false);assert.equal(JSON.stringify(result).includes('REV123'),false);
});
test('concurrent reversal requests create one durable adjustment and dispatch exactly once',async()=>{
 const f=fixture();const results=await Promise.all(Array.from({length:8},()=>createNorthFullReversal(f.req,f.deps)));
 assert.equal(new Set(results.map(r=>r.adjustment_id)).size,1);assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,1);assert.equal(f.adjustment.state,'reversed');
});
test('timeout after dispatch never repeats and never falls back to void',async()=>{
 const f=fixture();f.setFailure(Error('Lost provider response'));const result=await createNorthFullReversal(f.req,f.deps);
 assert.equal(result.status,'uncertain');assert.equal(f.attempt.state,'reversal_uncertain');assert.equal(f.target.payment_status,'paid');
 f.setFailure(null);assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'uncertain');assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,1);assert.ok(f.calls.every(c=>!c.path.includes('/void')));
});
test('partial or malformed provider approvals stay uncertain and do not void the order',async()=>{
 for(const raw of [{auth_resp:'10',auth_guid:'PART1',auth_amount:5},{auth_resp:'00',auth_guid:'PART1',auth_amount:5},{auth_resp:'00'},{}]){
  const f=fixture();f.setRaw(raw);assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'uncertain');assert.equal(f.target.payment_status,'paid');assert.equal(f.target.status,'confirmed');
 }
});
test('a definitive decline is retained without inferring eligibility for a void fallback',async()=>{
 const f=fixture();f.setRaw({status:'Declined',body:{auth_resp:'05',orig_auth_guid:'SALE123',tran_type:'CCE7'}});assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'declined');assert.equal(f.attempt.state,'reversal_declined');assert.equal(f.target.payment_status,'paid');
 assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'declined');assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,1);
});
test('authorization rejects anonymous, staff, managers, other merchants, impersonation and request overrides',async()=>{
 for(const patch of [{user:undefined},{user:{id:'u',role:'staff',merchant_id:'m1'}},{user:{id:'u',role:'merchant_manager',merchant_id:'m1'}},{user:{id:'u',role:'merchant_owner',merchant_id:'other'}},{merchantPreview:true},{merchantContext:{}},{user:{id:'u',role:'super_admin',is_impersonating:true}},{body:{merchant_id:'m1',attempt_id:'attempt-1',reason:'Cancel sale',amount:0}}]){
  const f=fixture();await assert.rejects(createNorthFullReversal({...f.req,...patch},f.deps));assert.equal(f.calls.length,0);assert.equal(f.adjustment,null);
 }
});
test('original receipt, amount, configuration and target must all belong to the exact approved hosted sale',async()=>{
 const mutations=[f=>f.attempt.merchant_id='other',f=>f.attempt.target_key='order:target-1',f=>f.attempt.state='uncertain',f=>f.attempt.token_cipher=null,f=>f.config.profileId='foreign',f=>f.target.total=5,f=>f.target.transaction_id='other-attempt',f=>f.target.payment_provider='paypal',f=>f.target.is_demo=true,f=>f.merchant.is_demo=true,f=>f.target.status='refunded',f=>f.attempt.receipt_reference='invalid receipt',f=>f.target.payment_details.north_approval_reference='OTHER'];
 for(const mutate of mutations){const f=fixture();mutate(f);await assert.rejects(createNorthFullReversal(f.req,f.deps));assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,0);assert.equal(f.adjustment,null);}
});
test('standalone invoice reversals work but recurring and subscription invoices remain guarded',async()=>{
 const f=fixture('invoice');assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'reversed');assert.equal(f.target.status,'void');
 for(const mutate of [f=>f.setRecurrence(),f=>f.target.recurring_agreement_id='billing',f=>f.target.invoice_type='subscription_plan_change',...['refunded','partially_refunded','reversed','void','disputed'].map(status=>f=>f.target.payment_status=status)]){
  const f=fixture('invoice');mutate(f);await assert.rejects(createNorthFullReversal(f.req,f.deps));assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,0);
 }
});

test('online fulfillment cancellation or completion preserves its state while the exact paid North sale is reversed',async()=>{
 for(const status of ['cancelled','completed']){
  const f=fixture();f.target.status=status;
  const review=await getNorthFullReversalStatus({...f.req,body:{merchant_id:'m1',attempt_id:'attempt-1'}},f.deps);
  assert.equal(review.status,'not_requested');assert.equal(review.amount,10);
  assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'reversed');
  assert.equal(f.target.status,status);assert.equal(f.target.payment_status,'reversed');assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,1);
 }
 for(const paymentStatus of ['unpaid','cancelled','refunded','reversed']){
  const f=fixture();f.target.status='cancelled';f.target.payment_status=paymentStatus;
  await assert.rejects(createNorthFullReversal(f.req,f.deps));assert.equal(f.calls.length,0);
 }
 for(const status of ['cancelled','void']){
  const f=fixture('invoice');f.target.status=status;
  await assert.rejects(createNorthFullReversal(f.req,f.deps));assert.equal(f.calls.length,0);
 }
});
test('audit failure before dispatch rolls back reservation; changes after dispatch retain needs-attention without replay',async()=>{
 const f=fixture();f.setFailAudit(true);await assert.rejects(createNorthFullReversal(f.req,f.deps));assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,0);assert.equal(f.adjustment,null);assert.equal(f.attempt.state,'approved');
 const changed=fixture();changed.setBeforePut(()=>{changed.target.total=11;});assert.equal((await createNorthFullReversal(changed.req,changed.deps)).status,'needs_attention');assert.equal(changed.attempt.state,'reversal_pending');assert.equal(changed.target.payment_status,'paid');
 assert.equal((await createNorthFullReversal(changed.req,changed.deps)).status,'needs_attention');assert.equal(changed.calls.filter(c=>c.options.method==='PUT').length,1);
});
test('reversal routes require session authentication before invoking the service',async()=>{
 const router=northReversalRouter({create:()=>assert.fail('Unauthenticated operation'),status:()=>assert.fail('Unauthenticated read')});
 for(const entry of router.stack){let status=200;await entry.route.stack[0].handle({},{status(n){status=n;return this;},json(){return this;}},()=>assert.fail('Anonymous caller passed'));assert.equal(status,401);}
});

test('expired hosted session does not prevent reversal of a previously verified stored receipt',async()=>{
 const f=fixture();f.attempt.expires_at=1;
 const review=await getNorthFullReversalStatus({...f.req,body:{merchant_id:'m1',attempt_id:'attempt-1'}},f.deps);assert.equal(review.status,'not_requested');assert.equal(review.amount,10);assert.equal(review.currency,'USD');
 assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'reversed');assert.ok(f.calls.every(c=>c.path==='/api/payments/reversal'));
});

test('an audit failure after approved reversal retains its receipt and never resends the financial request',async()=>{
 const f=fixture();f.setBeforePut(()=>f.setFailAudit(true));
 assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'needs_attention');
 assert.equal(f.target.payment_status,'paid');assert.equal(f.attempt.state,'reversal_pending');
 assert.equal(f.adjustment.receipt_reference,'REV123');assert.equal(f.adjustment.response_code,'00');
 f.setFailAudit(false);assert.equal((await createNorthFullReversal(f.req,f.deps)).status,'needs_attention');assert.equal(f.calls.filter(c=>c.options.method==='PUT').length,1);
});
