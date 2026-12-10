import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {northStore} from '../north-store.js';
import {confirmNorthSession} from '../north-payments.js';
import {seal} from '../north-core.js';
after(async()=>northStore.end());
test('confirmation cannot resurrect an adjusting or reversed sale, including stale approval and decline responses',async()=>{
 const old={query:northStore.query,fetch:globalThis.fetch,secret:process.env.JWT_SECRET};
 process.env.JWT_SECRET='north-reversal-race-test-only-secret';
 const source={id:'attempt-1',target_key:'onlineorder:order-1',merchant_id:'m1',config_scope:'m1',checkout_id:'c1',profile_id:'p1',amount_cents:1000,session_id:'s1',token_cipher:seal('fixture',process.env.JWT_SECRET),state:'approved',receipt_reference:'SALE1'};
 let reads=0,writes=0,duringRead=null,status='Approved';
 northStore.query=async(sql,v)=>{
  if(sql.includes('FROM north_payment_attempts'))return [[structuredClone(source)]];
  if(sql.includes('FROM north_merchant_configs'))return [[{scope_key:'m1',checkout_id:'c1',profile_id:'p1',private_key_cipher:seal('fixture-private-key',process.env.JWT_SECRET,'credential'),environment:'production',currency:'USD',enabled:0}]];
  if(sql.startsWith('UPDATE north_payment_attempts')){
   assert.match(sql,/state IN \('open','declined','uncertain','approved'\)/);
   if(!['open','declined','uncertain','approved'].includes(source.state))return [{affectedRows:0}];
   writes++;source.state=v[0];return [{affectedRows:1}];
  }
  throw Error('Unexpected database request');
 };
 globalThis.fetch=async(url,options)=>{reads++;assert.equal(options.method,'GET');assert.equal(url,'https://checkout.north.com/api/sessions/status');duringRead?.();return {ok:true,json:async()=>({status,body:{auth_resp:status==='Approved'?'00':'05',auth_guid:'SALE1',auth_amount:10}})};};
 const args={kind:'onlineorder',id:'order-1',merchantId:'m1',amount:10,attemptId:'attempt-1'};
 try{
  for(const state of ['reversal_pending','reversal_uncertain','reversal_declined','reversed']){
   source.state=state;await assert.rejects(confirmNorthSession(args),{code:'NORTH_ADJUSTMENT_PENDING'});
  }
  assert.equal(reads,0);assert.equal(writes,0);
  for(const result of ['Approved','Declined']){
   source.state='approved';status=result;duringRead=()=>source.state='reversal_pending';
   await assert.rejects(confirmNorthSession(args),{code:'NORTH_ADJUSTMENT_PENDING'});assert.equal(source.state,'reversal_pending');
  }
  assert.equal(reads,2);assert.equal(writes,0);
 }finally{northStore.query=old.query;globalThis.fetch=old.fetch;if(old.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old.secret;}
});
