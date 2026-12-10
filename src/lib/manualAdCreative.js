import {MANUAL_AD_PLACEMENT_IDS,manualAdPlacements,validateManualAdPlacements} from '../../shared/manual-ad-placements.js';
import {safeWalletAdUrl} from '../../shared/wallet-ad-policy.js';

const globalFields=['title','link_url','duration_seconds','display_order','is_active','priority','days_of_week','start_time_of_day','end_time_of_day','max_views_per_day','max_views_per_session','target_merchant_ids','target_dealer_ids','schedule_start','schedule_end'];
const sortRows=rows=>[...rows].sort((a,b)=>MANUAL_AD_PLACEMENT_IDS.indexOf(a.placement)-MANUAL_AD_PLACEMENT_IDS.indexOf(b.placement));
export function emptyManualAdForm(){
  return {title:'',link_url:'',duration_seconds:10,display_order:0,is_active:true,priority:0,days_of_week:[],start_time_of_day:'',end_time_of_day:'',max_views_per_day:0,max_views_per_session:0,target_merchant_ids:[],target_dealer_ids:[],placements:[{placement:'system_menu',type:'image',content_url:''}]};
}
export function manualAdFormFromRecord(record){
  const defaults=emptyManualAdForm();
  const form={...defaults,...Object.fromEntries(globalFields.filter(key=>Object.hasOwn(record,key)).map(key=>[key,Array.isArray(record[key])?[...record[key]]:record[key]])),placements:manualAdPlacements(record).map(item=>({...item}))};
  for(const key of ['days_of_week','target_merchant_ids','target_dealer_ids'])if(!Array.isArray(form[key]))form[key]=[];
  for(const key of ['title','link_url','start_time_of_day','end_time_of_day'])if(typeof form[key]!=='string')form[key]='';
  form.is_active=record.is_active===true;
  return form;
}
export function selectManualAdPlacement(form,placement,selected){
  if(!MANUAL_AD_PLACEMENT_IDS.includes(placement))throw Error('Choose a supported ad placement.');
  const rows=form.placements.filter(item=>item.placement!==placement),existing=form.placements.find(item=>item.placement===placement);
  return {...form,placements:sortRows(selected?[...rows,existing||{placement,type:'image',content_url:''}]:rows)};
}
export function updateManualAdMedia(form,placement,media){
  return {...form,placements:form.placements.map(item=>item.placement===placement?{placement,type:media.type??item.type,content_url:media.content_url??item.content_url,...(media.media_id?{media_id:media.media_id}:{})}:item)};
}
export function manualAdInput(form){
  if(typeof form.title!=='string'||!form.title.trim())throw Error('Enter a title for the advertisement.');
  const placements=validateManualAdPlacements({placements:form.placements});
  const link=typeof form.link_url==='string'?form.link_url.trim():'';
  if(link&&!safeWalletAdUrl(link))throw Error('Use an HTTPS destination or an openTILL path beginning with a single slash.');
  const first=placements[0];
  return {...Object.fromEntries(globalFields.filter(key=>Object.hasOwn(form,key)).map(key=>[key,form[key]])),title:form.title.trim(),link_url:link,placements,target_location:placements.length===1?first.placement:'multiple',type:first.type,content_url:first.content_url};
}
