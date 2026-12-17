import {assertInternationalStripeMerchant} from './stripe-merchant-policy.js';
import {reviewedChipApp} from './chip-app-policy.js';
export const commerceChipId = 'opentill-feature-moonpay_commerce';
export const CHIP_FEATURES = new Set(['pos','customers','loyalty','online_menu','online_orders','reports','inventory','ai_assistant','ai_website','customer_display','kitchen_display','device_monitor','time_tracking','chain_link','referral','marketing','invoicing','driver','non_integrated_terminal','north_payments','solana_pay','paypal','moonpay_commerce','stripe_payments','doordash','uber_eats']);
const chipIdentity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
export function builderChipFeatureKey(chipId) { return chipIdentity(chipId) ? `builder_chip:${chipId}` : null; }
export function builderChipIdentity(chip) {
 if(chip?.activation_type!=='builder_extension'||chip.source!=='builder_submission'||!chipIdentity(chip.id)||!chipIdentity(chip.builder_id)||!chipIdentity(chip.submission_id)||!Array.isArray(chip.feature_flags)||chip.feature_flags.length||chip.require_chip_nft!==true||chip.billing_type==='INCLUDED')return null;
 return {chip_id:chip.id,builder_id:chip.builder_id,submission_id:chip.submission_id,feature_key:builderChipFeatureKey(chip.id)};
}
export function validChipPurchaseFeatures(purchase) {
 if(!Array.isArray(purchase?.features)||!purchase.features.length)return false;
 if(purchase.activation_type==='builder_extension')return purchase.source==='builder_submission'&&chipIdentity(purchase.chip_id)&&chipIdentity(purchase.builder_id)&&chipIdentity(purchase.submission_id)&&purchase.features.length===1&&purchase.features[0]===builderChipFeatureKey(purchase.chip_id);
 if(purchase.source==='builder_submission')return false;
 return purchase.activation_type!==undefined&&purchase.activation_type!==null&&purchase.activation_type!=='core' ? false : purchase.features.every(f=>CHIP_FEATURES.has(f));
}
export function matchesBuilderChipPurchase(purchase, chip) {
 const identity=builderChipIdentity(chip);
 return Boolean(identity&&purchase.activation_type==='builder_extension'&&validChipPurchaseFeatures(purchase)&&purchase.chip_id===identity.chip_id&&purchase.builder_id===identity.builder_id&&purchase.submission_id===identity.submission_id);
}
export function isBuilderChipReviewed(chip, builder, submission) {
 const identity=builderChipIdentity(chip);
 return Boolean(identity&&chip.is_active===true&&String(chip.status).toUpperCase()==='PUBLISHED'&&
  builder?.id===identity.builder_id&&['active','approved','verified','pending'].includes(String(builder.status).toLowerCase())&&builder.is_active!==false&&builder.is_deleted!==true&&builder.is_demo!==true&&!builder.demo_session_id&&
  submission?.id===identity.submission_id&&submission.builder_id===identity.builder_id&&submission.catalog_chip_id===identity.chip_id&&String(submission.status).toLowerCase()==='published');
}
export function assertChipMerchantEligibility(chip,merchant){if(chip?.feature_flags?.includes('stripe_payments'))assertInternationalStripeMerchant(merchant);}
export const CHIP_BILLING_TYPES = ['FREE','INCLUDED','ONE_TIME','RECURRING'];
export const isIncludedChip = chip => chip?.billing_type === 'INCLUDED';
export function assertIncludedChipAdmin(req,chip) {
 if(!isIncludedChip(chip))return;
 const user=req?.user;
 if(!user||!['root_admin','super_admin'].includes(user.role)||req.merchantPreview||req.merchantContext||req.demoSession||user.is_impersonating||user.demo_session)throw Object.assign(Error('Only Super Admin can assign Included core Chips'),{status:403});
}
// Historical payment licenses stay readable. The gateway now uses direct account setup.
export const retiredPayOffer = chip => chip?.activation_type!=='builder_extension' &&
  (chip?.id==='stripe_payments' || chip?.id==='opentill-feature-chain_link' ||
   (Array.isArray(chip?.feature_flags) && chip.feature_flags.length===1 && chip.feature_flags[0]==='stripe_payments'));
// DoorDash Marketplace partner access and store onboarding are pending.
// Apply the same restriction to catalog records and prepared NFT transactions.
export function isDoorDashPreview(chip) {
 return [chip?.id,chip?.chip_id].includes('opentill-feature-doordash') ||
  [chip?.feature_flags,chip?.features].some(flags=>Array.isArray(flags)&&flags.includes('doordash'));
}
export const doorDashPreviewNote='DoorDash Marketplace access and testing are pending. Subscriptions, minting and store connections are closed.';
export function assertChipPurchaseAllowed(chip) {
 if(isDoorDashPreview(chip))throw Object.assign(Error(doorDashPreviewNote),{status:409});
 if(retiredPayOffer(chip))throw Object.assign(Error('Open openTILL PAY in the System Menu. No Chip purchase or renewal is required.'),{status:409});
 if(isIncludedChip(chip))throw Object.assign(Error('This Chip is included with the core system. No purchase or renewal is required.'),{status:409});
}
export function ownMerchantRead(req,record){let p=req.user?.profile||{};try{if(typeof p==='string')p=JSON.parse(p);}catch{return false;}const id=req.merchantContext?.merchant_id||req.user?.merchant_id||p.merchant_id||p.merchantId;return ['merchant_owner','merchant_admin','merchant_manager','staff','employee'].includes(req.user?.role)&&Boolean(id)&&String(record?.id)===String(id);}
export function merchantOwner(req) {
 const u=req.user;let p=u?.profile||{};if(typeof p==='string')p=JSON.parse(p);
 if(!u||u.role!=='merchant_owner'||req.merchantPreview||u.is_impersonating||u.demo_session)throw Object.assign(Error('Sign in as the live merchant owner'),{status:403});
 const id=u.merchant_id||p.merchant_id;
 if(typeof id!=='string'||!id)throw Object.assign(Error('Merchant account required'),{status:403});return id;
}
export function chipUnits(value,decimals) {
 const s=String(value??'');if(!/^(0|[1-9]\d{0,12})(\.\d{1,9})?$/.test(s)||!Number.isInteger(decimals)||decimals<0||decimals>9)throw Error('Invalid Chip price');
 const [w,f='']=s.split('.');if(f.length>decimals&&/[1-9]/.test(f.slice(decimals)))throw Error('Chip price exceeds token precision');
 const n=BigInt(w)*10n**BigInt(decimals)+BigInt(f.slice(0,decimals).padEnd(decimals,'0')||'0');if(n>2n**64n-1n)throw Error('Chip price exceeds token limits');return n;
}
export function chipTerms(chip,now=Date.now()) {
 if(!chip||chip.is_active!==true||String(chip.status).toUpperCase()!=='PUBLISHED')throw Error('Chip is not available');
 if(isDoorDashPreview(chip)&&isIncludedChip(chip))throw Error(doorDashPreviewNote);
 if(chip.start_time&&(!Number.isFinite(Date.parse(chip.start_time))||Date.parse(chip.start_time)>now))throw Error('Chip is not available yet');
 if(chip.end_time&&(!Number.isFinite(Date.parse(chip.end_time))||Date.parse(chip.end_time)<=now))throw Error('Chip offer ended');
 if(chip.source==='builder_submission'&&chip.activation_type!=='builder_extension')throw Error('Builder Chip activation configuration needs administrator review');
 const extension=chip.activation_type==='builder_extension'?builderChipIdentity(chip):null;
 if(chip.activation_type==='builder_extension'&&!extension)throw Error('Builder Chip identity and activation configuration need administrator review');
 if(extension&&!reviewedChipApp(chip))throw Error('Builder Chip hosted app needs administrator review before minting');
 const flags=extension?[extension.feature_key]:chip.feature_flags;if(!extension&&(!Array.isArray(flags)||!flags.length||flags.some(f=>!CHIP_FEATURES.has(f))))throw Error('Chip feature configuration needs administrator review');
 const recurring=chip.billing_type==='RECURRING';if(!CHIP_BILLING_TYPES.includes(chip.billing_type))throw Error('Unsupported Chip billing type');
 if(recurring&&!['MONTHLY','YEARLY','MONTH','YEAR'].includes(String(chip.interval).toUpperCase()))throw Error('Choose a monthly or yearly Chip interval');
 const usd_amount=['FREE','INCLUDED'].includes(chip.billing_type)?'0':String((recurring?chip.recurring_price_usd:chip.price_usd)??'');
 if(!/^(0|[1-9]\d{0,8})(\.\d{1,8})?$/.test(usd_amount))throw Error('Set this Chip price in USD before enabling purchase');
 if ((chip.id===commerceChipId || flags.includes('moonpay_commerce')) &&
     (chip.id!==commerceChipId || flags.length!==1 || flags[0]!=='moonpay_commerce' || !recurring ||
      !['MONTH','MONTHLY'].includes(String(chip.interval).toUpperCase()) || !(Number(usd_amount)>0)))
   throw Error('MoonPay Commerce requires its own paid monthly Chip');
 return {features:[...new Set(flags)],usd_amount,pricing_currency:'USD',recurring,interval:recurring?String(chip.interval).toUpperCase():null,billing_type:chip.billing_type,included:isIncludedChip(chip),...(extension?{activation_type:'builder_extension',source:'builder_submission',builder_id:extension.builder_id,submission_id:extension.submission_id}:{})};
}
export function chipPeriodEnd(start,interval){const d=new Date(start),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+(['YEAR','YEARLY'].includes(interval)?12:1));const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return d.toISOString();}
export function activePurchase(p,now=Date.now()){return p.status==='active'&&(!p.recurring||!!p.ends_at)&&(!p.ends_at||(Number.isFinite(Date.parse(p.ends_at))&&Date.parse(p.ends_at)>now));}
