import {createHash} from 'node:crypto';
import {stripeMerchantCountry} from '../shared/stripe-merchant-policy.js';
import {get,put,audit,fail} from './workflow-store.js';
import {assertStripeBase,assertReaderIntent} from './stripe-base-quote.js';

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const validInt = (n,max) => Number.isSafeInteger(n) && n>=0 && n<=max;
const validCap = n => validInt(n,300) && n>0;
const floorRate = (cents,bps) => Math.floor(cents*bps/10000);
const expired = () => fail(409,'The reader quote changed or expired. Cancel this payment and present the card again.');
const preferenceKey = (mid, mode) => digest([mid,mode]);

// Server-only evidence. The floor is a documented minimum *merchant* cost
// per eligible transaction, never a historical average, platform fee or IC+
// estimate. Each review covers one physical Stripe location and named readers.
export function payReview(m,account,location,mode,source=process.env.OPENTILL_PAY_SURCHARGE_POLICIES,now=Date.now()){
  if(!source || !/^tml_[A-Za-z0-9]+$/.test(location||'') ||
     !/^acct_[A-Za-z0-9]+$/.test(account?.id||'') || !m?.id || stripeMerchantCountry(m)!=='US' || mode!=='live' || account?.country!=='US' || account.type!=='express' ||
     account.default_currency!=='usd' || account.payouts_enabled!==true ||
     String(m.currency||m.settings?.currency).toUpperCase()!=='USD')return null;
  try{
    const matches=JSON.parse(source).filter(r=>r.merchant_id===m.id && r.account_id===account.id &&
      r.location_id===location && r.mode===mode);
    if(matches.length!==1)return null;
    const r=matches[0];
    if(typeof r.review_id!=='string' || !r.review_id.trim() || r.country!=='US' || r.currency!=='usd' ||
       r.approved!==true || r.terminal_preview_verified!==true || r.disclosures_verified!==true ||
       r.refund_process_verified!==true || r.guaranteed_minimum!==true ||
       !(Date.parse(r.effective_at)<=now && Date.parse(r.expires_at)>now+30000) ||
       !validCap(r.legal_bps) || !validCap(r.acquirer_bps) || !validCap(r.network_bps) ||
       !validInt(r.minimum_cost_bps,10000) || !validInt(r.minimum_flat_cents,99999999) ||
       !Array.isArray(r.brands) || !r.brands.length || !Array.isArray(r.reader_ids) || !r.reader_ids.length ||
       !r.brands.every(b=>typeof b==='string'&&['visa','mastercard','amex','discover'].includes(b)) ||
       !r.reader_ids.every(id=>typeof id==='string'&&/^tmr_[a-zA-Z0-9]+$/.test(id)) ||
       !r.minimum_cost_bps && !r.minimum_flat_cents)return null;
    return {...r,fingerprint:digest(r)};
  }catch{return null;}
}

export async function surchargePreference(db,m,mode,review,lock=false){
  const v=await get(db,'StripeSurchargePreference',preferenceKey(m.id,mode),lock);
  const active=!!review && v?.review===review.fingerprint && v?.merchant_id===m.id &&
    v?.mode===mode && v.enabled===true && validCap(v.cap_bps);
  return {enabled:active,opted_in:v?.enabled===true,cap_bps:validCap(v?.cap_bps)?v.cap_bps:300,version:v?.version||0,
    reviewed:!!review,available:!!review};
}

export async function saveSurchargePreference(db,req,m,mode,review){
  const {enabled,cap_bps,version}=req.body;
  if(typeof enabled!=='boolean'||!validCap(cap_bps)||!validInt(version,2147483646)||
    Object.keys(req.body).some(k=>!['merchant_id','enabled','cap_bps','version'].includes(k)))
    throw fail(400,'Choose a maximum between 0.01% and 3.00%.');
  const prior=await surchargePreference(db,m,mode,review,true);
  if(version!==prior.version)throw fail(409,'Refresh your openTILL PAY settings before saving.');
  if(enabled&&!review)throw fail(409,'This location needs verified processing costs and reader approval.');
  await put(db,'StripeSurchargePreference',{id:preferenceKey(m.id,mode),merchant_id:m.id,mode,
    enabled,cap_bps,version:version+1,review:review?.fingerprint||null},version!==0);
  await audit(db,req,'stripe.surcharge.preference','Merchant',m.id,{enabled,cap_bps,version:version+1,review:review?.fingerprint||null});
  return {success:true};
}

// Apply every ceiling to the discounted merchandise only. No tax, tip,
// gross-up, platform commission, subscription, hardware or fee on the fee.
export function surchargeCents({basis,review,pref,reader,method,details}){
  if(!validInt(basis,99999999)||!basis||!review||pref?.enabled!==true||!validCap(pref.cap_bps)||
    !reader?.id||!review.reader_ids.includes(reader.id)||reader.location!==review.location_id||
    method?.type!=='card_present'||method.card_present?.funding!=='credit'||
    method.card_present.country!=='US'||typeof method.card_present.brand!=='string'||!review.brands.includes(method.card_present.brand)||
    details?.status!=='available'||(details.amount??0)!==0||details.enforce_validation!=='enabled'||
    !validInt(details.maximum_amount,99999999))return 0;
  const cost=floorRate(basis,review.minimum_cost_bps)+review.minimum_flat_cents;
  const limit=Math.min(300,review.acquirer_bps,review.legal_bps,review.network_bps,pref.cap_bps);
  return Math.min(cost,details.maximum_amount,floorRate(basis,limit));
}

export function readerQuote({order,attempt,reader,payment,review,pref,plan,now=Date.now()}){
  const base=assertStripeBase('order',order);
  assertReaderIntent(payment,attempt);
  const action=reader.action, method=payment.payment_method;
  const collected=action?.collect_payment_method;
  if(attempt.target_id!==order.id||order.merchant_id!==attempt.merchant_id||
    attempt.merchant_id!==plan.merchant_id||attempt.account_id!==plan.account_id||
    order.stripe_merchant_payment_id!==attempt.id||plan.id!==attempt.id||
    base!==Number(attempt.amount_cents)||order.payment_status!=='unpaid'||order.status!=='ready_for_payment'||
    plan.reader_id!==reader.id||reader.id!==attempt.reader_id||reader.location!==plan.location_id||
    reader.status!=='online'||!['in_progress','succeeded'].includes(action?.status)||action?.type!=='collect_payment_method'||
    collected?.payment_intent!==payment.id||payment.status!=='requires_confirmation'||
    !/^pm_[a-zA-Z0-9]+$/.test(method?.id||'')||collected.payment_method!==method.id||
    method.type!=='card_present'||payment.amount_details?.surcharge?.amount>0||
    !Number.isSafeInteger(method.created)||method.created*1000>now+2000||
    method.created*1000+25000<=now)throw expired();
  const eligible=review?.fingerprint===plan.review && plan.version===pref.version;
  const basis=Math.round(order.subtotal*100)-Math.round((order.discount_amount||0)*100);
  const fee=eligible?surchargeCents({basis,review,pref,reader,method,details:payment.amount_details?.surcharge}):0;
  if(base+fee>99999999)throw expired();
  const expires_at=method.created*1000+25000;
  const id=digest([attempt.id,payment.id,reader.id,method.id,plan.review,plan.version,base,fee,expires_at]);
  return {id,base_cents:base,fee_cents:fee,total_cents:base+fee,expires_at};
}

export function assertConfirmedSurcharge(payment,plan){
  const details=payment.amount_details?.surcharge;
  if(!plan?.accepted || plan.total_cents!==payment.amount || plan.base_cents+plan.fee_cents!==payment.amount ||
    plan.method!==digest(payment.payment_method?.id||payment.payment_method||null) ||
    (details?.amount??0)!==plan.fee_cents ||
    (plan.fee_cents>0 && (details?.enforce_validation!=='enabled'||details?.status!=='available'||
      !validInt(details.maximum_amount,99999999)||plan.fee_cents>details.maximum_amount)))throw expired();
}

export const cardFingerprint = method => digest(method.id);
