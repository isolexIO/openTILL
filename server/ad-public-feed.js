import {fail} from './workflow-store.js';
import {projectAdvertisement} from './wallet-advertisements.js';
import {listApprovedCampaignAds} from './ad-commerce.js';
import {manualAdPlacements,MANUAL_AD_PLACEMENT_IDS} from '../shared/manual-ad-placements.js';

const placements = new Set(MANUAL_AD_PLACEMENT_IDS);
const object = value => {try{const data=typeof value==='string'?JSON.parse(value):value;return data&&typeof data==='object'&&!Array.isArray(data)?data:{};}catch{return {};}};
export function publicAdSelection(records,user,placement,now=Date.now()) {
  if(!placements.has(placement))throw fail(400,'Choose a supported advertising placement');
  if(!Number.isFinite(now))throw fail(503,'Ad availability could not be checked');
  const profile=user&&(!user.status||user.status==='active')?object(user.profile):{};
  const context={merchantId:profile.merchant_id||profile.merchantId,dealerId:profile.dealer_id||profile.ambassador_id};
  return records.map(object).filter(record=>manualAdPlacements(record).some(item=>item.placement===placement)).slice(0,600).map(record=>projectAdvertisement(record,context,now,placement)).filter(Boolean)
    .sort((a,b)=>b.priority-a.priority||a.display_order-b.display_order||a.id.localeCompare(b.id)).slice(0,20);
}
export async function getPublicAdvertisements(req,{db,now=Date.now(),paidFeed=listApprovedCampaignAds}={}) {
  const placement=String(req.query?.placement||'');
  publicAdSelection([],req.user,placement,now);
  const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Advertisement' AND JSON_EXTRACT(record_json,'$.is_active')=true AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.approval_status'))='approved' AND ((JSON_CONTAINS_PATH(record_json,'one','$.placements')=1 AND JSON_CONTAINS(record_json,JSON_OBJECT('placement',?),'$.placements')) OR (JSON_CONTAINS_PATH(record_json,'one','$.placements')=0 AND (JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.target_location'))=? OR (JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.target_location'))='both' AND ? IN ('system_menu','customer_display'))))) ORDER BY updated_at DESC LIMIT 500",[placement,placement,placement]);
  const manual=rows.map(row=>({...object(row.record_json),id:row.id}));
  const campaigns=await paidFeed(db,placement,now);
  return {success:true,ads:publicAdSelection([...campaigns,...manual],req.user,placement,now)};
}
