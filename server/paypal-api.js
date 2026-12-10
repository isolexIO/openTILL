import {fail} from './workflow-store.js';

const HOSTS=Object.freeze({live:'https://api-m.paypal.com',sandbox:'https://api-m.sandbox.paypal.com'});
function host(config){
 if(!HOSTS[config?.environment]||typeof config.clientId!=='string'||!config.clientId||typeof config.clientSecret!=='string'||!config.clientSecret)throw fail(503,'PayPal connection is not configured');
 return HOSTS[config.environment];
}
const unavailable=()=>fail(503,'PayPal could not verify the payment response. Check this checkout status before trying another payment.','PAYPAL_RESPONSE_UNCERTAIN');
export async function paypalAccessToken(config,fetchImpl=fetch){
 const base=host(config);
 try{
  const response=await fetchImpl(base+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(config.clientId+':'+config.clientSecret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:'grant_type=client_credentials',signal:AbortSignal.timeout(10000),redirect:'error'});
  if(!response.ok)throw unavailable();
  const result=await response.json();
  if(typeof result.access_token!=='string'||!result.access_token||result.token_type?.toLowerCase()!=='bearer')throw unavailable();
  return result.access_token;
 }catch{throw unavailable();}
}
export async function callPayPalApi(config,path,{method='GET',body,requestId}={},fetchImpl=fetch){
 const base=host(config);
 if(!/^\/v2\/checkout\/orders(?:\/[A-Z0-9]{5,40}(?:\/capture)?)?$/.test(path)||!['GET','POST'].includes(method))throw fail(500,'Unsupported PayPal operation');
 if(method==='POST'&&(!/^[a-zA-Z0-9-]{1,38}$/.test(requestId||'')))throw fail(500,'PayPal request identity required');
 const token=await paypalAccessToken(config,fetchImpl);
 try{
  const response=await fetchImpl(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json',Prefer:'return=representation',...(requestId?{'PayPal-Request-Id':requestId}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!response.ok)throw unavailable();
  const result=await response.json();if(!result||typeof result!=='object'||Array.isArray(result))throw unavailable();return result;
 }catch{throw unavailable();}
}

export function paypalAmountCents(value){
 if(typeof value==='string'&&!/^\d{1,6}\.\d{2}$/.test(value))throw fail(409,'PayPal returned an invalid payment amount','PAYPAL_VERIFICATION_FAILED');
 const number=Number(value);if(!Number.isFinite(number)||number<=0||number>999999.99||Math.abs(number*100-Math.round(number*100))>1e-5)throw fail(409,'PayPal returned an invalid payment amount','PAYPAL_VERIFICATION_FAILED');
 return Math.round(number*100);
}

// Browser approval and an order-level COMPLETED flag alone are not receipts.
export function verifyPayPalOrder(order,attempt){
 const invalid=()=>fail(409,'PayPal payment details do not match this checkout. Merchant reconciliation is required.','PAYPAL_VERIFICATION_FAILED');
 if(!order||!/^([A-Z0-9]){5,40}$/.test(order.id||'')||attempt.paypal_order_id&&order.id!==attempt.paypal_order_id||order.intent!=='CAPTURE'||!Array.isArray(order.purchase_units)||order.purchase_units.length!==1)throw invalid();
 const unit=order.purchase_units[0];
 if(unit.reference_id!==attempt.id||unit.custom_id!==attempt.id||unit.payee?.merchant_id!==attempt.paypal_merchant_id||unit.amount?.currency_code!==attempt.currency||paypalAmountCents(unit.amount?.value)!==Number(attempt.amount_cents))throw invalid();
 const captures=unit.payments?.captures||[];
 if(!Array.isArray(captures)||captures.length>1||(unit.payments?.authorizations||[]).length||(unit.payments?.refunds||[]).length)throw invalid();
 if(captures.length){
  const capture=captures[0];
  if(!/^[A-Z0-9]{5,40}$/.test(capture.id||'')||capture.amount?.currency_code!==attempt.currency||paypalAmountCents(capture.amount?.value)!==Number(attempt.amount_cents)||capture.final_capture!==true||capture.custom_id!==undefined&&capture.custom_id!==attempt.id||capture.supplementary_data?.related_ids?.order_id&&capture.supplementary_data.related_ids.order_id!==order.id)throw invalid();
  if(capture.status==='COMPLETED'){
   if(order.status!=='COMPLETED')throw invalid();
   return {status:'paid',captureId:capture.id,providerStatus:order.status};
  }
  if(['PENDING','DECLINED','FAILED'].includes(capture.status))return {status:capture.status==='PENDING'?'pending':'declined',providerStatus:capture.status};
  throw invalid();
 }
 if(order.status==='COMPLETED')throw invalid();
 if(order.status==='VOIDED')return {status:'cancelled',providerStatus:order.status};
 if(!['CREATED','SAVED','APPROVED','PAYER_ACTION_REQUIRED'].includes(order.status))throw invalid();
 return {status:'open',providerStatus:order.status};
}
