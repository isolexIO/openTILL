import crypto from 'node:crypto';
import pool from './db.js';
import {northStore} from './north-store.js';
import {callNorthApi} from './north-payments.js';
import {requireNorthStorageConfig} from './north-storage-config.js';
import {northServices} from './north-direct.js';
import {cents,seal,unseal} from './north-core.js';
import {nextBillingDate} from './north-channel-store.js';
import {get,transaction,fail,audit} from './workflow-store.js';

const invalid=()=>fail(409,'Saved-card enrollment requires reconciliation. No replacement request was sent.','NORTH_STORAGE_RECONCILIATION_REQUIRED');
const bindings=['id','invoice_id','merchant_id','config_scope','checkout_id','profile_id','terms_hash','session_id','token_cipher'];
const sameAttempt=(a,b)=>bindings.every(key=>a?.[key]===b?.[key]);
function dependencies(options={}){return {pool:options.pool||pool,store:options.store||northStore,config:options.config||requireNorthStorageConfig,services:options.services||northServices,request:options.request||callNorthApi,now:options.now||Date.now,secret:options.secret||process.env.JWT_SECRET};}
function validateAgreement(invoice,agreement,termsHash){
 if(!invoice||invoice.status!=='paid'||invoice.invoice_type==='subscription_plan_change'||invoice.is_demo||invoice.recurring_agreement_id||String(invoice.currency||'USD').toUpperCase()!=='USD')throw fail(409,'Pay the initial merchant invoice before setting up automatic billing.','NORTH_STORAGE_INITIAL_PAYMENT_REQUIRED');
 if(!agreement||agreement.invoice_id!==invoice.id||agreement.merchant_id!==invoice.merchant_id||agreement.enrollment_method!=='STORAGE'||!agreement.consented_at||!['weekly','monthly'].includes(agreement.frequency)||! /^[a-f0-9]{64}$/.test(agreement.terms_hash||'')||agreement.terms_hash!==termsHash||Number(agreement.amount_cents)!==cents(invoice.amount))throw fail(409,'The recurring billing agreement changed. Review the current terms.','NORTH_STORAGE_TERMS_CHANGED');
}
function matchesConfig(a,c,merchantId,invoiceId,termsHash){return a?.invoice_id===invoiceId&&a.merchant_id===merchantId&&a.config_scope===merchantId&&a.checkout_id===c.checkoutId&&a.profile_id===c.profileId&&a.terms_hash===termsHash;}
function assertSecret(secret){if(typeof secret!=='string'||secret.length<32)throw fail(503,'Saved-card encryption is unavailable.','NORTH_STORAGE_ENCRYPTION_UNAVAILABLE');}
function sessionResponse(a,secret){return {success:true,provider:'north_storage',transaction_type:'STORAGE',status:'pending',session_id:a.id,north_session:{id:a.id,token:unseal(a.token_cipher,secret,'storage-session'),amount:0,expires_at:Number(a.expires_at),transaction_type:'STORAGE',mode:'fields'}};}
export function verifiedStorageReceipt(result){
 if(result?.status!=='Approved')return null;
 const b=result.body,amount=b?.auth_amount;
 // The documented STORAGE receipt is an approved zero-dollar AVS result. Do
 // not invent a tran_type echo: the processor may return its CCx0 operation.
 if(!b||b.auth_resp!=='00'||typeof b.auth_guid!=='string'||! /^[a-zA-Z0-9]{1,20}$/.test(b.auth_guid)||!(amount===0||typeof amount==='string'&&/^0(?:\.0{1,2})?$/.test(amount)))throw invalid();
 return {reference:b.auth_guid};
}
export async function createNorthStorageSession({invoiceId,merchantId,termsHash,consent,ip},options={}){
 const d=dependencies(options);assertSecret(d.secret);
 if(consent!==true)throw fail(400,'Explicitly authorize storing this card and the recurring billing terms.','NORTH_STORAGE_CONSENT_REQUIRED');
 const c=await d.config(merchantId),services=await d.services(merchantId);
 if(!services.recurring_approved||!services.storage_approved)throw fail(503,'North saved-card enrollment is awaiting Fields checkout certification.','NORTH_STORAGE_NOT_APPROVED');
 const id=crypto.randomUUID();
 const a=await transaction(d.pool,async db=>{
  const invoice=await get(db,'Invoice',invoiceId,true),[[agreement]]=await db.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE',[invoiceId]);
  validateAgreement(invoice,agreement,termsHash);
  if(invoice.merchant_id!==merchantId)throw fail(403,'This invoice belongs to another merchant.');
  if(!['awaiting_storage','active'].includes(agreement.state))throw fail(409,'Automatic billing is paused or cancelled.','NORTH_STORAGE_AGREEMENT_CLOSED');
  // A durable independent reservation survives outer transaction rollback and
  // ambiguous provider timeouts. There is one enrollment per immutable terms.
  await d.store.query('INSERT IGNORE INTO north_storage_attempts (id,invoice_id,merchant_id,config_scope,checkout_id,profile_id,terms_hash,consent_ip) VALUES (?,?,?,?,?,?,?,?)',[id,invoiceId,merchantId,merchantId,c.checkoutId,c.profileId,termsHash,ip||null]);
  const [[attempt]]=await d.store.query('SELECT * FROM north_storage_attempts WHERE invoice_id=? AND terms_hash=?',[invoiceId,termsHash]);
  if(!matchesConfig(attempt,c,merchantId,invoiceId,termsHash))throw invalid();
  return attempt;
 });
 if(a.id!==id){
  if(a.state==='stored')return confirmNorthStorageSession({invoiceId,merchantId,attemptId:a.id},options);
  if(a.token_cipher&&a.session_id&&['open','declined'].includes(a.state)&&Number(a.expires_at)>d.now())return sessionResponse(a,d.secret);
  throw invalid();
 }
 try{
  const result=await transaction(d.pool,async db=>{
   const invoice=await get(db,'Invoice',invoiceId,true),[[agreement]]=await db.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE',[invoiceId]);
   validateAgreement(invoice,agreement,termsHash);
   if(agreement.state!=='awaiting_storage')throw fail(409,'Automatic billing was paused or cancelled before card setup.','NORTH_STORAGE_AGREEMENT_CLOSED');
   const latestConfig=await d.config(merchantId),latestServices=await d.services(merchantId);
   if(!matchesConfig(a,latestConfig,merchantId,invoiceId,termsHash)||!latestServices.recurring_approved||!latestServices.storage_approved)throw fail(503,'Saved-card enrollment approval changed before setup.','NORTH_STORAGE_NOT_APPROVED');
   // Cancellation is serialized with the final consent check and dispatch.
   return d.request(latestConfig,'/api/sessions',{method:'POST',body:{checkoutId:latestConfig.checkoutId,profileId:latestConfig.profileId,amount:0,transactionType:'STORAGE',customerChoosesAmount:false,metadata:a.id,additionalFields:{order_nbr:a.id.replaceAll('-','').slice(0,25),invoice_nbr:a.id.replaceAll('-','').slice(0,25),verbose_response:'Y'}}});
  });
  const s=result?.session,expiry=Date.parse(s?.expiresAt);
  if(typeof result?.token!=='string'||!result.token||s?.checkoutId!==c.checkoutId||s?.profileId!==c.profileId||s?.type!=='fields'||s?.amount!==0||typeof s?.id!=='string'||!s.id||!Number.isFinite(expiry)||expiry<=d.now()||expiry>d.now()+31*60000)throw invalid();
  const tokenCipher=seal(result.token,d.secret,'storage-session');
  await d.store.query("UPDATE north_storage_attempts SET state='open',session_id=?,token_cipher=?,expires_at=? WHERE id=? AND state='creating'",[s.id,tokenCipher,expiry,a.id]);
  return sessionResponse({...a,session_id:s.id,token_cipher:tokenCipher,expires_at:expiry},d.secret);
 }catch(e){await d.store.query("UPDATE north_storage_attempts SET state='uncertain' WHERE id=? AND state='creating'",[a.id]);throw e;}
}
export async function confirmNorthStorageSession({invoiceId,merchantId,attemptId},options={}){
 const d=dependencies(options);assertSecret(d.secret);
 const [[a]]=await d.store.query('SELECT * FROM north_storage_attempts WHERE id=? AND invoice_id=?',[attemptId,invoiceId]);
 if(!a||a.merchant_id!==merchantId||a.config_scope!==merchantId)throw fail(403,'Saved-card enrollment does not belong to this invoice.');
 const c=await d.config(merchantId,true);
 if(!matchesConfig(a,c,merchantId,invoiceId,a.terms_hash)||!a.token_cipher||!a.session_id||!['open','declined','uncertain','stored'].includes(a.state))throw invalid();
 let receipt;
 if(a.state==='stored'&&a.receipt_cipher){receipt={reference:unseal(a.receipt_cipher,d.secret,'storage-bric')};}
 else{
  const result=await d.request(c,'/api/sessions/status',{token:unseal(a.token_cipher,d.secret,'storage-session')});
  receipt=verifiedStorageReceipt(result);
  if(!receipt){
   const status=result?.status==='Declined'?'declined':'pending';
   if(status==='declined')await d.store.query("UPDATE north_storage_attempts SET state='declined' WHERE id=? AND state IN ('open','declined','uncertain')",[a.id]);
   return {success:true,provider:'north_storage',transaction_type:'STORAGE',status,session_id:a.id};
  }
 }
 if(!/^[a-zA-Z0-9]{1,20}$/.test(receipt.reference))throw invalid();
 return transaction(d.pool,async db=>{
  const invoice=await get(db,'Invoice',invoiceId,true),[[agreement]]=await db.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE',[invoiceId]);
  validateAgreement(invoice,agreement,a.terms_hash);
  const [[current]]=await db.query('SELECT * FROM north_storage_attempts WHERE id=? FOR UPDATE',[a.id]);
  if(!sameAttempt(a,current)||!['open','declined','uncertain','stored'].includes(current.state))throw invalid();
  if(current.state!=='stored')await db.query("UPDATE north_storage_attempts SET state='stored',receipt_cipher=?,verified_at=CURRENT_TIMESTAMP WHERE id=?",[seal(receipt.reference,d.secret,'storage-bric'),a.id]);
  // Storing a card is not a payment. The already-paid invoice is never updated.
  // A cancellation/pause while North was answering must never be reversed.
  if(agreement.state==='awaiting_storage'){
   const services=await d.services(merchantId);
   let configurationReady=false;
   try{configurationReady=matchesConfig(a,await d.config(merchantId),merchantId,invoiceId,a.terms_hash);}catch{configurationReady=false;}
   if(configurationReady&&services.recurring_approved&&services.storage_approved){
    const next=nextBillingDate(new Date(d.now()).toISOString().slice(0,10),agreement.frequency);
    await db.query("UPDATE north_recurring_agreements SET state='active',storage_attempt=?,next_due=? WHERE invoice_id=? AND merchant_id=? AND state='awaiting_storage' AND terms_hash=?",[a.id,next,invoiceId,merchantId,a.terms_hash]);
    await audit(db,{ip:null},'north.recurring.storage_verified','Invoice',invoiceId,{attempt_id:a.id});
    return {success:true,provider:'north_storage',transaction_type:'STORAGE',status:'stored',session_id:a.id,active:true,recurring_state:'active'};
   }
  }
  return {success:true,provider:'north_storage',transaction_type:'STORAGE',status:'stored',session_id:a.id,active:agreement.state==='active'&&agreement.storage_attempt===a.id,recurring_state:agreement.state};
 });
}
export function northStorageRecurringSource(attempt,agreement,secret){
 if(!attempt||attempt.id!==agreement.storage_attempt||attempt.invoice_id!==agreement.invoice_id||attempt.merchant_id!==agreement.merchant_id||attempt.config_scope!==agreement.merchant_id||attempt.terms_hash!==agreement.terms_hash||attempt.state!=='stored'||!attempt.verified_at||!attempt.receipt_cipher)throw invalid();
 const reference=unseal(attempt.receipt_cipher,secret,'storage-bric');
 if(!/^[a-zA-Z0-9]{1,20}$/.test(reference))throw invalid();
 return {id:attempt.id,merchant_id:attempt.merchant_id,config_scope:attempt.config_scope,checkout_id:attempt.checkout_id,profile_id:attempt.profile_id,state:'approved',receipt_reference:reference,source_type:'STORAGE'};
}
