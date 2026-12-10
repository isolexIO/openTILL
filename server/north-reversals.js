import crypto from 'node:crypto';
import pool from './db.js';
import {northStore} from './north-store.js';
import {requireNorthConfig,callNorthApi} from './north-payments.js';
import {cents} from './north-core.js';
import {get,put,transaction,audit,scope,fail} from './workflow-store.js';

const roles=new Set(['root_admin','super_admin','merchant_owner','merchant_admin']);
const guid=value=>typeof value==='string'&&/^[a-zA-Z0-9]{1,20}$/.test(value);
const entities={onlineorder:'OnlineOrder',invoice:'Invoice'};
const blocked=(message='This North payment requires reconciliation before any further operation.')=>fail(409,message,'NORTH_REVERSAL_RECONCILIATION_REQUIRED');

// The amount in a PARTIAL reversal means the authorization to retain. Sending
// the original amount would retain all funds. Full reversal MUST omit amount.
export function fullNorthReversalBody(reference){
 if(!guid(reference))throw fail(409,'A verified original North receipt is required','NORTH_REVERSAL_SOURCE_INVALID');
 return {payment_method:'credit',orig_auth_guid:reference,industry_type:'E',verbose_response:'Y'};
}

// This validates the response to our already-bound full-reversal request. It
// deliberately does not use the sale validator (zero is valid for a reversal).
export function verifyNorthReversalResponse(result,{originalReference}={}){
 const b=result?.body||result;
 if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.auth_resp!=='string')throw blocked('North did not return a definitive reversal result.');
 if(!guid(originalReference)||b.orig_auth_guid!==originalReference||b.tran_type!=='CCE7')throw blocked('North reversal receipt does not match the original sale and reversal operation.');
 if(b.auth_resp!=='00'){
  // Only an explicit processor decline is definitive. Transport, parser and
  // integration errors never authorize a second financial request or a void.
  if(result?.status==='Declined'&&/^[0-9]{2}$/.test(b.auth_resp)&&!['00','10'].includes(b.auth_resp))return {status:'declined',responseCode:b.auth_resp};
  throw blocked('North did not confirm the full reversal.');
 }
 if(!guid(b.auth_guid)||b.is_partial_auth===true||b.is_partial_auth==='true'||b.partial_approval===true)throw blocked('North returned an incomplete reversal receipt.');
 if(result?.status&&result.status!=='Approved')throw blocked('North reversal status conflicts with its receipt.');
 // North's verified CCE7 sandbox response reports the remaining authorized
 // amount. A full reversal leaves zero; a nonzero result is not full success.
 if(!['string','number'].includes(typeof b.auth_amount)||String(b.auth_amount).trim()===''||!Number.isFinite(Number(b.auth_amount))||Number(b.auth_amount)!==0)throw blocked('North reversal amount needs reconciliation.');
 return {status:'reversed',reference:b.auth_guid,responseCode:'00'};
}

export async function initializeNorthReversals(db=northStore){
 await db.query(`CREATE TABLE IF NOT EXISTS north_payment_reversals (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 original_attempt_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 merchant_id VARCHAR(100) NOT NULL,target_key VARCHAR(220) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 checkout_id VARCHAR(150) NOT NULL,profile_id VARCHAR(150) NOT NULL,
 original_reference VARCHAR(150) NOT NULL,original_amount_cents BIGINT NOT NULL,
 state VARCHAR(30) NOT NULL,receipt_reference VARCHAR(150) NULL,response_code VARCHAR(8) NULL,
 actor_id VARCHAR(100) NOT NULL,reason VARCHAR(500) NOT NULL,
 created_at_ms BIGINT NOT NULL,updated_at_ms BIGINT NOT NULL,
 INDEX north_reversal_merchant_state(merchant_id,state)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

function authorize(req,creating=true){
 if(!req.user)throw fail(401,'Sign-in required');
 if(req.merchantPreview||req.merchantContext||req.user.is_impersonating||req.user.demo_session)throw fail(403,'Reversals are unavailable in preview or demo sessions');
 if(!roles.has(req.user.role))throw fail(403,'Merchant owner or administrator permission required');
 const b=req.body||{},allowed=new Set(['merchant_id','attempt_id',...(creating?['reason']:[])]);
 if(Object.keys(b).some(k=>!allowed.has(k)))throw fail(400,'Unsupported reversal fields');
 if(typeof b.merchant_id!=='string'||!b.merchant_id||b.merchant_id.length>100||typeof b.attempt_id!=='string'||!b.attempt_id||b.attempt_id.length>100)throw fail(400,'Merchant and original payment attempt required');
 scope(req,'merchant',b.merchant_id);
 if(creating&&(typeof b.reason!=='string'||b.reason.trim().length<5||b.reason.length>500||/[\r\n\0]/.test(b.reason)))throw fail(400,'A short reversal reason is required');
 return {...b,reason:creating?b.reason.trim():undefined};
}
function identity(a){
 const match=/^(onlineorder|invoice):(.{1,100})$/.exec(a?.target_key||'');
 if(!match||a.config_scope!==a.merchant_id||!a.session_id||!a.token_cipher||!guid(a.receipt_reference)||!Number.isSafeInteger(Number(a.amount_cents))||Number(a.amount_cents)<=0)throw fail(409,'Only verified hosted online sales or invoice payments can use this reversal workflow','NORTH_REVERSAL_SOURCE_INVALID');
 return {kind:match[1],id:match[2],entity:entities[match[1]]};
}
function sameSource(a,b){
 return ['id','merchant_id','config_scope','target_key','checkout_id','profile_id','session_id','token_cipher','receipt_reference'].every(k=>a[k]===b[k])&&Number(a.amount_cents)===Number(b.amount_cents);
}
function matchesTarget(a,target,type){
 if(!target||target.merchant_id!==a.merchant_id||target.is_demo||target.demo_session||target.demo_session_id||target.payment_details?.demo||target.payment_details?.mock||target.payment_details?.no_funds_moved)throw blocked('The payment target does not match this live merchant.');
 let amount;try{amount=cents(type.kind==='invoice'?target.amount:target.total);}catch{throw blocked('The original payment amount is invalid.');}
 if(amount!==Number(a.amount_cents))throw blocked('The original payment amount changed.');
 if(type.kind==='invoice'&&(target.recurring_agreement_id||target.invoice_type==='subscription_plan_change'||String(target.currency||'USD').toUpperCase()!=='USD'))throw blocked('This invoice requires its existing billing workflow.');
 const d=target.payment_details||{},refs=[target.transaction_id,target.north_reference,d.north_reference,d.north_session_id].filter(Boolean);
 if(d.north_approval_reference&&d.north_approval_reference!==a.receipt_reference)throw blocked('The target original North receipt changed.');
 if(!refs.length||refs.some(ref=>ref!==a.id)||target.payment_provider&&target.payment_provider!=='north'||d.provider&&d.provider!=='north'||target.payment_method&&target.payment_method!=='card')throw blocked('The target is not paid by this exact North attempt.');
 // An online order's operational cancellation does not reverse its payment.
 // Keep fulfillment separate while still rejecting closed financial records.
 const closedStatus=['void','refunded','partially_refunded'].includes(target.status)||(target.status==='cancelled'&&type.kind!=='onlineorder');
 if(!(target.payment_status==='paid'||target.status==='paid')||closedStatus||['reversed','refunded','partially_refunded','void','voided','cancelled','disputed'].includes(target.payment_status)||target.refunded_amount||target.refund_id)throw blocked('Only an unchanged paid target can be fully reversed.');
}
async function original(db,b,{lock=false}={}){
 const [[a]]=await db.query('SELECT * FROM north_payment_attempts WHERE id=?'+(lock?' FOR UPDATE':''),[b.attempt_id]);
 if(!a||a.merchant_id!==b.merchant_id)throw fail(404,'North payment not found');
 return a;
}
async function reversal(db,id,lock=false){const [[r]]=await db.query('SELECT * FROM north_payment_reversals WHERE original_attempt_id=?'+(lock?' FOR UPDATE':''),[id]);return r||null;}
function publicResult(row){return {success:true,provider:'north',adjustment_id:row.id,original_attempt_id:row.original_attempt_id,status:row.state,amount:Number(row.original_amount_cents)/100,currency:'USD',can_retry:false,void_fallback_available:false,...(['uncertain','declined','needs_attention','dispatching'].includes(row.state)?{message:'Check this existing reversal with North before any further adjustment. No retry or automatic void was sent.'}:{})};}
function dependencies(options){return {db:options.db||pool,configFor:options.configFor||requireNorthConfig,api:options.api||callNorthApi,now:options.now||Date.now};}
function configMatches(a,c){if(c.environment!=='production'||c.currency!=='USD'||c.checkoutId!==a.checkout_id||c.profileId!==a.profile_id)throw blocked('Restore the original North merchant configuration before reversing its payment.');}
function adjustmentMatches(row,a){if(row.original_attempt_id!==a.id||row.merchant_id!==a.merchant_id||row.target_key!==a.target_key||row.checkout_id!==a.checkout_id||row.profile_id!==a.profile_id||row.original_reference!==a.receipt_reference||Number(row.original_amount_cents)!==Number(a.amount_cents))throw blocked('The reversal no longer matches the original payment.');}

export async function getNorthFullReversalStatus(req,options={}){
 const b=authorize(req,false),deps=dependencies(options),a=await original(deps.db,b),r=await reversal(deps.db,a.id);
 if(!r){
  const type=identity(a);if(a.state!=='approved')throw blocked('Only a verified approved North sale is eligible for reversal.');
  const merchant=await get(deps.db,'Merchant',b.merchant_id);
  if(!merchant||merchant.is_demo||merchant.demo_session||merchant.demo_session_id)throw fail(409,'A live merchant is required');
  matchesTarget(a,await get(deps.db,type.entity,type.id),type);
  configMatches(a,await deps.configFor(a.merchant_id,true));
  if(type.kind==='invoice'){const [agreements]=await deps.db.query('SELECT invoice_id FROM north_recurring_agreements WHERE invoice_id=? LIMIT 1',[type.id]);if(agreements.length)throw blocked('Recurring invoices require billing review before reversal.');}
  return {success:true,provider:'north',original_attempt_id:a.id,status:'not_requested',amount:Number(a.amount_cents)/100,currency:'USD',can_retry:false,void_fallback_available:false};
 }
 adjustmentMatches(r,a);
 return publicResult(r);
}

export async function createNorthFullReversal(req,options={}){
 const b=authorize(req),deps=dependencies(options),snapshot=await original(deps.db,b),type=identity(snapshot),existing=await reversal(deps.db,snapshot.id);
 if(existing){adjustmentMatches(existing,snapshot);return publicResult(existing);}
 if(snapshot.state!=='approved')throw blocked('The original North sale has no verified approval available for reversal.');
 // Disabling new sales must not prevent cancelling an existing authorization.
 const config=await deps.configFor(snapshot.merchant_id,true);configMatches(snapshot,config);
 // Original approval/reference/amount were persisted only after server-side
 // verifiedReceipt in confirmNorthSession. Session tokens expire after 30
 // minutes; their expiry does not invalidate the stored processor receipt.
 // North independently decides whether that original sale is still reversible.
 const requestId=crypto.randomUUID();
 const reserved=await transaction(deps.db,async db=>{
  const merchant=await get(db,'Merchant',b.merchant_id,true);
  if(!merchant||merchant.is_demo||merchant.demo_session||merchant.demo_session_id)throw fail(409,'A live merchant is required');
  const target=await get(db,type.entity,type.id,true),a=await original(db,b,{lock:true}),old=await reversal(db,a.id,true);
  if(old){adjustmentMatches(old,a);return {row:old,dispatch:false};}
  if(!sameSource(snapshot,a)||a.state!=='approved')throw blocked('The original North attempt changed during verification.');
  matchesTarget(a,target,type);
  if(type.kind==='invoice'){
   const [agreements]=await db.query('SELECT invoice_id FROM north_recurring_agreements WHERE invoice_id=? LIMIT 1',[type.id]);
   if(agreements.length)throw blocked('Recurring invoices require billing review before reversal.');
  }
  const currentConfig=await deps.configFor(a.merchant_id,true);configMatches(a,currentConfig);
  const row={id:requestId,original_attempt_id:a.id,merchant_id:a.merchant_id,target_key:a.target_key,checkout_id:a.checkout_id,profile_id:a.profile_id,original_reference:a.receipt_reference,original_amount_cents:Number(a.amount_cents),state:'dispatching',receipt_reference:null,response_code:null,actor_id:req.user.id,reason:b.reason,created_at_ms:deps.now(),updated_at_ms:deps.now()};
  const keys=Object.keys(row);await db.query('INSERT INTO north_payment_reversals ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')',Object.values(row));
  const [claimed]=await db.query("UPDATE north_payment_attempts SET state='reversal_pending' WHERE id=? AND state='approved'",[a.id]);
  if(claimed.affectedRows!==1)throw blocked('The original payment could not be reserved for reversal.');
  await audit(db,req,'north.reversal.requested',type.entity,type.id,{adjustment_id:row.id,original_attempt_id:a.id,amount_cents:row.original_amount_cents,reason:b.reason});
  return {row,dispatch:true};
 });
 if(!reserved.dispatch)return publicResult(reserved.row);
 let result;
 try{
  const raw=await deps.api(config,'/api/payments/reversal',{method:'PUT',body:fullNorthReversalBody(snapshot.receipt_reference),secondary:true});
  result=verifyNorthReversalResponse(raw,{originalReference:snapshot.receipt_reference});
 }catch{
  await transaction(deps.db,async db=>{
   await db.query("UPDATE north_payment_reversals SET state='uncertain',updated_at_ms=? WHERE id=? AND state='dispatching'",[deps.now(),requestId]);
   await db.query("UPDATE north_payment_attempts SET state='reversal_uncertain' WHERE id=? AND state='reversal_pending'",[snapshot.id]);
   await audit(db,req,'north.reversal.uncertain',type.entity,type.id,{adjustment_id:requestId,original_attempt_id:snapshot.id});
  });
  return publicResult({...reserved.row,state:'uncertain'});
 }
 try{
  return await transaction(deps.db,async db=>{
   const target=await get(db,type.entity,type.id,true),a=await original(db,b,{lock:true}),row=await reversal(db,a.id,true);
   if(!row||row.id!==requestId||row.state!=='dispatching'||a.state!=='reversal_pending'||!sameSource(snapshot,a))throw blocked();
   matchesTarget(a,target,type);
   if(result.status==='reversed'){
    const stamp=new Date(deps.now()).toISOString();
    await put(db,type.entity,{...target,status:type.kind==='invoice'?'void':target.status,payment_status:'reversed',reversed_at:stamp,
     payment_details:{...(target.payment_details||{}),provider:'north',north_reversal_id:row.id,reversed_amount:Number(a.amount_cents)/100}},true);
   }
   await db.query('UPDATE north_payment_reversals SET state=?,receipt_reference=?,response_code=?,updated_at_ms=? WHERE id=?',[result.status,result.reference||null,result.responseCode,deps.now(),row.id]);
   await db.query('UPDATE north_payment_attempts SET state=? WHERE id=?',[result.status==='reversed'?'reversed':'reversal_declined',a.id]);
   await audit(db,req,'north.reversal.'+result.status,type.entity,type.id,{adjustment_id:row.id,original_attempt_id:a.id,amount_cents:Number(a.amount_cents),response_code:result.responseCode});
   return publicResult({...row,state:result.status});
  });
 }catch{
  // The processor may have succeeded even if local finalization failed. Never
  // lose the dispatch marker or automatically repeat the financial operation.
  await deps.db.query("UPDATE north_payment_reversals SET state='needs_attention',receipt_reference=?,response_code=?,updated_at_ms=? WHERE id=? AND state='dispatching'",[result.reference||null,result.responseCode,deps.now(),requestId]);
  return publicResult({...reserved.row,state:'needs_attention'});
 }
}
