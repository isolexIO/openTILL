import {merchantCurrency,assertUSDMerchant} from '../shared/currency.js';
import {requireCardGateway,getCardGateways} from './card-gateways.js';
import {getPaymentAvailability,requirePaymentAvailable} from './payment-availability.js';
import {assertNoPendingSolanaPayment} from './north-payment-overlap.js';
import crypto from 'node:crypto';
import {northStore} from './north-store.js';
export {northStore} from './north-store.js';
import {loadNorthConfig,initializeNorthConfig,northConfigurationReady} from './north-config.js';
import {northAttributionStatus} from './north-attribution.js';
import {fail,get} from './workflow-store.js';
import {cents,seal,unseal,verifiedReceipt} from './north-core.js';
const host='https://checkout.north.com';
// Credentials are deliberately outside entity_records and all generic entity APIs.
export async function requireNorthConfig(scope,confirming=false) {
 if(scope==='platform')throw fail(409,'Open the support invoice to choose a platform payment method.','DUC_SUBSCRIPTION_REQUIRED');
 if(!confirming){await requirePaymentAvailable('card');await requireCardGateway('north');}
 const c=await loadNorthConfig(scope);
 if(!c?.privateKey||!c.checkoutId||!c.profileId||c.currency!=='USD'||c.environment!=='production'||(!confirming&&!northConfigurationReady(c)))throw fail(503,'North live card payments are awaiting merchant configuration and production certification','NORTH_NOT_CONFIGURED');
 if(!confirming){const merchant=await get(northStore,'Merchant',scope);if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');assertUSDMerchant(merchant,'North');if(!northAttributionStatus(merchant,c).verified)throw fail(409,'Record North confirmation of the merchant MID and referring ambassador assignment before accepting payments','NORTH_ATTRIBUTION_REQUIRED');}
 return c;
}
export async function northReadiness(scope){
 if(scope==='platform')return {provider:'duc',configured:false,hosted_checkout:false,can_accept_payments:false,terminal_ready:false,reason:'Open the support invoice to choose a platform payment method.'};
 try{
  const c=await loadNorthConfig(scope),availability=await getPaymentAvailability(),gatewayEnabled=(await getCardGateways()).gateways.find(g=>g.id==='north')?.enabled===true;
  const merchant=await get(northStore,'Merchant',scope),attribution=northAttributionStatus(merchant,c),configured=!!(c?.privateKey&&c.checkoutId&&c.profileId),configurationReady=merchantCurrency(merchant)==='USD'&&northConfigurationReady(c)&&merchant?.status==='active'&&merchant.is_demo!==true&&attribution.verified,ready=configurationReady&&availability.card==='available'&&gatewayEnabled;
  return {provider:'north',configured,configuration_ready:configurationReady,attribution,availability:availability.card,environment:c?.environment||'sandbox',hosted_checkout:ready,can_accept_payments:ready,terminal_ready:false,onboarding_status:c?.onboardingStatus||'not_started',onboarding_url:c?.onboardingUrl||null,has_merchant_id:!!c?.mid,reason:merchantCurrency(merchant)!=='USD'?'North currently requires a USD-priced catalog':!gatewayEnabled?'North is paused by Super Admin':availability.card==='coming_soon'?'Credit/debit card payments are coming soon':!attribution.verified?'Record North confirmation of this merchant MID and referring ambassador assignment':ready?null:'Live payments require an active merchant, North production approval and enabled merchant credentials'};
 }catch{return {provider:'north',configured:false,configuration_ready:false,hosted_checkout:false,can_accept_payments:false,terminal_ready:false,onboarding_status:'not_started',reason:'North payment configuration is unavailable'};}
}
export async function initializeNorthPayments(){await initializeNorthConfig();await northStore.query(`CREATE TABLE IF NOT EXISTS north_payment_attempts (
 id CHAR(36) PRIMARY KEY, target_key VARCHAR(220) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 merchant_id VARCHAR(100) NOT NULL, config_scope VARCHAR(100) NOT NULL, checkout_id VARCHAR(150) NOT NULL, profile_id VARCHAR(150) NOT NULL,
 amount_cents BIGINT NOT NULL, session_id VARCHAR(150) NULL UNIQUE, token_cipher TEXT NULL, expires_at BIGINT NULL,
 state VARCHAR(30) NOT NULL DEFAULT 'creating', receipt_reference VARCHAR(150) NULL UNIQUE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);}
export async function callNorthApi(c,path,{method='GET',body,token,secondary=false,timeoutMs=15000}={}) {
 try {const r=await fetch(host+path,{method,headers:{Authorization:'Bearer '+c.privateKey,'Content-Type':'application/json','User-Agent':'openTILL Embedded Checkout',...(token?{SessionToken:token,checkoutId:c.checkoutId}:{}),...(secondary?{CheckoutId:c.checkoutId,ProfileId:c.profileId}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(Math.min(120000,Math.max(1000,timeoutMs))),redirect:'error'});if(!r.ok)throw new Error('provider');return await r.json();}catch{throw fail(503,'North did not return a verified response. Do not retry a payment until its status is checked.','NORTH_RESPONSE_UNCERTAIN');}
}
export async function createNorthSession({kind,id,merchantId,amount,platform=false}) {
 if(platform||merchantId==='platform')throw fail(409,'Open the support invoice to choose a platform payment method.','DUC_SUBSCRIPTION_REQUIRED');
 const scope=merchantId,c=await requireNorthConfig(scope),total=cents(amount),target=kind+':'+id;
 if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw fail(503,'North session encryption is unavailable');
 await assertNoPendingSolanaPayment({kind,id,merchantId,amount});
 const attemptId=crypto.randomUUID();
 // Autocommit before the external request: a crash/timeout cannot silently open a second payment session.
 await northStore.query('INSERT IGNORE INTO north_payment_attempts (id,target_key,merchant_id,config_scope,checkout_id,profile_id,amount_cents) VALUES (?,?,?,?,?,?,?)',[attemptId,target,merchantId,scope,c.checkoutId,c.profileId,total]);
 const [[a]]=await northStore.query('SELECT * FROM north_payment_attempts WHERE target_key=?',[target]);
 if(a.merchant_id!==merchantId||a.amount_cents!==total||a.config_scope!==scope||a.checkout_id!==c.checkoutId||a.profile_id!==c.profileId)throw fail(409,'Existing North payment must be reconciled before changing its amount or merchant');
 if(a.id!==attemptId){
 if(a.token_cipher&&['open','approved','declined'].includes(a.state)){
 const status=await callNorthApi(c,'/api/sessions/status',{token:unseal(a.token_cipher,process.env.JWT_SECRET)});
 if(status.status==='Approved')return response(a,true);
 if(['open','declined'].includes(a.state)&&a.expires_at>Date.now()&&['Open','Verified','Declined'].includes(status.status))return response(a);
 }
 throw fail(409,'An existing North payment needs confirmation or reconciliation; a second charge was not started','NORTH_RECONCILIATION_REQUIRED');}
 try {
 const session=await callNorthApi(c,'/api/sessions',{method:'POST',body:{checkoutId:c.checkoutId,profileId:c.profileId,amount:total/100,transactionType:'SALE',customerChoosesAmount:false,metadata:a.id,additionalFields:{order_nbr:a.id.replaceAll('-','').slice(0,25),invoice_nbr:a.id.replaceAll('-','').slice(0,25),verbose_response:'Y'}}});
 const s=session.session,expiry=Date.parse(s?.expiresAt);
 if(!session.token||s?.checkoutId!==c.checkoutId||s?.profileId!==c.profileId||cents(s?.amount)!==total||!s?.id||!Number.isFinite(expiry)||expiry<=Date.now()||expiry>Date.now()+31*60000)throw fail(503,'North session could not be verified');
 await northStore.query('UPDATE north_payment_attempts SET state=?,session_id=?,token_cipher=?,expires_at=? WHERE id=?',['open',s.id,seal(session.token,process.env.JWT_SECRET),expiry,a.id]);
 return response({...a,state:'open',session_id:s.id,token_cipher:seal(session.token,process.env.JWT_SECRET),expires_at:expiry});
 }catch(e){await northStore.query('UPDATE north_payment_attempts SET state=? WHERE id=?',['uncertain',a.id]);throw e;}
}
function response(a,resumeOnly=false){return {success:true,provider:'north',session_id:a.id,north_session:{id:a.id,token:unseal(a.token_cipher,process.env.JWT_SECRET),amount:a.amount_cents/100,expires_at:Number(a.expires_at),resume_only:resumeOnly}};}
export async function confirmNorthSession({kind,id,merchantId,amount,attemptId,platform=false}){
 if(platform||merchantId==='platform')throw fail(409,'Open the support invoice to choose a platform payment method.','DUC_SUBSCRIPTION_REQUIRED');
 const [[a]]=await northStore.query('SELECT * FROM north_payment_attempts WHERE id=? AND target_key=?',[attemptId,kind+':'+id]);
 if(!a||a.merchant_id!==merchantId||a.config_scope!==(platform?'platform':merchantId)||a.amount_cents!==cents(amount))throw fail(403,'North payment does not belong to this account and amount');
 if(!['open','declined','uncertain','approved'].includes(a.state))throw fail(409,'This North payment has an adjustment or unresolved operation and cannot be confirmed again','NORTH_ADJUSTMENT_PENDING');
 const c=await requireNorthConfig(a.config_scope,true);if(c.checkoutId!==a.checkout_id||c.profileId!==a.profile_id||!a.token_cipher)throw fail(409,'North payment requires reconciliation');
 const result=await callNorthApi(c,'/api/sessions/status',{token:unseal(a.token_cipher,process.env.JWT_SECRET)});
 let receipt;try{receipt=verifiedReceipt(result,a.amount_cents);}catch{throw fail(409,'North has not verified the full payment amount');}
 if(!receipt){if(result.status==='Declined'){const [changed]=await northStore.query("UPDATE north_payment_attempts SET state=? WHERE id=? AND state IN ('open','declined','uncertain','approved')",['declined',a.id]);if(changed?.affectedRows===0)throw fail(409,'This North payment was adjusted while its status was checked','NORTH_ADJUSTMENT_PENDING');return {success:true,status:'declined',provider:'north'};}return {success:true,status:'pending',provider:'north'};}
 // A reversal reserves this original row before dispatch. A stale status read
 // must not turn a reversed/adjusting payment back into an approved sale.
 const [updated]=await northStore.query("UPDATE north_payment_attempts SET state=?,receipt_reference=? WHERE id=? AND state IN ('open','declined','uncertain','approved')",['approved',receipt.reference,a.id]);
 if(updated?.affectedRows===0)throw fail(409,'This North payment was adjusted while its status was checked','NORTH_ADJUSTMENT_PENDING');
 return {success:true,status:'paid',provider:'north',reference:receipt.reference,session_id:a.id};
}
