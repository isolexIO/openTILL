import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileNorthHostedPayments} from '../north-hosted-reconciliation.js';
import {northStore} from '../north-store.js';
import {confirmNorthSession} from '../north-payments.js';
import {seal} from '../north-core.js';

const NOW=Date.UTC(2026,10,28,18),ID='12345678-1234-1234-1234-123456789012';
function fixture(kind='order'){
 const entity={order:'Order',onlineorder:'OnlineOrder',invoice:'Invoice'}[kind];
 const target={id:'target-1',merchant_id:'merchant-1',total:12.55,amount:12.55,currency:'USD',status:kind==='order'?'ready_for_payment':kind==='onlineorder'?'pending':'sent',payment_status:'unpaid',payment_method:'card'};
 const recordKey=entity+':target-1',records=new Map([['Merchant:merchant-1',{id:'merchant-1',status:'active'}],[recordKey,target]]);
 const attempt={id:ID,target_key:kind+':target-1',merchant_id:'merchant-1',config_scope:'merchant-1',checkout_id:'checkout-1',profile_id:'profile-1',amount_cents:1255,session_id:'provider-session-1',token_cipher:'sealed-fixture-token',expires_at:NOW-1000,state:'open',created_at:new Date(NOW-10000)};
 const attempts=new Map([[ID,attempt]]),recovery=new Map(),agreements=new Map(),audits=[],calls=[];
 let time=NOW,mode='paid',hook=()=>{},paypal=false,commerce=false;
 const db={
  async beginTransaction(){this.snapshot={records:structuredClone(records),agreements:structuredClone(agreements),audits:audits.length};},
  async commit(){this.snapshot=null;},
  async rollback(){if(this.snapshot){records.clear();for(const [k,v]of this.snapshot.records)records.set(k,v);agreements.clear();for(const[k,v]of this.snapshot.agreements)agreements.set(k,v);audits.length=this.snapshot.audits;this.snapshot=null;}},release(){},
  async query(sql,v=[]){
   if(sql.startsWith('SELECT id,record_json')){const row=records.get(v[0]+':'+v[1]);return [row?[{id:row.id,record_json:structuredClone(row)}]:[]];}
   if(sql.startsWith('UPDATE entity_records')){records.set(v[1]+':'+v[2],JSON.parse(v[0]));return [{affectedRows:1}];}
   if(sql.startsWith('SELECT * FROM north_payment_attempts WHERE id=? FOR UPDATE'))return [attempts.has(v[0])?[structuredClone(attempts.get(v[0]))]:[]];
   if(sql.includes('FROM paypal_payment_attempts'))return [paypal?[{id:'paypal-pending',merchant_id:'merchant-1'}]:[]];
   if(sql.includes('FROM moonpay_commerce_attempts'))return [commerce?[{id:'commerce-pending',merchant_id:'merchant-1'}]:[]];
   if(sql.startsWith('SELECT * FROM north_recurring_agreements'))return [agreements.has(v[0])?[structuredClone(agreements.get(v[0]))]:[]];
   if(sql.startsWith('UPDATE north_recurring_agreements')){const storage=sql.includes("state='awaiting_storage'"),a=agreements.get(v[storage?1:2]);assert.equal(a.merchant_id,v[storage?2:3]);assert.equal(a.state,'consented');assert.ok(a.consented_at);Object.assign(a,{state:storage?'awaiting_storage':'active',source_attempt:v[0],next_due:storage?null:v[1]});return [{affectedRows:1}];}
   if(sql.startsWith('INSERT INTO audit_logs')){audits.push(v);return [{affectedRows:1}];}
   throw Error('Unexpected main SQL: '+sql);
  }
 };
 const store={async query(sql,v=[]){
  if(sql.startsWith('SELECT a.*'))return [[...attempts.values()].filter(a=>a.session_id&&a.token_cipher&&['open','declined','uncertain','approved'].includes(a.state)).filter(a=>{const r=recovery.get(a.id);return !r||r.status==='pending'&&r.next_check_at<=v[0]&&r.lease_until<=v[1];}).sort((a,b)=>(recovery.get(a.id)?.last_checked_at||0)-(recovery.get(b.id)?.last_checked_at||0)).slice(0,10).map(a=>structuredClone(a))];
  if(sql.startsWith('INSERT IGNORE INTO north_hosted_reconciliation')){if(!recovery.has(v[0]))recovery.set(v[0],{attempt_id:v[0],status:'pending',lease_until:0,next_check_at:0,last_checked_at:0,failures:0});return [{}];}
  if(sql.startsWith('UPDATE north_hosted_reconciliation SET lease_token=')){const r=recovery.get(v[2]),ok=r.status==='pending'&&r.lease_until<=v[3]&&r.next_check_at<=v[4];if(ok)Object.assign(r,{lease_token:v[0],lease_until:v[1]});return [{affectedRows:ok?1:0}];}
  if(sql.startsWith('UPDATE north_hosted_reconciliation SET status=')){const r=recovery.get(v[5]),ok=r.lease_token===v[6];if(ok)Object.assign(r,{status:v[0],last_checked_at:v[1],next_check_at:v[2],failures:r.failures+v[3],attention_code:v[4],lease_token:null,lease_until:0});return [{affectedRows:ok?1:0}];}
  throw Error('Unexpected recovery SQL: '+sql);
 }};
 // The fixture's confirmation stands in for the existing status-only verifier.
 const confirm=async args=>{calls.push(args);if(mode instanceof Error)throw mode;if(mode!=='paid')return {success:true,provider:'north',status:mode};const a=attempts.get(args.attemptId);a.state='approved';a.receipt_reference='approval-'+args.attemptId;await hook(a);return {success:true,status:'paid',provider:'north',session_id:args.attemptId,reference:'approval-'+args.attemptId};};
 return {records,recordKey,attempts,attempt,recovery,agreements,audits,calls,store,db,confirm,deps:{dbPool:{getConnection:async()=>db},store,confirm,now:()=>time},set:o=>{time=o.time??time;mode=o.mode??mode;hook=o.hook??hook;paypal=o.paypal??paypal;commerce=o.commerce??commerce;},target:()=>records.get(recordKey)};
}

test('closed-browser hosted approval finalizes POS, online and invoice targets using only existing confirmation',async()=>{
 for(const kind of ['order','onlineorder','invoice']){
  const f=fixture(kind),result=await reconcileNorthHostedPayments(f.deps);
  assert.equal(result.settled,1);assert.equal(f.target().payment_status,'paid');assert.equal(f.target().status,kind==='order'?'completed':kind==='onlineorder'?'confirmed':'paid');
  assert.equal(f.target().payment_provider,'north');assert.equal(f.target().transaction_id,ID);assert.equal(f.target().payment_details.north_approval_reference,'approval-'+ID);
  assert.deepEqual(f.calls,[{kind,id:'target-1',merchantId:'merchant-1',amount:12.55,attemptId:ID}]);
  assert.equal(f.recovery.get(ID).status,'settled');assert.equal(f.audits.length,1);
  assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,0);assert.equal(f.calls.length,1);
 }
});

test('already finalized legacy North targets stay unchanged and do not duplicate fulfillment or audit',async()=>{
 for(const kind of ['order','onlineorder','invoice']){
  const f=fixture(kind),t=f.target();t.status=kind==='invoice'?'paid':'completed';t.payment_status='paid';
  if(kind==='invoice'){t.payment_provider='north';t.north_reference=ID;}else t.payment_details={provider:'north',north_reference:ID};
  const before=structuredClone(t);assert.equal((await reconcileNorthHostedPayments(f.deps)).settled,1);assert.deepEqual(f.target(),before);assert.equal(f.audits.length,0);
 }
 const cash=fixture();Object.assign(cash.target(),{payment_status:'paid',payment_method:'cash',payment_details:{provider:'north',north_reference:ID}});
 assert.equal((await reconcileNorthHostedPayments(cash.deps)).needs_attention,1,'cash marked paid with stale North metadata needs manual review');
});

test('binding, cancellation, refund, unrelated receipt and amount changes become durable attention without fulfillment',async()=>{
 const changes=[t=>t.merchant_id='foreign',t=>t.total=1,t=>t.is_demo=true,t=>t.payment_status='demo',t=>t.payment_details={mock:true},t=>t.status='cancelled',t=>t.status='refunded',t=>t.payment_status='partially_refunded',t=>t.status='completed',t=>t.transaction_id='foreign-payment',t=>{t.payment_status='paid';t.payment_provider='paypal';t.transaction_id='capture-other';},t=>t.payment_details={provider:'north',north_reference:'other-attempt'}];
 for(const mutate of changes){
  const f=fixture();mutate(f.target());const before=structuredClone(f.target());
  assert.equal((await reconcileNorthHostedPayments(f.deps)).needs_attention,1);assert.deepEqual(f.target(),before);assert.equal(f.audits.length,0);assert.equal(f.recovery.get(ID).status,'needs_attention');
  f.set({time:NOW+600000});assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,0,'attention attempts must not silently overwrite a later target');
 }
});

test('provider approval is bound to the unchanged durable attempt and persisted receipt',async()=>{
 for(const mutate of [a=>a.profile_id='changed',a=>a.merchant_id='foreign',a=>a.amount_cents=1,a=>a.token_cipher='different-session',a=>a.receipt_reference='other-approval',a=>a.state='open']){
  const f=fixture();f.set({hook:mutate});assert.equal((await reconcileNorthHostedPayments(f.deps)).needs_attention,1);assert.equal(f.target().payment_status,'unpaid');
 }
 const f=fixture();f.deps.confirm=async()=>({provider:'north',status:'paid',session_id:'wrong',reference:'untrusted'});assert.equal((await reconcileNorthHostedPayments(f.deps)).needs_attention,1);assert.equal(f.target().payment_status,'unpaid');
});

test('competing PayPal, Commerce and pending or confirmed Solana attempts prevent fulfillment',async()=>{
 for(const provider of ['paypal','commerce','solana-pending','solana-confirmed']){
  const f=fixture();if(provider.startsWith('solana')){f.target().solana_payment_reference='solana-reference';f.records.set('SolanaPaymentRequest:solana-reference',{id:'solana-reference',merchant_id:'merchant-1',order_id:'target-1',target_type:'order',status:provider.endsWith('pending')?'pending':'confirmed'});}else f.set({[provider]:true});
  assert.equal((await reconcileNorthHostedPayments(f.deps)).needs_attention,1);assert.equal(f.target().payment_status,'unpaid');assert.equal(f.audits.length,0);
 }
});

test('pending mobile orders require the bound merchant station; online pending is a separate target kind',async()=>{
 const f=fixture();f.target().status='pending';f.target().station_record_id='station';f.records.set('Station:station',{id:'station',merchant_id:'merchant-1'});
 assert.equal((await reconcileNorthHostedPayments(f.deps)).settled,1);
 const other=fixture();other.target().status='pending';other.target().station_record_id='station';other.records.set('Station:station',{id:'station',merchant_id:'foreign'});
 assert.equal((await reconcileNorthHostedPayments(other.deps)).needs_attention,1);assert.equal(other.target().payment_status,'unpaid');
 const bare=fixture();bare.target().status='pending';assert.equal((await reconcileNorthHostedPayments(bare.deps)).needs_attention,1);
});

test('recurring activation requires existing matching consent and never revives paused or cancelled agreements',async()=>{
 for(const state of ['consented','awaiting_consent','paused','cancelled']){
  const f=fixture('invoice');f.agreements.set('target-1',{invoice_id:'target-1',merchant_id:'merchant-1',amount_cents:1255,frequency:'monthly',terms_hash:'a'.repeat(64),consented_at:state==='awaiting_consent'?null:'2026-11-28',state});
  assert.equal((await reconcileNorthHostedPayments(f.deps)).settled,1);
  const agreement=f.agreements.get('target-1');assert.equal(agreement.state,state==='consented'?'active':state);
  if(state==='consented'){assert.equal(agreement.source_attempt,ID);assert.equal(agreement.next_due,'2026-12-28');}else assert.equal(agreement.source_attempt,undefined);
 }
 for(const patch of [{merchant_id:'foreign'},{amount_cents:100}]){
  const f=fixture('invoice');f.agreements.set('target-1',{invoice_id:'target-1',merchant_id:'merchant-1',amount_cents:1255,state:'consented',consented_at:'2026-11-28',...patch});
  assert.equal((await reconcileNorthHostedPayments(f.deps)).needs_attention,1);assert.equal(f.target().payment_status,'unpaid');assert.equal(f.agreements.get('target-1').state,'consented');
 }
 const noConsent=fixture('invoice');noConsent.agreements.set('target-1',{merchant_id:'merchant-1',amount_cents:1255,state:'consented',frequency:'weekly',terms_hash:'a'.repeat(64),consented_at:null});
 assert.equal((await reconcileNorthHostedPayments(noConsent.deps)).settled,1);assert.equal(noConsent.agreements.get('target-1').state,'consented');
});

test('initial SALE settles the invoice but cannot activate new STORAGE billing or reuse its financial token',async()=>{
 const f=fixture('invoice');f.agreements.set('target-1',{invoice_id:'target-1',merchant_id:'merchant-1',amount_cents:1255,frequency:'monthly',terms_hash:'a'.repeat(64),consented_at:'2026-11-28',state:'consented',enrollment_method:'STORAGE'});
 assert.equal((await reconcileNorthHostedPayments(f.deps)).settled,1);
 assert.equal(f.target().status,'paid');const agreement=f.agreements.get('target-1');
 assert.equal(agreement.state,'awaiting_storage');assert.equal(agreement.next_due,null);assert.equal(agreement.source_attempt,ID);assert.equal(agreement.storage_attempt,undefined);
});

test('expired invoices can record a verified prior payment while platform or recurring-cycle targets cannot',async()=>{
 const expired=fixture('invoice');expired.target().valid_until='2020-01-01';assert.equal((await reconcileNorthHostedPayments(expired.deps)).settled,1);
 const defaultSolana=fixture('invoice');defaultSolana.target().payment_provider='solana_pay';assert.equal((await reconcileNorthHostedPayments(defaultSolana.deps)).settled,1,'default invoice preference alone is not a payment receipt');
 const solanaOrder=fixture();solanaOrder.target().payment_provider='solana_pay';assert.equal((await reconcileNorthHostedPayments(solanaOrder.deps)).needs_attention,1);
 for(const patch of [{currency:'EUR'},{invoice_type:'subscription_plan_change'},{recurring_agreement_id:'automatic-cycle'}]){
  const f=fixture('invoice');Object.assign(f.target(),patch);assert.equal((await reconcileNorthHostedPayments(f.deps)).needs_attention,1);assert.equal(f.target().payment_status,'unpaid');
 }
});

test('pending and transient statuses back off without recording payment or exposing error details',async()=>{
 const f=fixture();f.set({mode:'pending'});assert.equal((await reconcileNorthHostedPayments(f.deps)).pending,1);assert.equal(f.target().payment_status,'unpaid');assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,0);
 f.set({time:NOW+30000,mode:Object.assign(Error('secret-provider-token-do-not-store'),{status:503})});assert.equal((await reconcileNorthHostedPayments(f.deps)).pending,1);
 const r=f.recovery.get(ID);assert.equal(r.next_check_at,NOW+330000);assert.equal(r.failures,1);assert.equal(r.attention_code,'NORTH_STATUS_UNAVAILABLE');assert.ok(!JSON.stringify(r).includes('secret-provider'));
 f.set({time:NOW+60000,mode:'paid'});assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,0);
 f.set({time:NOW+330000});assert.equal((await reconcileNorthHostedPayments(f.deps)).settled,1);
});

test('durable leases prevent overlapping workers from confirming the same attempt',async()=>{
 const f=fixture();let release;const pending=new Promise(resolve=>{release=resolve;});f.set({hook:()=>pending});
 const first=reconcileNorthHostedPayments(f.deps);await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,0);release();assert.equal((await first).settled,1);assert.equal(f.calls.length,1);
});

test('batches are bounded and fair, excluding direct or lost-create attempts without session tokens',async()=>{
 const f=fixture();f.set({mode:'pending'});for(let i=1;i<13;i++)f.attempts.set('attempt-'+i,{...f.attempt,id:'attempt-'+i});
 f.attempts.set('direct',{...f.attempt,id:'direct',token_cipher:null,session_id:null,state:'approved'});
 f.attempts.set('lost-create',{...f.attempt,id:'lost-create',token_cipher:null,session_id:null,state:'uncertain'});
 assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,10);assert.equal((await reconcileNorthHostedPayments(f.deps)).checked,3);assert.equal(f.calls.length,13);
 assert.ok(!f.calls.some(c=>['direct','lost-create'].includes(c.attemptId)));
});

test('real North confirmation uses only status GET after gateway disablement, retaining merchant and receipt checks',async()=>{
 const f=fixture(),oldQuery=northStore.query,oldFetch=globalThis.fetch,oldSecret=process.env.JWT_SECRET;
 process.env.JWT_SECRET='north-recovery-fixture-secret-not-production';f.attempt.token_cipher=seal('fixture-session-token',process.env.JWT_SECRET);
 const requests=[];
 northStore.query=async(sql,v=[])=>{
  if(sql.includes('FROM north_merchant_configs'))return [[{scope_key:'merchant-1',checkout_id:'checkout-1',profile_id:'profile-1',private_key_cipher:seal('fixture-private-key',process.env.JWT_SECRET,'credential'),environment:'production',currency:'USD',enabled:0,certified:0}]];
  if(sql.startsWith('SELECT * FROM north_payment_attempts WHERE id=? AND target_key=?'))return [v[0]===ID&&v[1]===f.attempt.target_key?[structuredClone(f.attempt)]:[]];
  if(sql.startsWith('UPDATE north_payment_attempts SET state=?,receipt_reference=')){assert.equal(v[2],ID);Object.assign(f.attempt,{state:v[0],receipt_reference:v[1]});return [{affectedRows:1}];}
  throw Error('A gateway activation or financial operation must not be requested: '+sql);
 };
 globalThis.fetch=async(url,options)=>{requests.push({url,method:options.method});assert.equal(url,'https://checkout.north.com/api/sessions/status');assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.equal(options.headers.SessionToken,'fixture-session-token');return {ok:true,json:async()=>({status:'Approved',body:{auth_resp:'00',auth_guid:'actual-fixture-approval',auth_amount:'12.55'}})};};
 try{f.deps.confirm=confirmNorthSession;assert.equal((await reconcileNorthHostedPayments(f.deps)).settled,1);assert.equal(requests.length,1);assert.equal(f.target().payment_details.north_approval_reference,'actual-fixture-approval');}
 finally{northStore.query=oldQuery;globalThis.fetch=oldFetch;if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;}
});
