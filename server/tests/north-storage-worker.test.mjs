import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {runNorthRecurring} from '../north-recurring-worker.js';
import {seal} from '../north-core.js';
after(async()=>{await pool.end();await northStore.end();});

async function fixture(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'north-storage-worker-')),primaryFile=path.join(dir,'primary.json'),storageFile=path.join(dir,'storage.json'),secret='isolated-storage-worker-fixture-secret-32chars';
 const primary={privateKey:'sale-key',checkoutId:'sale-c',profileId:'sale-p',currency:'USD',environment:'production',certified:true,enabled:true,mid:'MID1',onboardingStatus:'approved',approvalReference:'approved'};
 const storageConfig={merchantId:'m1',privateKey:'storage-key',checkoutId:'storage-c',profileId:'storage-p',primaryCheckoutId:'sale-c',primaryProfileId:'sale-p',mid:'MID1',currency:'USD',environment:'production',type:'fields',certified:true,enabled:true,approvalReference:'approved-storage'};
 await fs.writeFile(primaryFile,JSON.stringify({merchants:{m1:primary}}));await fs.writeFile(storageFile,JSON.stringify({merchants:{m1:storageConfig}}));
 const original={conn:pool.getConnection,nquery:northStore.query,fetch:globalThis.fetch,primary:process.env.NORTH_CONFIG_FILE,storage:process.env.NORTH_STORAGE_CONFIG_FILE,secret:process.env.JWT_SECRET};
 Object.assign(process.env,{NORTH_CONFIG_FILE:primaryFile,NORTH_STORAGE_CONFIG_FILE:storageFile,JWT_SECRET:secret});
 const a={invoice_id:'first',merchant_id:'m1',amount_cents:1000,frequency:'monthly',terms_hash:'a'.repeat(64),state:'active',next_due:'2000-01-01',source_attempt:'first-sale',storage_attempt:'saved-card',enrollment_method:'STORAGE',consented_at:new Date()};
 const stored={id:'saved-card',invoice_id:'first',merchant_id:'m1',config_scope:'m1',checkout_id:'storage-c',profile_id:'storage-p',terms_hash:a.terms_hash,state:'stored',receipt_cipher:seal('STORAGETOKEN',secret,'storage-bric'),verified_at:new Date('2000-01-01'),created_at:new Date('2000-01-01')};
 const records=new Map([['first',{id:'first',merchant_id:'m1',status:'paid',amount:10,customer_email:''}]]),attempts=new Map(),requests=[];
 let consentReads=0,financialReads=0,cancelBeforeDispatch=false,storageApproved=true;
 const query=async(sql,v=[])=>{
  if(sql.includes('GET_LOCK'))return [[{ok:1}]];if(sql.includes('RELEASE_LOCK'))return [[{ok:1}]];
  if(sql.startsWith('SELECT * FROM north_recurring_agreements')){consentReads++;if(cancelBeforeDispatch&&consentReads===2)a.state='cancelled';return [[{...a}]];}
  if(sql.includes('FROM north_storage_attempts'))return [[{...stored}]];
  if(sql.includes('FROM north_payment_attempts')){financialReads++;return [[]];}
  if(sql.startsWith('SELECT id,record_json')){const row=records.get(v[1]);return [row?[{id:row.id,record_json:JSON.stringify(row)}]:[]];}
  if(sql.startsWith('INSERT INTO entity_records')){records.set(v[1],JSON.parse(v[2]));return [{}];}
  if(sql.startsWith('UPDATE entity_records')){records.set(v[2],JSON.parse(v[0]));return [{}];}
  if(sql.startsWith('INSERT INTO north_recurring_cycles')||sql.startsWith('INSERT INTO audit_logs'))return [{}];
  if(sql.startsWith('UPDATE north_recurring_agreements')){
   if(sql.includes('next_due')){a.next_due=v[0];if(a.state==='processing')a.state=v[1];}
   else if(sql.includes("IF(state='processing','paused'")){if(a.state==='processing')a.state='paused';}
   else if(sql.includes("state='processing'"))a.state='processing';else if(sql.includes("state='paused'"))a.state='paused';
   return [{affectedRows:1}];
  }
  throw Error('Unexpected worker query: '+sql);
 };
 pool.getConnection=async()=>({query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}});
 northStore.query=async(sql,v=[])=>{
  if(sql.includes('FROM card_gateway_availability'))return [[{provider:'north',enabled:1,version:0}]];
  if(sql.includes('FROM payment_availability_settings'))return [[{card_status:'available',ebt_status:'coming_soon',version:0}]];
  if(sql.includes('FROM north_merchant_configs'))return [[]];
  if(sql.includes('FROM north_service_settings'))return [[{recurring_approved:1,storage_approved:storageApproved}]];
  if(sql.includes('FROM north_recurring_agreements')){if(sql.includes('SELECT state'))return [[{state:a.state}]];return [a.state==='active'&&a.next_due<=new Date().toISOString().slice(0,10)?[{invoice_id:a.invoice_id}]:[]];}
  if(sql.startsWith('SELECT id,record_json'))return v[0]==='Merchant'?[[{id:'m1',record_json:{id:'m1',status:'active'}}]]:query(sql,v);
  if(sql.includes('FROM moonpay_commerce_attempts')||sql.includes('FROM paypal_payment_attempts'))return [[]];
  if(sql.startsWith('INSERT IGNORE INTO north_payment_attempts')){if(!attempts.has(v[1]))attempts.set(v[1],{id:v[0],target_key:v[1],merchant_id:v[2],config_scope:v[3],checkout_id:v[4],profile_id:v[5],amount_cents:v[6],state:'creating'});return [{}];}
  if(sql.includes('FROM north_payment_attempts'))return [[attempts.get(v[0])]];
  if(sql.startsWith('UPDATE north_payment_attempts')){const row=[...attempts.values()].find(x=>x.id===v[2]||x.id===v[1]);row.state=v[0];if(sql.includes('receipt_reference'))row.receipt_reference=v[1];return [{}];}
  if(sql.startsWith('UPDATE north_recurring_agreements'))return query(sql,v);
  throw Error('Unexpected North query: '+sql);
 };
 globalThis.fetch=async(url,opts)=>{requests.push({url,opts});assert.ok(url.endsWith('/api/payments/token/sale'));assert.equal(opts.headers.Authorization,'Bearer storage-key');assert.equal(opts.headers.CheckoutId,'storage-c');assert.equal(opts.headers.ProfileId,'storage-p');const body=JSON.parse(opts.body);assert.equal(body.orig_auth_guid,'STORAGETOKEN');assert.equal(body.aci_ext,'RB');assert.equal(body.amount,10);return {ok:true,json:async()=>({auth_resp:'00',auth_guid:'CYCLE1',auth_amount:'10.00'})};};
 return {a,stored,records,requests,attempts,get financialReads(){return financialReads;},set:v=>{cancelBeforeDispatch=v.cancelBeforeDispatch??cancelBeforeDispatch;storageApproved=v.storageApproved??storageApproved;},cleanup:async()=>{
  pool.getConnection=original.conn;northStore.query=original.nquery;globalThis.fetch=original.fetch;
  for(const[key,value]of[['NORTH_CONFIG_FILE',original.primary],['NORTH_STORAGE_CONFIG_FILE',original.storage],['JWT_SECRET',original.secret]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  await fs.rm(dir,{recursive:true,force:true});
 }};
}
test('stored recurring token uses its dedicated merchant Fields credentials without the financial token age cap',async()=>{
 const f=await fixture();try{await runNorthRecurring();assert.equal(f.requests.length,1);assert.equal(f.financialReads,0);assert.equal(f.a.state,'active');assert.ok(f.a.next_due>new Date().toISOString().slice(0,10));await runNorthRecurring();assert.equal(f.requests.length,1);assert.equal([...f.records.values()].filter(x=>x.recurring_agreement_id&&x.status==='paid').length,1);}finally{await f.cleanup();}
});
test('missing storage, foreign agreement or unknown enrollment never falls back to the first sale token',async()=>{
 for(const mutate of [f=>{f.stored.receipt_cipher=null;},f=>{f.stored.merchant_id='other';},f=>{f.stored.terms_hash='changed';},f=>{f.a.enrollment_method='UNKNOWN';},f=>{f.a.consented_at=null;}]){
  const f=await fixture();try{mutate(f);await runNorthRecurring();assert.equal(f.requests.length,0);assert.equal(f.financialReads,0);assert.equal(f.a.state,'paused');}finally{await f.cleanup();}
 }
});
test('cancellation winning the final agreement lock prevents dispatch; revoked storage approval prevents charging',async()=>{
 for(const patch of [{cancelBeforeDispatch:true},{storageApproved:false}]){
  const f=await fixture();try{f.set(patch);await runNorthRecurring();assert.equal(f.requests.length,0);assert.equal(f.a.state,patch.cancelBeforeDispatch?'cancelled':'paused');}finally{await f.cleanup();}
 }
});
