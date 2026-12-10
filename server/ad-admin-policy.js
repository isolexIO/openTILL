import {assertAdvertisementWrite} from './wallet-advertisements.js';
import {safeWalletAdUrl} from '../shared/wallet-ad-policy.js';
import {manualAdPlacements,validateManualAdPlacements} from '../shared/manual-ad-placements.js';
import {fail} from './workflow-store.js';

export function normalizeManualAdvertisement(record,req,now=Date.now()) {
  assertAdvertisementWrite(req);
  const title=String(record.title||'').trim();
  if(!title||title.length>160)throw fail(400,'Enter an ad title of 1 to 160 characters');
  const updates=req.body?.updates||req.body||{};
  let source=record;
  // Generic entity PATCH merges old rows before this hook. Honor older clients'
  // explicit single-location updates without silently ignoring their new media.
  if(!Object.hasOwn(updates,'placements')&&Object.hasOwn(record,'placements')&&['target_location','type','content_url','media_id'].some(key=>Object.hasOwn(updates,key))){
    const previous=manualAdPlacements(record);
    if(!Object.hasOwn(updates,'target_location')&&previous.length!==1)throw fail(409,'Edit the media for each selected placement before saving this multi-placement ad');
    source={...record,target_location:Object.hasOwn(updates,'target_location')?record.target_location:previous[0].placement};
    delete source.placements;
  }
  const placements=validateManualAdPlacements(source),first=placements[0];
  if(record.link_url&&!safeWalletAdUrl(record.link_url))throw fail(400,'Use a safe HTTPS or site-relative destination');
  const explicit=updates.approval_status==='approved';
  return {...record,title,placements,target_location:placements.length===1?first.placement:'multiple',type:first.type,content_url:first.content_url,media_id:first.media_id||null,approval_status:explicit?'approved':'pending_review',is_active:explicit&&record.is_active===true,
    approved_by:explicit?req.user.id:null,approved_at:explicit?new Date(now).toISOString():null};
}
