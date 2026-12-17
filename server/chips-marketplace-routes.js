import {getMoonPayCommerceReadiness} from './moonpay-commerce-config.js';
import {commerceChipOpen,publicChip,isPublishedChip,catalogMarket} from './public-catalog.js';
import {publicCatalogBuilders} from './public-builder-profile.js';
import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {checkChipFeature} from './chip-feature-gate.js';
import {getPayPalReadiness} from './paypal-config.js';

const router=Router();
const adminRoles=new Set(['super_admin','root_admin','admin']);
const merchantRoles=new Set(['merchant_owner','merchant_admin','merchant_manager']);
const validId=/^[A-Za-z0-9_-]{1,100}$/;
const parse=v=>{try{return typeof v==='string'?JSON.parse(v):v||{}}catch{return {}}};
const chips=Object.freeze([
 {id:'online_ordering',name:'Online Ordering',category:'operations'},
 {id:'kitchen_display',name:'Kitchen Display',category:'operations'},
 {id:'customer_display',name:'Customer Display',category:'operations'},
 {id:'north_payments',name:'Card Payments',category:'payments'},
 {id:'moonpay_commerce',name:'MoonPay Commerce',category:'payments'},
 {id:'paypal',name:'PayPal',category:'payments'},
 {id:'solana_pay',name:'Solana Pay',category:'payments'},
 {id:'doordash',name:'DoorDash',category:'integrations'},
 {id:'uber_eats',name:'Uber Eats',category:'integrations'},
 {id:'external_terminals',name:'Third-party Card Terminals',category:'hardware'},
 {id:'ai_website_generator',name:'AI Website Generator',category:'builder'}
]);
function access(req,id){
 if(adminRoles.has(req.user?.role))return true;
 const profile=parse(req.user?.profile);
 return merchantRoles.has(req.user?.role)&&String(req.user?.merchant_id||profile.merchant_id||profile.merchantId||'')===id;
}
router.get('/api/chips/catalog',requireAuth,async(_req,res,next)=>{try{const market=await catalogMarket();const[rows]=await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip'");const catalog=rows.map(r=>({...parse(r.record_json),id:r.id})).filter(isPublishedChip);const builders=await publicCatalogBuilders(pool,catalog);const commerceAvailable=await commerceChipOpen(catalog);res.set('Cache-Control','no-store').json({success:true,items:catalog.map(r=>publicChip(r,market,builders.get(r.builder_id),{commerceAvailable,builderEligible:builders.has(r.builder_id)})),currency:'DUC',pricing_currency:'USD',market,purchase_enabled:true});}catch(e){next(e);}});
router.get('/api/merchant/chips/entitlements',requireAuth,async(req,res,next)=>{
 const merchantId=String(req.query.merchant_id||'');
 if(!validId.test(merchantId))return res.status(400).json({error:'Valid merchant_id required'});
 if(!access(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
 try{
  const [merchants]=await pool.query('SELECT id FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['Merchant',merchantId]);
  if(!merchants.length)return res.status(404).json({error:'Merchant not found'});
  const [rows]=await pool.query('SELECT id,record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json, ?))=? LIMIT 200',['ChipEntitlement','$.merchant_id',merchantId]);
  const allowed=new Set(chips.map(c=>c.id));
  const items=rows.map(row=>{
   const r=parse(row.record_json);
   if(!allowed.has(r.chip_id))return null;
   return {id:row.id,chip_id:r.chip_id,status:['active','inactive','revoked','pending'].includes(r.status)?r.status:'unknown',expires_at:r.expires_at||null,source:r.source||'unverified'};
  }).filter(Boolean);
  res.set('Cache-Control','no-store').json({success:true,merchant_id:merchantId,items,read_only:true,activation_available:false});
 }catch(error){next(error)}
});

// Administrative provisioning is disabled unless explicitly enabled.
// This is an internal entitlement record, NOT a paid license, NFT or DUC transaction.
router.post('/api/admin/chips/provision',requireAuth,async(req,res,next)=>{
 if(!adminRoles.has(req.user?.role))return res.status(403).json({error:'Platform administrator required'});
 if(process.env.CHIPS_ADMIN_PROVISIONING_ENABLED!=='true')
  return res.status(503).json({error:'Administrative provisioning disabled'});
 const body=req.body||{};
 const merchantId=String(body.merchant_id||'');
 const chipId=String(body.chip_id||'');
 const action=String(body.action||'');
 const allowed=new Set(chips.map(c=>c.id));
 if(!validId.test(merchantId)||!allowed.has(chipId)||!['grant','revoke'].includes(action))
  return res.status(400).json({error:'Invalid merchant_id, chip_id or action'});
 const recordId=`${merchantId}__${chipId}`;
 if(recordId.length>255)return res.status(400).json({error:'Entitlement identifier too long'});
 const conn=await pool.getConnection();
 try{
  await conn.beginTransaction();
  const [merchants]=await conn.query('SELECT id FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['Merchant',merchantId]);
  if(!merchants.length){await conn.rollback();return res.status(404).json({error:'Merchant not found'});}
  const [existing]=await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE',['ChipEntitlement',recordId]);
  const previous=existing.length?parse(existing[0].record_json):null;
  const now=new Date().toISOString();
  const updated={id:recordId,merchant_id:merchantId,chip_id:chipId,status:action==='grant'?'active':'revoked',
    source:'admin_manual',payment_verified:false,onchain_verified:false,updated_date:now,
    created_date:previous?.created_date||now};
  if(existing.length){
   await conn.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?',
     [JSON.stringify(updated),'ChipEntitlement',recordId]);
  }else{
   await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',
     ['ChipEntitlement',recordId,JSON.stringify(updated)]);
  }
  await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
    [req.user.id,'chip_entitlement_'+action,'ChipEntitlement',recordId,req.ip,
     JSON.stringify({merchant_id:merchantId,chip_id:chipId,previous_status:previous?.status||null,new_status:updated.status,source:'admin_manual'})]);
  await conn.commit();
  res.set('Cache-Control','no-store').json({success:true,entitlement:updated,financial_transaction:false,feature_activation:false});
 }catch(error){try{await conn.rollback()}catch{}next(error)}
 finally{conn.release()}
});

// Feature permission projection: advisory only, not enforcement in POS routes.
// An entitlement is necessary but not sufficient for an integration to operate.
router.get('/api/merchant/chips/permissions',requireAuth,async(req,res,next)=>{
 const merchantId=String(req.query.merchant_id||'');
 if(!validId.test(merchantId))return res.status(400).json({error:'Valid merchant_id required'});
 if(!access(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
 try{
  const [merchants]=await pool.query('SELECT id FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['Merchant',merchantId]);
  if(!merchants.length)return res.status(404).json({error:'Merchant not found'});
  const [rows]=await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json, ?))=? LIMIT 200',['ChipEntitlement','$.merchant_id',merchantId]);
  const now=Date.now();
  const latest=new Map();
  for(const row of rows){
   const e=parse(row.record_json);
   if(!chips.some(c=>c.id===e.chip_id))continue;
   // Fail closed on duplicates or malformed expiry: never enable on ambiguous data.
   if(latest.has(e.chip_id)){latest.set(e.chip_id,{ambiguous:true});continue;}
   latest.set(e.chip_id,e);
  }
  const permissions=chips.map(chip=>{
   const e=latest.get(chip.id);
   const expiry=e?.expires_at;
   const expiryValid=!expiry||(Number.isFinite(Date.parse(expiry))&&Date.parse(expiry)>now);
   const entitlementActive=Boolean(e&&!e.ambiguous&&e.status==='active'&&expiryValid);
   return {chip_id:chip.id,name:chip.name,entitlement_active:entitlementActive,
    feature_enabled:false,reason:!entitlementActive?'no_active_entitlement':'integration_not_activated'};
  });
  const commerce=await getMoonPayCommerceReadiness(merchantId);
  Object.assign(permissions.find(p=>p.chip_id==='moonpay_commerce'),{entitlement_active:commerce.chip_active,feature_enabled:commerce.ready,reason:commerce.reason||'authorized'});
  const paypal=await getPayPalReadiness(merchantId),paypalPermission=permissions.find(p=>p.chip_id==='paypal');
  Object.assign(paypalPermission,{entitlement_active:paypal.chip_active,feature_enabled:paypal.ready,reason:paypal.reason||'authorized'});
  res.set('Cache-Control','no-store').json({success:true,merchant_id:merchantId,
   permissions,advisory_only:true,feature_enforcement_enabled:false});
 }catch(error){next(error)}
});

// Protected diagnostics only: does not execute or activate an integration.
// Read-only configuration preview. No secrets, mutations or integration activation.
router.get('/api/merchant/chips/configuration-preview',requireAuth,async(req,res,next)=>{
 const merchantId=String(req.query.merchant_id||'');
 const chipId=String(req.query.chip_id||'');
 if(!validId.test(merchantId)||!chips.some(chip=>chip.id===chipId))
  return res.status(400).json({error:'Valid merchant_id and chip_id required'});
 if(!access(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
 try{
  const [merchants]=await pool.query('SELECT id FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['Merchant',merchantId]);
  if(!merchants.length)return res.status(404).json({error:'Merchant not found'});
  const result=await checkChipFeature(merchantId,chipId);
  res.set('Cache-Control','no-store').json({
   success:true,merchant_id:merchantId,chip_id:chipId,
   entitlement_and_readiness:{allowed:result.allowed===true,reason:result.reason},
   activation_available:false,configuration_write_enabled:false,
   next_step:'Integration-specific configuration and verified activation workflow required',
   read_only:true
  });
 }catch(error){next(error);}
});
// Merchant-owned, non-secret display preferences only. Does not activate Chips.
const displayConfigChips=new Set(['kitchen_display','customer_display']);
const displayConfigFields=new Set(['display_name','show_order_notes','sound_alerts']);
function validDisplayConfig(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const keys=Object.keys(input);
 return keys.length>0&&keys.every(k=>displayConfigFields.has(k))&&
  (input.display_name===undefined||(typeof input.display_name==='string'&&input.display_name.length<=60&&/^[\p{L}\p{N} ._-]*$/u.test(input.display_name)))&&
  (input.show_order_notes===undefined||typeof input.show_order_notes==='boolean')&&
  (input.sound_alerts===undefined||typeof input.sound_alerts==='boolean');
}
router.get('/api/merchant/chips/display-config',requireAuth,async(req,res,next)=>{
 const merchantId=String(req.query.merchant_id||'');
 const chipId=String(req.query.chip_id||'');
 if(!validId.test(merchantId)||!displayConfigChips.has(chipId))return res.status(400).json({error:'Invalid merchant or display Chip'});
 if(!access(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
 try{
  const [merchants]=await pool.query('SELECT id FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['Merchant',merchantId]);
  if(!merchants.length)return res.status(404).json({error:'Merchant not found'});
  const id=`${merchantId}__${chipId}`;
  const [rows]=await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['ChipDisplayConfig',id]);
  const record=rows.length?parse(rows[0].record_json):{};
  res.set('Cache-Control','no-store').json({success:true,merchant_id:merchantId,chip_id:chipId,
   preferences:{display_name:record.display_name||'',show_order_notes:record.show_order_notes===true,sound_alerts:record.sound_alerts===true},
   activation_available:false});
 }catch(error){next(error)}
});
router.put('/api/merchant/chips/display-config',requireAuth,async(req,res,next)=>{
 if(process.env.CHIPS_DISPLAY_CONFIG_WRITES_ENABLED!=='true')return res.status(503).json({error:'Display configuration writes disabled'});
 const merchantId=String(req.body?.merchant_id||'');
 const chipId=String(req.body?.chip_id||'');
 const preferences=req.body?.preferences;
 if(!validId.test(merchantId)||!displayConfigChips.has(chipId)||!validDisplayConfig(preferences))
  return res.status(400).json({error:'Invalid merchant, display Chip or preferences'});
 if(!access(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
 const id=`${merchantId}__${chipId}`;
 if(id.length>255)return res.status(400).json({error:'Configuration identifier too long'});
 let conn;
 try{
  conn=await pool.getConnection();await conn.beginTransaction();
  const [merchants]=await conn.query('SELECT id FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',['Merchant',merchantId]);
  if(!merchants.length){await conn.rollback();return res.status(404).json({error:'Merchant not found'});}
  const [existing]=await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE',['ChipDisplayConfig',id]);
  const old=existing.length?parse(existing[0].record_json):{};
  const now=new Date().toISOString();
  const record={merchant_id:merchantId,chip_id:chipId,
   display_name:preferences.display_name===undefined?(old.display_name||''):preferences.display_name,
   show_order_notes:preferences.show_order_notes===undefined?old.show_order_notes===true:preferences.show_order_notes,
   sound_alerts:preferences.sound_alerts===undefined?old.sound_alerts===true:preferences.sound_alerts,
   updated_date:now,created_date:old.created_date||now};
  if(existing.length)await conn.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?',[JSON.stringify(record),'ChipDisplayConfig',id]);
  else await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',['ChipDisplayConfig',id,JSON.stringify(record)]);
  await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
   [req.user.id,'chip_display_config_updated','ChipDisplayConfig',id,req.ip,JSON.stringify({merchant_id:merchantId,chip_id:chipId,changed_fields:Object.keys(preferences)})]);
  await conn.commit();res.set('Cache-Control','no-store').json({success:true,preferences:record,feature_activation:false});
 }catch(error){if(conn)try{await conn.rollback()}catch{}next(error)}finally{conn?.release()}
});
router.get('/api/merchant/chips/feature-check',requireAuth,async(req,res,next)=>{
 const merchantId=String(req.query.merchant_id||'');
 const chipId=String(req.query.chip_id||'');
 if(!validId.test(merchantId)||!chips.some(c=>c.id===chipId))return res.status(400).json({error:'Valid merchant_id and chip_id required'});
 if(!access(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
 try{
  const result=await checkChipFeature(merchantId,chipId);
  res.set('Cache-Control','no-store').json({success:true,merchant_id:merchantId,chip_id:chipId,...result,diagnostic_only:true});
 }catch(err){next(err)}
});
export default router;
