import {safeWalletAdUrl} from './wallet-ad-policy.js';

export const MANUAL_AD_PLACEMENT_IDS=Object.freeze(['wallet','system_menu','customer_display','home','duc_dispenser']);
export const MANUAL_AD_MAX_HTML_BYTES=64*1024;
const invalid=message=>{throw Object.assign(Error(message),{status:400});};
const own=(value,key)=>value&&typeof value==='object'&&Object.hasOwn(value,key);

/** New arrays are authoritative; old "both" means menu + customer display only. */
export function manualAdPlacements(record){
 if(!record||typeof record!=='object'||Array.isArray(record))return [];
 let items;
 if(own(record,'placements')){
  if(!Array.isArray(record.placements)||record.placements.length>MANUAL_AD_PLACEMENT_IDS.length)return [];
  items=record.placements;
 }else{
  const locations=record.target_location==='both'?['system_menu','customer_display']:MANUAL_AD_PLACEMENT_IDS.includes(record.target_location)?[record.target_location]:[];
  items=locations.map(placement=>({placement,type:record.type,content_url:record.content_url,...(own(record,'media_id')?{media_id:record.media_id}:{})}));
 }
 const fields=['placement','type','content_url','media_id'];
 return items.map(item=>Object.fromEntries(fields.filter(key=>own(item,key)).map(key=>[key,item[key]])))
  .sort((a,b)=>MANUAL_AD_PLACEMENT_IDS.indexOf(a.placement)-MANUAL_AD_PLACEMENT_IDS.indexOf(b.placement));
}

/** Validate every creative atomically; never publish just the valid subset. */
export function validateManualAdPlacements(record){
 const items=manualAdPlacements(record);
 if(!items.length||items.length>MANUAL_AD_PLACEMENT_IDS.length)invalid('Choose one or more advertising placements');
 if(new Set(items.map(item=>item.placement)).size!==items.length)invalid('Each advertising placement can be selected only once');
 return items.map(item=>{
  if(!MANUAL_AD_PLACEMENT_IDS.includes(item.placement))invalid('Choose a supported advertising placement');
  if(!['image','video','html'].includes(item.type))invalid('Choose image, video or HTML for every placement');
  if(item.type==='html'){
   if(typeof item.content_url!=='string'||!item.content_url.trim()||item.content_url.length>MANUAL_AD_MAX_HTML_BYTES||new TextEncoder().encode(item.content_url).byteLength>MANUAL_AD_MAX_HTML_BYTES)invalid('Enter HTML of up to 64 KB for every HTML placement');
  }else if(!safeWalletAdUrl(item.content_url))invalid('Use an uploaded file or HTTPS media URL for every placement');
  if(item.media_id!==undefined&&item.media_id!==null&&item.media_id!==''&&(typeof item.media_id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(item.media_id)))invalid('Use a valid uploaded media identifier');
  return {placement:item.placement,type:item.type,content_url:item.content_url,...(item.media_id?{media_id:item.media_id}:{})};
 });
}
