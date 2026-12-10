import crypto from 'node:crypto';
import pool from './db.js';
import {northStore} from './north-store.js';
import {confirmNorthSession} from './north-payments.js';
import {cents} from './north-core.js';
import {nextBillingDate} from './north-channel-store.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';
import {get,put,transaction,audit,fail} from './workflow-store.js';

const TYPES={order:'Order',onlineorder:'OnlineOrder',invoice:'Invoice'};
const INTERVAL=30000, LEASE_MS=60000;
const attention=code=>fail(409,'This existing North payment needs merchant reconciliation.',code);
const hosted=a=>a&&['open','declined','uncertain','approved'].includes(a.state)&&typeof a.token_cipher==='string'&&a.token_cipher.length>0&&typeof a.session_id==='string'&&a.session_id.length>0;
function targetIdentity(a){
 const match=/^(order|onlineorder|invoice):(.{1,100})$/.exec(a?.target_key||'');
 if(!match||!a.id||a.config_scope!==a.merchant_id||!Number.isSafeInteger(Number(a.amount_cents))||Number(a.amount_cents)<=0)throw attention('NORTH_ATTEMPT_BINDING_CHANGED');
 return {kind:match[1],id:match[2],entity:TYPES[match[1]]};
}
function sameAttempt(a,b){
 const keys=['id','target_key','merchant_id','config_scope','checkout_id','profile_id','session_id','token_cipher'];
 return keys.every(key=>a?.[key]===b?.[key])&&Number(a?.amount_cents)===Number(b?.amount_cents);
}
function matchesTarget(a,target,identity){
 if(!target||target.id!==identity.id||target.merchant_id!==a.merchant_id||target.is_demo||target.demo_session||target.demo_session_id||target.payment_status==='demo'||target.payment_details?.demo||target.payment_details?.mock)throw attention('NORTH_TARGET_BINDING_CHANGED');
 let amount;try{amount=cents(identity.kind==='invoice'?target.amount:target.total);}catch{throw attention('NORTH_TARGET_AMOUNT_CHANGED');}
 if(amount!==Number(a.amount_cents))throw attention('NORTH_TARGET_AMOUNT_CHANGED');
 if(identity.kind==='invoice'&&(String(target.currency||'USD').toUpperCase()!=='USD'||target.invoice_type==='subscription_plan_change'||target.recurring_agreement_id))throw attention('NORTH_TARGET_BINDING_CHANGED');
}
function settledByThisAttempt(target,a){
 const details=target.payment_details||{};
 const ids=[target.transaction_id,target.north_reference,details.north_reference,details.north_session_id].filter(Boolean);
 return ids.length>0&&ids.every(id=>id===a.id)
  &&(!target.payment_method||target.payment_method==='card')
  &&(!target.payment_provider||target.payment_provider==='north')&&(!details.provider||details.provider==='north');
}
function targetPaid(target){return target.payment_status==='paid'||target.status==='paid';}
function hasOtherReceipt(target,kind){
 const details=target.payment_details||{};
 return !!(target.transaction_id||target.paid_at||target.north_reference||details.north_reference||details.north_session_id
  ||target.wallet_checkout_session_id||target.payment_intent_id||target.stripe_payment_intent_id||target.mobile_stripe_session_id||target.stripe_checkout_session_id
  ||target.stripe_payment?.id||details.stripe_session_id||details.stripe_payment_intent_id||details.capture_id||details.signature
  ||target.payment_provider&&target.payment_provider!=='north'&&!(kind==='invoice'&&target.payment_provider==='solana_pay'&&!target.solana_payment_reference)
  ||details.provider&&details.provider!=='north');
}
export async function initializeNorthHostedReconciliation(db=northStore){
 await db.query(`CREATE TABLE IF NOT EXISTS north_hosted_reconciliation (
  attempt_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_until BIGINT NOT NULL DEFAULT 0,last_checked_at BIGINT NOT NULL DEFAULT 0,next_check_at BIGINT NOT NULL DEFAULT 0,
  failures INT UNSIGNED NOT NULL DEFAULT 0,attention_code VARCHAR(80) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX north_hosted_due(status,next_check_at,lease_until)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
function dependencies(options={}){
 return {dbPool:options.dbPool||pool,store:options.store||northStore,confirm:options.confirm||confirmNorthSession,now:options.now||Date.now};
}
async function claim(a,deps){
 await deps.store.query('INSERT IGNORE INTO north_hosted_reconciliation (attempt_id) VALUES (?)',[a.id]);
 const lease=crypto.randomUUID(),now=deps.now();
 const [result]=await deps.store.query("UPDATE north_hosted_reconciliation SET lease_token=?,lease_until=? WHERE attempt_id=? AND status='pending' AND lease_until<=? AND next_check_at<=?",[lease,now+LEASE_MS,a.id,now,now]);
 return result.affectedRows===1?lease:null;
}
async function finish(a,lease,deps,{status='pending',code=null,failed=false}={}){
 const now=deps.now();
 await deps.store.query('UPDATE north_hosted_reconciliation SET status=?,last_checked_at=?,next_check_at=?,lease_token=NULL,lease_until=0,failures=failures+?,attention_code=? WHERE attempt_id=? AND lease_token=?',
  [status,now,now+(failed?300000:INTERVAL),failed?1:0,code,a.id,lease]);
 return status;
}
async function finalize(a,receipt,deps){
 if(receipt?.provider!=='north'||receipt.status!=='paid'||receipt.session_id!==a.id||typeof receipt.reference!=='string'||!receipt.reference||receipt.reference.length>150)throw attention('NORTH_RECEIPT_BINDING_CHANGED');
 const identity=targetIdentity(a);
 return transaction(deps.dbPool,async db=>{
  const merchant=await get(db,'Merchant',a.merchant_id,true);
  if(!merchant||merchant.is_demo||merchant.demo_session||merchant.demo_session_id)throw attention('NORTH_MERCHANT_BINDING_CHANGED');
  const target=await get(db,identity.entity,identity.id,true);
  matchesTarget(a,target,identity);
  const [[current]]=await db.query('SELECT * FROM north_payment_attempts WHERE id=? FOR UPDATE',[a.id]);
  if(!sameAttempt(a,current)||current.state!=='approved'||current.receipt_reference!==receipt.reference)throw attention('NORTH_RECEIPT_BINDING_CHANGED');
  if(['cancelled','void','refunded','partially_refunded'].includes(target.status)||['reversed','refunded','partially_refunded'].includes(target.payment_status))throw attention('NORTH_TARGET_CLOSED');
  if(targetPaid(target)){
   if(!settledByThisAttempt(target,a))throw attention('NORTH_TARGET_ALREADY_PAID');
   return {alreadySettled:true};
  }
  if(hasOtherReceipt(target,identity.kind))throw attention('NORTH_TARGET_RECEIPT_CONFLICT');
  if(identity.kind==='order'){
   const mobile=target.status==='pending'&&target.payment_method==='card'&&target.station_record_id;
   if(!['ready_for_payment','payment_in_progress'].includes(target.status)&&!mobile)throw attention('NORTH_TARGET_STATUS_CHANGED');
   if(target.status==='payment_in_progress'&&target.payment_method!=='card')throw attention('NORTH_TARGET_STATUS_CHANGED');
   if(mobile){const station=await get(db,'Station',target.station_record_id);if(!station||station.merchant_id!==a.merchant_id)throw attention('NORTH_TARGET_BINDING_CHANGED');}
  }else if(identity.kind==='onlineorder'){
   if(target.status!=='pending'||target.payment_method!=='card')throw attention('NORTH_TARGET_STATUS_CHANGED');
  }else if(!['draft','sent','pending','overdue'].includes(target.status))throw attention('NORTH_TARGET_STATUS_CHANGED');
  await assertNoActivePayPalPayment({kind:identity.kind,id:identity.id,merchantId:a.merchant_id},db);
  await assertNoActiveMoonPayCommercePayment({kind:identity.kind,id:identity.id,merchantId:a.merchant_id},db);
  if(target.solana_payment_reference){
   const intent=await get(db,'SolanaPaymentRequest',target.solana_payment_reference);
   if(!intent||intent.merchant_id!==a.merchant_id||intent.order_id!==identity.id||(intent.target_type||'order')!==(identity.kind==='onlineorder'?'online_order':identity.kind)||['pending','confirmed'].includes(intent.status))throw attention('NORTH_OTHER_PAYMENT_PENDING');
  }
  let agreement;
  if(identity.kind==='invoice'){
   [[agreement]]=await db.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE',[identity.id]);
   if(agreement&&(agreement.merchant_id!==a.merchant_id||Number(agreement.amount_cents)!==Number(a.amount_cents)))throw attention('NORTH_RECURRING_BINDING_CHANGED');
  }
  const stamp=new Date(deps.now()).toISOString();
  await put(db,identity.entity,{...target,status:identity.kind==='invoice'?'paid':identity.kind==='onlineorder'?'confirmed':'completed',payment_status:'paid',payment_method:'card',payment_provider:'north',transaction_id:a.id,north_reference:a.id,paid_at:stamp,
   payment_details:{...(target.payment_details||{}),provider:'north',north_session_id:a.id,north_reference:a.id,north_approval_reference:receipt.reference}},true);
  // Recover the already-consented first payment only. Paused/cancelled agreements
  // stay paused/cancelled, and this worker never performs a recurring charge.
  if(agreement?.state==='consented'&&agreement.consented_at&&/^[a-f0-9]{64}$/.test(agreement.terms_hash||'')&&['weekly','monthly'].includes(agreement.frequency)){
   if(agreement.enrollment_method==='STORAGE')await db.query("UPDATE north_recurring_agreements SET state='awaiting_storage',source_attempt=?,next_due=NULL WHERE invoice_id=? AND merchant_id=? AND state='consented' AND consented_at IS NOT NULL",[a.id,identity.id,a.merchant_id]);
   else await db.query("UPDATE north_recurring_agreements SET state='active',source_attempt=?,next_due=? WHERE invoice_id=? AND merchant_id=? AND state='consented' AND consented_at IS NOT NULL",[a.id,nextBillingDate(stamp.slice(0,10),agreement.frequency),identity.id,a.merchant_id]);
  }
  await audit(db,{ip:null},'north.hosted.payment.reconciled',identity.entity,identity.id,{attempt_id:a.id,reference:receipt.reference,amount_cents:Number(a.amount_cents)});
  return {alreadySettled:false};
 });
}
export async function reconcileNorthHostedPayments(options={}){
 const deps=dependencies(options),now=deps.now();
 // Direct terminal and recurring attempts have no hosted session token and are
 // deliberately excluded. A missing create response is never recreated here.
 const [rows]=await deps.store.query(`SELECT a.* FROM north_payment_attempts a LEFT JOIN north_hosted_reconciliation r ON r.attempt_id=a.id
  WHERE a.session_id IS NOT NULL AND a.token_cipher IS NOT NULL AND a.state IN ('open','declined','uncertain','approved')
  AND (r.attempt_id IS NULL OR (r.status='pending' AND r.next_check_at<=? AND r.lease_until<=?))
  ORDER BY COALESCE(r.last_checked_at,0),a.created_at,a.id LIMIT 10`,[now,now]);
 const result={checked:0,settled:0,pending:0,needs_attention:0};
 for(const a of rows){
  if(!hosted(a))continue;
  const lease=await claim(a,deps);if(!lease)continue;
  result.checked++;
  try{
   const identity=targetIdentity(a);
   // confirmNorthSession rechecks the original merchant, amount, checkout and
   // profile binding. Its confirming path permits status reads after pausing
   // the gateway, without authorizing a new payment or reopening checkout.
   const receipt=await deps.confirm({kind:identity.kind,id:identity.id,merchantId:a.merchant_id,amount:Number(a.amount_cents)/100,attemptId:a.id});
   if(receipt?.status!=='paid'){await finish(a,lease,deps);result.pending++;continue;}
   await finalize(a,receipt,deps);
   await finish(a,lease,deps,{status:'settled'});result.settled++;
  }catch(error){
   const review=[400,403,404,409].includes(Number(error.status))||error.code==='ER_DUP_ENTRY';
   await finish(a,lease,deps,{status:review?'needs_attention':'pending',code:review&&/^NORTH_[A-Z_]+$/.test(error.code||'')?error.code:review?'NORTH_RECONCILIATION_REQUIRED':'NORTH_STATUS_UNAVAILABLE',failed:!review});
   if(review)result.needs_attention++;else result.pending++;
  }
 }
 return result;
}
let started=false;
export function startNorthHostedReconciliation(options={}){
 if(started)return;started=true;let busy=false;
 const run=async()=>{if(busy)return;busy=true;try{await reconcileNorthHostedPayments(options);}catch{/* Preserve durable attempts; retry without logging tokens or provider bodies. */}finally{busy=false;}};
 const timer=setInterval(run,INTERVAL);timer.unref?.();void run();
 return ()=>{clearInterval(timer);started=false;};
}
