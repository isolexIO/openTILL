import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {createNorthStorageSession,confirmNorthStorageSession,verifiedStorageReceipt,northStorageRecurringSource} from '../north-storage.js';
import {seal,unseal} from '../north-core.js';

after(async()=>{await pool.end();await northStore.end();});
const NOW=Date.parse('2026-12-02T12:00:00Z'),HASH='a'.repeat(64),SECRET='isolated-storage-test-secret-minimum-32-chars';
function fixture(){
 const invoice={id:'invoice-1',merchant_id:'merchant-1',status:'paid',amount:25,currency:'USD',payment_provider:'north',north_reference:'sale-1'};
 const agreement={invoice_id:invoice.id,merchant_id:invoice.merchant_id,amount_cents:2500,frequency:'monthly',terms_hash:HASH,consented_at:new Date(NOW),state:'awaiting_storage',enrollment_method:'STORAGE',source_attempt:'sale-1',storage_attempt:null};
 const attempts=new Map(),requests=[],audits=[];
 const config={checkoutId:'fields-checkout',profileId:'profile-1',privateKey:'fixture-private-key'};
 const approved={recurring_approved:true,storage_approved:true};
 let creationMode='fields',receipt={status:'Approved',body:{auth_resp:'00',auth_guid:'STORAGEREF123',auth_amount:'0.00'}},onStatus,cancelBeforeDispatch=false,agreementReads=0;
 const query=async(sql,v=[])=>{
  if(sql.startsWith('SELECT id,record_json'))return [[{id:invoice.id,record_json:structuredClone(invoice)}]];
  if(sql.startsWith('SELECT * FROM north_recurring_agreements')){agreementReads++;if(cancelBeforeDispatch&&agreementReads===2)agreement.state='cancelled';return [[structuredClone(agreement)]];}
  if(sql.startsWith('INSERT IGNORE INTO north_storage_attempts')){
   if(![...attempts.values()].some(a=>a.invoice_id===v[1]&&a.terms_hash===v[6]))attempts.set(v[0],{id:v[0],invoice_id:v[1],merchant_id:v[2],config_scope:v[3],checkout_id:v[4],profile_id:v[5],terms_hash:v[6],state:'creating',consent_ip:v[7],consented_at:new Date(NOW)});
   return [{affectedRows:1}];
  }
  if(sql.startsWith('SELECT * FROM north_storage_attempts')){
   const row=sql.includes('WHERE invoice_id=')?[...attempts.values()].find(a=>a.invoice_id===v[0]&&a.terms_hash===v[1]):attempts.get(v[0]);
   return [row?[structuredClone(row)]:[]];
  }
  if(sql.startsWith("UPDATE north_storage_attempts SET state='open'")){const a=attempts.get(v[3]);assert.equal(a.state,'creating');Object.assign(a,{state:'open',session_id:v[0],token_cipher:v[1],expires_at:v[2]});return [{affectedRows:1}];}
  if(sql.startsWith("UPDATE north_storage_attempts SET state='uncertain'")){const a=attempts.get(v[0]);if(a.state==='creating')a.state='uncertain';return [{affectedRows:1}];}
  if(sql.startsWith("UPDATE north_storage_attempts SET state='declined'")){const a=attempts.get(v[0]);if(['open','declined','uncertain'].includes(a.state))a.state='declined';return [{affectedRows:1}];}
  if(sql.startsWith("UPDATE north_storage_attempts SET state='stored'")){Object.assign(attempts.get(v[1]),{state:'stored',receipt_cipher:v[0],verified_at:new Date(NOW)});return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE north_recurring_agreements')){
   assert.equal(agreement.invoice_id,v[2]);assert.equal(agreement.merchant_id,v[3]);assert.equal(agreement.terms_hash,v[4]);assert.equal(agreement.state,'awaiting_storage');
   Object.assign(agreement,{state:'active',storage_attempt:v[0],next_due:v[1]});return [{affectedRows:1}];
  }
  if(sql.startsWith('INSERT INTO audit_logs')){audits.push(v);return [{affectedRows:1}];}
  throw Error('Unexpected storage test query: '+sql);
 };
 const connection={query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}};
 const deps={pool:{getConnection:async()=>connection},store:{query},secret:SECRET,now:()=>NOW,services:async()=>({...approved}),config:async(id)=>{assert.equal(id,invoice.merchant_id);return {...config};},request:async(c,url,args)=>{
  requests.push({c,url,args});
  if(url==='/api/sessions'){
   if(creationMode==='timeout')throw Object.assign(Error('Provider timeout'),{code:'NORTH_RESPONSE_UNCERTAIN'});
   return {token:'opaque-session-token',session:{id:'session-1',checkoutId:c.checkoutId,profileId:c.profileId,amount:0,type:creationMode,expiresAt:new Date(NOW+30*60000).toISOString()}};
  }
  assert.equal(url,'/api/sessions/status');assert.equal(args.token,'opaque-session-token');if(onStatus)await onStatus();return structuredClone(receipt);
 }};
 const create=extra=>createNorthStorageSession({invoiceId:invoice.id,merchantId:invoice.merchant_id,termsHash:HASH,consent:true,ip:'127.0.0.1',...extra},deps);
 const confirm=(id,extra)=>confirmNorthStorageSession({invoiceId:invoice.id,merchantId:invoice.merchant_id,attemptId:id,...extra},deps);
 return {invoice,agreement,attempts,requests,audits,config,approved,deps,create,confirm,set:v=>{if('mode'in v)creationMode=v.mode;if('receipt'in v)receipt=v.receipt;if('onStatus'in v)onStatus=v.onStatus;if('cancelBeforeDispatch'in v)cancelBeforeDispatch=v.cancelBeforeDispatch;}};
}
test('STORAGE uses a separate zero-dollar Fields session and stores only encrypted tokens',async()=>{
 const f=fixture(),paidBefore=structuredClone(f.invoice),r=await f.create();
 assert.equal(r.provider,'north_storage');assert.equal(r.transaction_type,'STORAGE');assert.equal(r.status,'pending');assert.equal(r.north_session.amount,0);assert.equal(r.north_session.mode,'fields');
 assert.equal(f.requests.length,1);const body=f.requests[0].args.body;assert.equal(body.amount,0);assert.equal(body.transactionType,'STORAGE');assert.equal(body.customerChoosesAmount,false);assert.equal(body.metadata,r.session_id);
 const a=f.attempts.get(r.session_id);assert.notEqual(a.token_cipher,'opaque-session-token');assert.equal(unseal(a.token_cipher,SECRET,'storage-session'),'opaque-session-token');assert.equal(a.receipt_cipher,undefined);
 assert.deepEqual(f.invoice,paidBefore);assert.equal(f.agreement.state,'awaiting_storage');assert.equal(f.agreement.next_due,undefined);
 const again=await f.create();assert.equal(again.session_id,r.session_id);assert.equal(f.requests.length,1,'resume does not issue another enrollment');
});
test('STORAGE requires explicit matching consent, paid invoice, own merchant and separate channel approval',async()=>{
 for(const mutate of [f=>{f.invoice.status='sent';},f=>{f.agreement.terms_hash='b'.repeat(64);},f=>{f.agreement.consented_at=null;},f=>{f.agreement.merchant_id='other';},f=>{f.agreement.amount_cents=2600;},f=>{f.agreement.enrollment_method=null;},f=>{f.agreement.state='cancelled';},f=>{f.approved.storage_approved=false;},f=>{f.approved.recurring_approved=false;}]){
  const f=fixture();mutate(f);await assert.rejects(f.create());assert.equal(f.requests.length,0);assert.equal(f.attempts.size,0);
 }
 for(const input of [{consent:false},{consent:'true'},{termsHash:undefined},{termsHash:'changed'}]){const f=fixture();await assert.rejects(f.create(input));assert.equal(f.requests.length,0);}
});
test('timeout or a Form checkout creates no second session after uncertainty',async()=>{
 for(const mode of ['timeout','form']){
  const f=fixture();f.set({mode});await assert.rejects(f.create());assert.equal(f.requests.length,1);assert.equal([...f.attempts.values()][0].state,'uncertain');
  f.set({mode:'fields'});await assert.rejects(f.create(),{code:'NORTH_STORAGE_RECONCILIATION_REQUIRED'});assert.equal(f.requests.length,1);
 }
});
test('cancellation winning the final enrollment lock prevents even the zero-dollar card setup',async()=>{
 const f=fixture();f.set({cancelBeforeDispatch:true});await assert.rejects(f.create(),{code:'NORTH_STORAGE_AGREEMENT_CLOSED'});assert.equal(f.requests.length,0);assert.equal(f.agreement.state,'cancelled');assert.equal([...f.attempts.values()][0].state,'uncertain');
});
test('approved STORAGE activates only the agreed future schedule and never mutates a paid invoice',async()=>{
 const f=fixture(),original=structuredClone(f.invoice),created=await f.create(),r=await f.confirm(created.session_id);
 assert.equal(r.status,'stored');assert.equal(r.provider,'north_storage');assert.equal(r.transaction_type,'STORAGE');assert.equal(r.active,true);assert.equal(f.agreement.state,'active');assert.equal(f.agreement.next_due,'2027-01-02');assert.deepEqual(f.invoice,original);
 const a=f.attempts.get(created.session_id);assert.equal(a.state,'stored');assert.equal(unseal(a.receipt_cipher,SECRET,'storage-bric'),'STORAGEREF123');assert.equal(a.receipt_reference,undefined);assert.equal(JSON.stringify(r).includes('STORAGEREF123'),false);
 const requests=f.requests.length,again=await f.confirm(created.session_id);assert.equal(again.active,true);assert.equal(f.requests.length,requests,'verified enrollment is idempotent');assert.equal(f.audits.length,1);
});
test('storage receipt requires strict zero and approved AVS BRIC and never accepts a sale receipt',()=>{
 const base={status:'Approved',body:{auth_resp:'00',auth_guid:'TOKEN123',auth_amount:'0.00'}};
 for(const value of [0,'0','0.0','0.00'])assert.deepEqual(verifiedStorageReceipt({...base,body:{...base.body,auth_amount:value}}),{reference:'TOKEN123'});
 for(const value of [null,undefined,'',false,true,-0.01,0.001,1,'0e0',' 0 ','00.00'])assert.throws(()=>verifiedStorageReceipt({...base,body:{...base.body,auth_amount:value}}));
 for(const patch of [{auth_resp:'10'},{auth_guid:''},{auth_guid:'A'.repeat(21)},{auth_guid:'unsafe token'},{auth_guid:null}])assert.throws(()=>verifiedStorageReceipt({...base,body:{...base.body,...patch}}));
 assert.equal(verifiedStorageReceipt({status:'Open'}),null);assert.equal(verifiedStorageReceipt({status:'Declined'}),null);
});
test('pending and declined STORAGE cannot activate billing or pay an invoice',async()=>{
 for(const receipt of [{status:'Open'},{status:'Declined',body:{auth_resp:'05'}}]){
  const f=fixture(),r=await f.create(),before=structuredClone(f.invoice);f.set({receipt});const out=await f.confirm(r.session_id);
  assert.equal(out.status,receipt.status==='Declined'?'declined':'pending');assert.equal(f.agreement.state,'awaiting_storage');assert.deepEqual(f.invoice,before);assert.equal(f.audits.length,0);
 }
});
test('cancellation and pause while the provider responds never reactivate recurring billing',async()=>{
 for(const state of ['cancelled','paused']){
  const f=fixture(),r=await f.create();f.set({onStatus:()=>{f.agreement.state=state;}});const out=await f.confirm(r.session_id);
  assert.equal(out.status,'stored');assert.equal(out.active,false);assert.equal(out.recurring_state,state);assert.equal(f.agreement.state,state);assert.equal(f.agreement.next_due,undefined);
 }
});
test('revoked channel approval during verification leaves storage inactive',async()=>{
 const f=fixture(),r=await f.create();f.set({onStatus:()=>{f.approved.storage_approved=false;}});const out=await f.confirm(r.session_id);
 assert.equal(out.status,'stored');assert.equal(out.active,false);assert.equal(f.agreement.state,'awaiting_storage');
});
test('merchant, checkout, profile, terms or session binding changes fail closed',async()=>{
 for(const mutate of [f=>{f.config.checkoutId='other';},f=>{f.config.profileId='other';},f=>{[...f.attempts.values()][0].merchant_id='other';},f=>{f.agreement.terms_hash='b'.repeat(64);},f=>{f.agreement.amount_cents=9900;}]){
  const f=fixture(),r=await f.create();mutate(f);await assert.rejects(f.confirm(r.session_id));assert.equal(f.agreement.state,'awaiting_storage');assert.equal(f.audits.length,0);
 }
 const f=fixture(),r=await f.create();f.set({onStatus:()=>{f.attempts.get(r.session_id).session_id='changed';}});await assert.rejects(f.confirm(r.session_id));assert.equal(f.agreement.state,'awaiting_storage');
});
test('indefinite storage source requires the exact agreement and encrypted verified receipt',async()=>{
 const f=fixture(),r=await f.create();await f.confirm(r.session_id);const a=f.attempts.get(r.session_id);a.created_at=new Date('2000-01-01');
 const source=northStorageRecurringSource(a,f.agreement,SECRET);assert.equal(source.source_type,'STORAGE');assert.equal(source.receipt_reference,'STORAGEREF123');assert.equal(source.config_scope,f.agreement.merchant_id);
 for(const patch of [{invoice_id:'other'},{merchant_id:'other'},{config_scope:'other'},{terms_hash:'changed'},{state:'open'},{verified_at:null},{receipt_cipher:null},{id:'other'},{receipt_cipher:seal('bad reference',SECRET,'storage-bric')}])assert.throws(()=>northStorageRecurringSource({...a,...patch},f.agreement,SECRET));
 assert.throws(()=>northStorageRecurringSource(a,f.agreement,'different-secret-that-has-more-than32characters'));
});
