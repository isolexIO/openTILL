import {chipTerms, isIncludedChip} from './chip-policy.js';

const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const featureKey = id => ({online_ordering:'online_orders',external_terminals:'non_integrated_terminal',ai_website_generator:'ai_website'})[id] || id;

// Core access is a platform license, not a wallet asset. Derive it from the
// administrator's current public catalog so both existing and new merchants get
// exactly one entitlement, without a payment, mint, install write or background job.
export function includedChipEntitlements(merchant, chips, revocations = [], now = Date.now()) {
 if(!identity(merchant?.id)||merchant.status!=='active'||merchant.is_demo===true)return [];
 const seen=new Set(),items=[];
 for(const chip of Array.isArray(chips)?chips:[]){
  if(!isIncludedChip(chip)||!identity(chip.id)||chip.merchant_id||seen.has(chip.id))continue;
  let terms;try{terms=chipTerms(chip,now);}catch{continue;}
  seen.add(chip.id);
  const revoked=revocations.some(value=>value?.merchant_id===merchant.id&&value.status==='revoked'&&(value.chip_id===chip.id||terms.features.includes(featureKey(value.chip_id))));
  items.push({id:`included:${merchant.id}:${chip.id}`,merchant_id:merchant.id,chip_id:chip.id,name:String(chip.name||chip.id),image:chip.image_url||null,
   source:'included_core',included:true,billing_type:'INCLUDED',status:revoked?'revoked':'active',activation_status:revoked?'revoked':'active',
   features:terms.features,ownership_verified:false,mint:null,wallet:null,signature:null,recurring:false,ends_at:chip.end_time||null,usd_amount:'0',
   created_at:chip.created_date||null});
 }
 return items;
}
