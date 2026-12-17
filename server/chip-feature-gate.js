import pool from './db.js';
import {getMoonPayCommerceReadiness} from './moonpay-commerce-config.js';
import {getPayPalReadiness} from './paypal-config.js';
import {merchantChipAccess,chipFeatureKey} from './chip-access.js';

const validId=/^[A-Za-z0-9_-]{1,100}$/;
const supported=new Set(['online_ordering','kitchen_display','customer_display','paypal','moonpay_commerce','solana_pay','doordash','uber_eats','external_terminals','ai_website_generator']);
const parse=v=>{try{return typeof v==='string'?JSON.parse(v):v||{}}catch{return {}}};

// This helper is opt-in for routes explicitly protected with requireChipFeature.
// An entitlement alone is never proof of integration readiness or on-chain payment.
export async function checkChipFeature(merchantId,chipId){
 if(!validId.test(String(merchantId||''))||!supported.has(chipId))return {allowed:false,reason:'invalid_scope'};
 if(chipId==='doordash')return {allowed:false,reason:'integration_not_ready'};
 if(chipId==='moonpay_commerce'){const status=await getMoonPayCommerceReadiness(merchantId);return {allowed:status.ready,reason:status.reason||'authorized'};}
 if(chipId==='paypal'){const status=await getPayPalReadiness(merchantId);return {allowed:status.ready,reason:status.reason||'authorized'};}
 // Built-in POS features can activate from the verified NFT purchase. Provider
 // integrations keep their separate readiness and credential requirements.
 if(['online_ordering','kitchen_display','customer_display','external_terminals','ai_website_generator'].includes(chipId)){
  const licensed=await merchantChipAccess(merchantId);
  if(licensed.features.includes(chipFeatureKey(chipId)))return {allowed:true,reason:licensed.demo?'demo':'verified_merchant_feature'};
 }
 if(process.env.CHIPS_FEATURE_ENFORCEMENT_ENABLED!=='true')return {allowed:false,reason:'feature_gate_disabled'};
 if(process.env[`CHIP_INTEGRATION_${chipId.toUpperCase()}_READY`]!=='true')return {allowed:false,reason:'integration_not_ready'};
 const [rows]=await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json, ?))=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json, ?))=? LIMIT 2',
 ['ChipEntitlement','$.merchant_id',merchantId,'$.chip_id',chipId]);
 if(rows.length!==1)return {allowed:false,reason:rows.length?'ambiguous_entitlement':'missing_entitlement'};
 const record=parse(rows[0].record_json);
 const expiry=record.expires_at;
 if(record.status!=='active')return {allowed:false,reason:'inactive_entitlement'};
 if(expiry!==undefined&&expiry!==null&&(!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=Date.now()))return {allowed:false,reason:'expired_entitlement'};
 return {allowed:true,reason:'authorized'};
}

export function requireChipFeature(chipId,getMerchantId=req=>req.params.merchantId){
 if(!supported.has(chipId))throw new Error('Unknown Chip integration');
 return async(req,res,next)=>{
  try{
   const merchantId=String(getMerchantId(req)||'');
   const user=req.user||{};
   const profile=parse(user.profile);
   const admin=['super_admin','root_admin','admin'].includes(user.role);
   const merchantRole=['merchant_owner','merchant_admin','merchant_manager'].includes(user.role);
   const ownId=String(user.merchant_id||profile.merchant_id||profile.merchantId||'');
   if(!admin&&!(merchantRole&&merchantId&&ownId===merchantId))return res.status(403).json({error:'Merchant permission required'});
   const result=await checkChipFeature(merchantId,chipId);
   if(!result.allowed)return res.status(403).json({error:'Chip feature unavailable',reason:result.reason});
   next();
  }catch(err){next(err)}
 };
}
