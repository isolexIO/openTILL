import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyAdCreative,adCreativeFromCampaign,setAdCreativePlacement,setAdPlacementMedia,isAdCreativeComplete,adDraftInput,adCampaignPricing} from './adCampaignCreative.js';
import {assertAdCampaignTerms} from './adCampaignState.js';

const mediaA='11111111-1111-4111-8111-111111111111',mediaB='22222222-2222-4222-8222-222222222222';
const media=(media_id=mediaA)=>({media_id,content_url:`https://main.opentill.io/uploads/${media_id}.png`,type:'image'});
function creative(){
  let draft={...emptyAdCreative(),title:'A local offer',link_url:'https://example.com/offer'};
  draft=setAdCreativePlacement(draft,'home',true);
  draft=setAdCreativePlacement(draft,'wallet',true);
  draft=setAdPlacementMedia(draft,'wallet',media());
  return setAdPlacementMedia(draft,'home',media(mediaB));
}
const catalog={placements:[{id:'wallet',label:'SMPF Wallet',enabled:true,usd_price:'0.10',duration_days:7},{id:'home',label:'Home page',enabled:true,usd_price:'0.20',duration_days:30}]};

test('legacy campaign opens only its purchased placement and retains its existing media',()=>{
  const result=adCreativeFromCampaign({id:'old',title:'Existing',placement:'home',link_url:'',...media()});
  assert.deepEqual(result.placements,[{placement:'home',...media()}]);
  assert.equal(isAdCreativeComplete(result),true);
  assert.deepEqual(adDraftInput(result).placements,[{placement:'home',media_id:mediaA}]);
});

test('selecting multiple locations retains independent media in canonical order',()=>{
  const draft=creative();
  assert.deepEqual(draft.placements.map(item=>[item.placement,item.media_id]),[['wallet',mediaA],['home',mediaB]]);
  const changed=setAdPlacementMedia(draft,'home',media());
  assert.equal(changed.placements[0].media_id,mediaA);
  assert.equal(changed.placements[1].media_id,mediaA);
  assert.equal(draft.placements[1].media_id,mediaB,'media reuse does not mutate previous form state');
  assert.deepEqual(setAdCreativePlacement(draft,'wallet',false).placements.map(item=>item.placement),['home']);
});

test('a late upload cannot recreate a deselected placement or overwrite a different placement',()=>{
  const removed=setAdCreativePlacement(creative(),'home',false);
  const late=setAdPlacementMedia(removed,'home',media(mediaB));
  assert.deepEqual(late.placements,removed.placements);
});

test('save requires media for every selected placement and rejects duplicate or unsupported locations',()=>{
  const draft=creative();
  for(const changed of [
    {...draft,placements:[]},
    {...draft,placements:[...draft.placements,{placement:'customer_display',media_id:''}]},
    {...draft,placements:[draft.placements[0],draft.placements[0]]},
    {...draft,placements:[{placement:'other',media_id:mediaA}]},
  ]){
    assert.equal(isAdCreativeComplete(changed),false);
    assert.throws(()=>adDraftInput(changed),/every selected placement/);
  }
});

test('draft submission sends only chosen media IDs and excludes client prices or public media URLs',()=>{
  const draft=creative();
  draft.placements.reverse();
  draft.placements[0].usd_amount='0.01';draft.placements[0].duration_days=999;draft.placements[0].media_sha256='forged';
  assert.deepEqual(adDraftInput({...draft,title:' A local offer ',id:'draft-id'}),{id:'draft-id',title:'A local offer',link_url:'https://example.com/offer',placements:[{placement:'wallet',media_id:mediaA},{placement:'home',media_id:mediaB}]});
  assert.throws(()=>adDraftInput({...draft,link_url:'https://user:password@example.com'}),/HTTPS/);
});

test('combined price adds decimal cents exactly and retains independent campaign lengths',()=>{
  const result=adCampaignPricing(creative(),catalog);
  assert.equal(result.totalUSD,'0.30');assert.equal(result.purchasable,true);
  assert.deepEqual(result.rows.map(row=>row.duration_days),[7,30]);
});

test('disabled or missing-price selections block purchase without displaying them as free',()=>{
  assert.equal(adCampaignPricing(creative(),{placements:catalog.placements.map(row=>({...row,enabled:false}))}).purchasable,false);
  for(const usd_price of ['',null,'0.00','-5','NaN','1.001']){
    const result=adCampaignPricing(creative(),{placements:catalog.placements.map(row=>row.id==='home'?{...row,usd_price}:row)});
    assert.equal(result.totalUSD,null);assert.equal(result.purchasable,false);
  }
});

test('reviewed quote prices remain visible when the catalog refreshes with different rates',()=>{
  const result=adCampaignPricing(creative(),catalog,{placements:[{placement:'wallet',usd_amount:'5.00',duration_days:14},{placement:'home',usd_amount:'9.00',duration_days:45}]});
  assert.equal(result.totalUSD,'14.00');assert.deepEqual(result.rows.map(row=>row.duration_days),[14,45]);
});

test('purchase limits and durations match the server before requesting a quote',()=>{
  const tooLarge=adCampaignPricing(creative(),{placements:catalog.placements.map(row=>({...row,usd_price:'600000.00'}))});
  assert.equal(tooLarge.totalUSD,'1200000.00');assert.equal(tooLarge.limitExceeded,true);assert.equal(tooLarge.purchasable,false);
  for(const duration_days of [0,366,1.5])assert.equal(adCampaignPricing(creative(),{placements:catalog.placements.map(row=>({...row,duration_days}))}).purchasable,false);
});

function prepared(){
  const placements=[{placement:'wallet',media_id:mediaA,media_sha256:'a'.repeat(64),usd_amount:'5.00',duration_days:7},{placement:'home',media_id:mediaB,media_sha256:'b'.repeat(64),usd_amount:'9.00',duration_days:30}];
  const campaign={id:'campaign',active_quote_id:'quote',status:'prepared',payment_status:'unpaid',placement:'multiple',placements,revision:3,duration_days:30,usd_amount:'14.00',amount_duc:'123.456'};
  const quote={...campaign,id:'quote',campaign_id:'campaign',placements:placements.map(item=>({...item}))};
  return {campaign,quote};
}

test('combined payment binds every placement, media ID/hash, price and duration before signing',()=>{
  const {campaign,quote}=prepared();
  assert.doesNotThrow(()=>assertAdCampaignTerms(quote,campaign));
  assert.doesNotThrow(()=>assertAdCampaignTerms({...quote,placements:[...quote.placements].reverse()},campaign));
  for(const change of [{placement:'customer_display'},{media_id:mediaB},{media_sha256:'c'.repeat(64)},{usd_amount:'4.00'},{duration_days:8}]){
    const placements=quote.placements.map((item,index)=>index===0?{...item,...change}:item);
    assert.throws(()=>assertAdCampaignTerms({...quote,placements},campaign),/does not match/);
  }
  assert.throws(()=>assertAdCampaignTerms({...quote,placements:undefined},campaign),/does not match/);
  assert.throws(()=>assertAdCampaignTerms(quote,{...campaign,placements:undefined}),/does not match/);
});

test('even matching snapshots cannot authorize duplicate, incomplete or wrongly totaled placement terms',()=>{
  const {campaign,quote}=prepared();
  for(const placements of [[],[quote.placements[0],quote.placements[0]],quote.placements.map(item=>({...item,media_sha256:undefined})),quote.placements.map(item=>({...item,usd_amount:'1.00'})),quote.placements.map(item=>({...item,duration_days:0}))]){
    assert.throws(()=>assertAdCampaignTerms({...quote,placements},{...campaign,placements}),/does not match/);
  }
  assert.throws(()=>assertAdCampaignTerms({...quote,usd_amount:'13.00'},{...campaign,usd_amount:'13.00'}),/does not match/);
});
