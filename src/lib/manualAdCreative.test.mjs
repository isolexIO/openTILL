import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyManualAdForm,manualAdFormFromRecord,selectManualAdPlacement,updateManualAdMedia,manualAdInput} from './manualAdCreative.js';

const upload='11111111-1111-4111-8111-111111111111';
const image={type:'image',content_url:'/uploads/ad-test.png',media_id:upload};
function form(){
  let result={...emptyManualAdForm(),title:'Community offer',is_active:false};
  result=updateManualAdMedia(result,'system_menu',image);
  result=selectManualAdPlacement(result,'wallet',true);
  return updateManualAdMedia(result,'wallet',{type:'video',content_url:'https://example.com/ad.mp4'});
}

test('legacy both expands only menu and customer display with the same creative',()=>{
  const legacy={id:'ad',title:'Existing',is_active:false,target_location:'both',...image};
  const result=manualAdFormFromRecord(legacy);
  assert.deepEqual(result.placements.map(item=>item.placement),['system_menu','customer_display']);
  assert.equal(result.placements.every(item=>item.content_url===image.content_url),true);
  assert.equal(result.is_active,false);
  const submitted=manualAdInput(result);
  assert.equal(submitted.target_location,'multiple');
  assert.equal(submitted.placements.length,2);
});

test('legacy editing preserves scheduling, targeting and caps through multi-placement conversion',()=>{
  const legacy={title:'Existing',is_active:true,target_location:'both',...image,schedule_start:'2027-01-01T00:00:00Z',schedule_end:'2027-02-01T00:00:00Z',days_of_week:[1,2],start_time_of_day:'08:00',end_time_of_day:'17:00',max_views_per_day:4,max_views_per_session:2,target_merchant_ids:['merchant-one'],target_dealer_ids:['dealer-one'],priority:3};
  const submitted=manualAdInput(manualAdFormFromRecord(legacy));
  for(const key of ['schedule_start','schedule_end','days_of_week','start_time_of_day','end_time_of_day','max_views_per_day','max_views_per_session','target_merchant_ids','target_dealer_ids','priority','is_active'])assert.deepEqual(submitted[key],legacy[key]);
});

test('location edits preserve independent creative types and only remove requested locations',()=>{
  const current=form();
  assert.deepEqual(current.placements.map(item=>[item.placement,item.type]),[['wallet','video'],['system_menu','image']]);
  const revised=updateManualAdMedia(current,'system_menu',{type:'html',content_url:'<p>Offer</p>'});
  assert.equal(revised.placements[0].type,'video');
  assert.equal(revised.placements[1].type,'html');assert.equal(revised.placements[1].media_id,undefined);
  assert.equal(current.placements[1].type,'image');
  assert.deepEqual(selectManualAdPlacement(revised,'wallet',false).placements.map(item=>item.placement),['system_menu']);
});

test('URL changes clear stale upload IDs and reuse explicitly carries the chosen creative',()=>{
  const current=form();
  const changed=updateManualAdMedia(current,'system_menu',{type:'image',content_url:'https://example.com/replacement.png'});
  assert.equal(changed.placements[1].media_id,undefined);
  const reused=updateManualAdMedia(changed,'wallet',current.placements[1]);
  assert.deepEqual(reused.placements[0],{placement:'wallet',...image});
});

test('late upload resolution cannot restore a location removed or replaced by closing the form',()=>{
  const removed=selectManualAdPlacement(form(),'wallet',false);
  assert.deepEqual(updateManualAdMedia(removed,'wallet',image).placements,removed.placements);
  const reset=emptyManualAdForm();
  assert.deepEqual(updateManualAdMedia(reset,'customer_display',image).placements,reset.placements);
});

test('all selected creatives must validate atomically and invalid arrays never fall back to old content',()=>{
  const current=form();
  for(const placements of [[],[current.placements[0],current.placements[0]],[...current.placements,{placement:'home',type:'image',content_url:''}],[{placement:'wallet',type:'image',content_url:'javascript:alert(1)'}]])assert.throws(()=>manualAdInput({...current,placements}));
  const malformed=manualAdFormFromRecord({title:'Unsafe old fallback',target_location:'wallet',...image,placements:[]});
  assert.equal(malformed.placements.length,0);assert.throws(()=>manualAdInput(malformed));
});

test('submission creates canonical mirrors without leaking editor or approval metadata',()=>{
  const current={...form(),title:'  Community offer  ',link_url:' /Home ',id:'old',approval_status:'approved',payment_status:'paid',other:'ignore'};
  const submitted=manualAdInput(current);
  assert.equal(submitted.title,'Community offer');assert.equal(submitted.link_url,'/Home');
  assert.equal(submitted.target_location,'multiple');assert.equal(submitted.type,'video');assert.equal(submitted.content_url,'https://example.com/ad.mp4');
  assert.equal(submitted.id,undefined);assert.equal(submitted.approval_status,undefined);assert.equal(submitted.payment_status,undefined);assert.equal(submitted.other,undefined);
});

test('legacy optional null fields do not break form controls or activate an unknown status',()=>{
  const result=manualAdFormFromRecord({title:null,link_url:null,target_location:'wallet',...image,days_of_week:null,target_merchant_ids:null,target_dealer_ids:null,is_active:undefined});
  assert.equal(result.title,'');assert.equal(result.link_url,'');assert.equal(result.is_active,false);
  assert.deepEqual(result.days_of_week,[]);assert.deepEqual(result.target_merchant_ids,[]);assert.deepEqual(result.target_dealer_ids,[]);
});
