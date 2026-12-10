import {safeWalletAdUrl} from './wallet-ad-policy.js';
export const AD_PLACEMENTS=Object.freeze([
 {id:'wallet',label:'SMPF Wallet',description:'Featured offers in the SMPF wallet.'},
 {id:'system_menu',label:'Merchant System Menu',description:'The advertising tile in the merchant System Menu.'},
 {id:'customer_display',label:'Customer Display',description:'The customer-facing display while it is idle.'},
 {id:'home',label:'Home page',description:'The sponsored offers section on the public home page.'},
 {id:'duc_dispenser',label:'DUC Dispenser',description:'Below the DUC mascot medallion on the public Dispenser page.'},
]);
const fail=message=>{throw Object.assign(Error(message),{status:400});};
export function adRates(value){
 const entries=Array.isArray(value)?value:[];
 return AD_PLACEMENTS.map(placement=>{const saved=entries.find(item=>item?.id===placement.id);return {...placement,enabled:saved?.enabled===true,usd_price:typeof saved?.usd_price==='string'?saved.usd_price:'',duration_days:Number.isInteger(saved?.duration_days)?saved.duration_days:30};});
}
export function validateAdRates(value){
 if(!Array.isArray(value)||value.length!==AD_PLACEMENTS.length||new Set(value.map(x=>x?.id)).size!==value.length)fail('Configure each advertising placement once');
 return AD_PLACEMENTS.map(p=>{const item=value.find(v=>v?.id===p.id);if(!item||typeof item.enabled!=='boolean'||!Number.isInteger(item.duration_days)||item.duration_days<1||item.duration_days>365)fail('Each placement needs a duration from 1 to 365 days');
 const price=String(item.usd_price??'').trim();if(price!==''&&!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(price)||item.enabled&&(!price||Number(price)<=0))fail('Enabled ad placements require a positive USD price with up to two decimal places');
 return {...p,enabled:item.enabled,usd_price:price,duration_days:item.duration_days};});
}
export function adCreative(input){
 const title=typeof input?.title==='string'?input.title.trim():'';
 if(!title||title.length>160||/[\u0000-\u001f\u007f]/.test(title))fail('Enter an ad title of up to 160 characters');
 const selected=Object.hasOwn(input,'placements')?input.placements:[{placement:input.placement,media_id:input.media_id}];
 if(!Array.isArray(selected)||selected.length<1||selected.length>AD_PLACEMENTS.length)fail('Select one or more advertising placements');
 const placements=selected.map(item=>{
  if(!item||!AD_PLACEMENTS.some(p=>p.id===item.placement))fail('Select an available ad placement');
  if(typeof item.media_id!=='string'||!/^[a-f0-9-]{36}$/i.test(item.media_id))fail('Upload an image or video for every selected placement');
  return {placement:item.placement,media_id:item.media_id};
 });
 if(new Set(placements.map(item=>item.placement)).size!==placements.length)fail('Each advertising placement can be selected only once');
 placements.sort((a,b)=>AD_PLACEMENTS.findIndex(p=>p.id===a.placement)-AD_PLACEMENTS.findIndex(p=>p.id===b.placement));
 const link=input.link_url?String(input.link_url).trim():'';if(link&&!safeWalletAdUrl(link))fail('Use an HTTPS destination or an openTILL page link');
 return {title,placement:placements.length===1?placements[0].placement:'multiple',media_id:placements[0].media_id,placements,link_url:link};
}
/** Normalize persisted legacy single-placement records without inventing extra purchased locations. */
export function adCampaignPlacements(campaign){
 if(!campaign)return [];
 const items=Array.isArray(campaign.placements)?campaign.placements:AD_PLACEMENTS.some(p=>p.id===campaign.placement)?[campaign]:[];
 const fields=['placement','media_id','content_url','type','media_sha256','usd_amount','duration_days','schedule_start','schedule_end'];
 return items.map(item=>Object.fromEntries(fields.filter(key=>Object.hasOwn(item||{},key)).map(key=>[key,item[key]]))).sort((a,b)=>AD_PLACEMENTS.findIndex(p=>p.id===a.placement)-AD_PLACEMENTS.findIndex(p=>p.id===b.placement));
}
/** Exact per-placement terms used by the client before signing a new combined quote. */
export function adPlacementTerms(campaign){return adCampaignPlacements(campaign).map(({placement,media_id,media_sha256,usd_amount,duration_days})=>({placement,media_id,media_sha256,usd_amount,duration_days}));}
export function assertAdOwner(campaign,actor){if(!campaign||campaign.owner_key!==actor.ownerKey)throw Object.assign(Error('Ad campaign not found'),{status:404});return campaign;}
export function adPublicProjection(campaign,now=Date.now(),placement=campaign?.placement){
 if(campaign?.status!=='approved'||campaign.payment_status!=='paid'||campaign.approval_status!=='approved'||campaign.approved_revision!==campaign.revision||!AD_PLACEMENTS.some(p=>p.id===placement))return null;
 const items=adCampaignPlacements(campaign),item=items.find(p=>p.placement===placement);
 if(!item||new Set(items.map(p=>p.placement)).size!==items.length)return null;
 const start=Date.parse(item.schedule_start),end=Date.parse(item.schedule_end);if(!Number.isFinite(start)||!Number.isFinite(end)||start>now||end<=now||end<=start)return null;
 if(!['image','video'].includes(item.type)||!safeWalletAdUrl(item.content_url)||campaign.link_url&&!safeWalletAdUrl(campaign.link_url))return null;
 return {id:'paid-ad-'+campaign.id+(items.length>1?'-'+placement:''),title:campaign.title,type:item.type,content_url:item.content_url,link_url:campaign.link_url||'',target_location:placement,is_active:true,approval_status:'approved',duration_seconds:10,display_order:0,priority:0,schedule_start:item.schedule_start,schedule_end:item.schedule_end,days_of_week:[],source:'paid_ad_campaign'};
}
