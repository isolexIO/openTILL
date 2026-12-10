import {normalizeChipApp,normalizeChipAppVersion} from '../../shared/chip-app-policy.js';

const idPattern=/^[A-Za-z0-9_-]{1,100}$/;
const draftPattern=/^[0-9a-f-]{36}$/i;
const pointer=id=>'opentill:chip-review-draft:'+id;
export function reviewedRuntimeFields(input){
  if(typeof input.setup_instructions!=='string'||!input.setup_instructions.trim()||input.setup_instructions.trim().length>10000)throw Error('Add setup instructions of at most 10,000 characters.');
  const fields={app_version:normalizeChipAppVersion(input.app_version),setup_instructions:input.setup_instructions.trim()};
  if(input.package_id){
    if(typeof input.package_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.package_id))throw Error('Upload a valid Chip package before testing.');
    return {package_id:input.package_id,...fields};
  }
  if(!input.launch_url)throw Error('Upload the built Chip package before testing and publication.');
  const app=normalizeChipApp({type:'hosted',url:input.launch_url,version:fields.app_version,permissions:['storage']});
  return {launch_url:app.url,...fields};
}
export function readChipReviewDraft(storage,submissionId,now=Date.now()){
  try{
    if(!idPattern.test(submissionId))return null;
    const id=storage.getItem(pointer(submissionId));if(!draftPattern.test(id||''))return null;
    const draft=JSON.parse(storage.getItem('opentill:chip-preview:'+id)||'null');
    if(!draft||draft.submission_id!==submissionId||!Number.isFinite(draft.created_at)||draft.created_at>now||now-draft.created_at>3600000)return null;
    return {...reviewedRuntimeFields(draft),review_notes:typeof draft.review_notes==='string'?draft.review_notes.slice(0,5000):''};
  }catch{return null;}
}
export function saveChipReviewDraft(storage,submissionId,input,reviewNotes='',{now=Date.now(),draftId=globalThis.crypto.randomUUID()}={}){
  if(!idPattern.test(submissionId)||!draftPattern.test(draftId))throw Error('Valid submission and preview IDs are required.');
  const fields=reviewedRuntimeFields(input),old=storage.getItem(pointer(submissionId));
  storage.setItem('opentill:chip-preview:'+draftId,JSON.stringify({submission_id:submissionId,created_at:now,...fields,review_notes:String(reviewNotes).slice(0,5000)}));
  storage.setItem(pointer(submissionId),draftId);
  if(old&&old!==draftId&&draftPattern.test(old))storage.removeItem('opentill:chip-preview:'+old);
  return '/ChipWorkspace?preview='+encodeURIComponent(submissionId)+'&draft='+encodeURIComponent(draftId);
}
export function clearChipReviewDraft(storage,submissionId){
  try{const id=storage.getItem(pointer(submissionId));if(draftPattern.test(id||''))storage.removeItem('opentill:chip-preview:'+id);storage.removeItem(pointer(submissionId));}catch{/* Review itself has already been saved. */}
}
