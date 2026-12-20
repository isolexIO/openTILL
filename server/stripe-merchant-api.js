import crypto from 'node:crypto';
import {fail} from './workflow-store.js';
export function stripeMerchantEnvironment(env=process.env) {
  const key=env.STRIPE_SECRET_KEY||'';
  if(/^sk_test_/.test(key))return 'test';
  if(/^sk_live_/.test(key))return 'live';
  throw fail(503,'Stripe merchant API credentials are not configured');
}
export async function merchantStripeRequest(endpoint,{method='GET',params={},account,key,env=process.env,siteCheckoutVersion=false,surchargePreview=false}={}) {
  stripeMerchantEnvironment(env);
  if(!/^[a-z0-9_/?=&.%+-]+$/i.test(endpoint)||endpoint.includes('..'))throw fail(500,'Invalid Stripe API operation');
  const headers={Authorization:'Bearer '+env.STRIPE_SECRET_KEY,'Stripe-Version':siteCheckoutVersion?'2024-11-20.acacia':surchargePreview===true?'2026-03-25.preview':'2024-06-20'};
  if(account){if(!/^acct_[A-Za-z0-9]+$/.test(account))throw fail(409,'Invalid connected account');headers['Stripe-Account']=account;}
  if(key)headers['Idempotency-Key']=key;
  if(method!=='GET')headers['Content-Type']='application/x-www-form-urlencoded';
  let response;
  try {response=await fetch('https://api.stripe.com/v1/'+endpoint,{method,headers,...(method!=='GET'?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(15000)});}
  catch {throw fail(502,'Stripe did not respond. Check payment status before trying again');}
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw fail(502,'Stripe could not complete this operation. Check the merchant account and platform configuration');
  return data;
}
export function verifyMerchantStripeSignature(body,header,secret,now=Date.now()) {
  if(!Buffer.isBuffer(body)||typeof secret!=='string'||!secret)return false;
  const fields=String(header||'').split(',').map(part=>part.trim().split('='));
  const time=fields.find(([key])=>key==='t')?.[1];
  if(!/^\d{10}$/.test(time||'')||Math.abs(now/1000-Number(time))>300)return false;
  const digest=crypto.createHmac('sha256',secret).update(time+'.').update(body).digest();
  return fields.filter(([key])=>key==='v1').some(([,value])=>/^[a-f0-9]{64}$/i.test(value||'')&&crypto.timingSafeEqual(Buffer.from(value,'hex'),digest));
}
