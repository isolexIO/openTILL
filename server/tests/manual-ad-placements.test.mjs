import test from 'node:test';
import assert from 'node:assert/strict';
import {manualAdPlacements,validateManualAdPlacements} from '../../shared/manual-ad-placements.js';
import {normalizeManualAdvertisement} from '../ad-admin-policy.js';
import {projectAdvertisement,selectWalletAdvertisements,getWalletAdvertisements} from '../wallet-advertisements.js';
import {publicAdSelection,getPublicAdvertisements} from '../ad-public-feed.js';

const now=Date.parse('2026-12-02T12:00:00Z');
const admin={id:'super-1',role:'super_admin',status:'active'};
const user={id:'user-1',role:'merchant_owner',status:'active',profile:{merchant_id:'merchant-1',dealer_id:'dealer-1'}};
const wallet={placement:'wallet',type:'image',content_url:'/uploads/wallet.webp',media_id:'11111111-1111-4111-8111-111111111111'};
const home={placement:'home',type:'video',content_url:'https://example.com/home.mp4'};
const display={placement:'customer_display',type:'html',content_url:'<strong>Display-only offer</strong>'};
const legacy=changes=>({id:'admin-ad-1',title:'A reviewed offer',target_location:'wallet',type:'image',content_url:'/uploads/old.webp',link_url:'https://example.com/offer',approval_status:'approved',is_active:true,...changes});
const multi=changes=>legacy({target_location:'multiple',placements:[home,wallet,display],...changes});
const request=body=>({user:admin,body});

test('manual helper preserves legacy single/both meanings and normalizes only public creative fields',()=>{
 assert.deepEqual(manualAdPlacements(legacy()),[{placement:'wallet',type:'image',content_url:'/uploads/old.webp'}]);
 assert.deepEqual(manualAdPlacements(legacy({target_location:'both'})).map(p=>p.placement),['system_menu','customer_display']);
 const normalized=manualAdPlacements(multi({placements:[{...home,secret:'private'},wallet,display]}));
 assert.deepEqual(normalized.map(p=>p.placement),['wallet','customer_display','home']);assert.equal(normalized[2].secret,undefined);
 assert.deepEqual(manualAdPlacements(legacy({placements:null})),[]);
 assert.deepEqual(manualAdPlacements(legacy({placements:[]})),[]);
});

test('manual multi-placement validation is atomic and rejects every malformed or unsafe secondary creative',()=>{
 assert.equal(validateManualAdPlacements(multi()).length,3);
 for(const second of [null,{},wallet,{...home,placement:'both'},{...home,placement:'unknown'},{...home,type:'script'},{...home,content_url:''},{...home,content_url:'javascript:alert(1)'},{...home,content_url:'//unsafe.example/ad'},{...home,media_id:'not-an-upload-id'},{...display,content_url:'x'.repeat(65537)},{...display,content_url:'💥'.repeat(16385)}]){
  const record=multi({placements:[wallet,second]});
  assert.throws(()=>validateManualAdPlacements(record),e=>e.status===400);
  assert.equal(projectAdvertisement(record,{},now,'wallet'),null,'One invalid secondary creative suppresses the whole ad');
 }
 for(const placements of [null,undefined,[],{},[wallet,home,display,wallet,home]])assert.throws(()=>validateManualAdPlacements(multi({placements})),e=>e.status===400);
 assert.doesNotThrow(()=>validateManualAdPlacements(multi({placements:[{...display,content_url:'💥'.repeat(16384)}]})));
});

test('explicit approval covers all selected creatives and edits without it reset approval and reviewer',()=>{
 const record=multi({approved_by:'forged',approved_at:'forged'});
 const approved=normalizeManualAdvertisement(record,request({placements:record.placements,approval_status:'approved'}),now);
 assert.equal(approved.target_location,'multiple');assert.equal(approved.type,wallet.type);assert.equal(approved.content_url,wallet.content_url);assert.equal(approved.approved_by,admin.id);assert.equal(approved.approved_at,new Date(now).toISOString());assert.equal(approved.is_active,true);
 assert.deepEqual(approved.placements.map(p=>p.placement),['wallet','customer_display','home']);
 const changes={placements:approved.placements.map(p=>p.placement==='home'?{...p,content_url:'https://example.com/new.mp4'}:p)};
 const updated=normalizeManualAdvertisement({...approved,...changes},request(changes),now+1);
 assert.equal(updated.approval_status,'pending_review');assert.equal(updated.is_active,false);assert.equal(updated.approved_by,null);assert.equal(updated.approved_at,null);
 for(const placement of ['wallet','customer_display','home'])assert.equal(projectAdvertisement(updated,{},now,placement),null);
});

test('active Super Admin/root-only writes still reject impersonation, demo and all ordinary user roles',()=>{
 for(const role of ['super_admin','root_admin'])assert.doesNotThrow(()=>normalizeManualAdvertisement(multi(),{user:{...admin,role},body:{approval_status:'approved'}},now));
 for(const role of ['admin','merchant_owner','ambassador','builder','customer'])assert.throws(()=>normalizeManualAdvertisement(multi(),{user:{...admin,role},body:{approval_status:'approved'}},now),e=>e.status===403);
 for(const state of [{merchantPreview:{}},{merchantContext:{}},{actor:{}},{demoSession:{}},{is_impersonating:true},{demo_session:true}])assert.throws(()=>normalizeManualAdvertisement(multi(),{...request({approval_status:'approved'}),...state},now),e=>e.status===403);
 for(const state of [{status:'disabled'},{is_impersonating:true},{is_demo:true},{demo_session_id:'demo'}])assert.throws(()=>normalizeManualAdvertisement(multi(),{...request({approval_status:'approved'}),user:{...admin,...state}},now),e=>e.status===403);
});

test('merged generic PATCH preserves arrays for global changes and honors legacy single-media changes',()=>{
 const single=normalizeManualAdvertisement(legacy(),request({approval_status:'approved'}),now);
 const updates={content_url:'/uploads/replacement.webp',approval_status:'approved'};
 const patched=normalizeManualAdvertisement({...single,...updates},request(updates),now+1);
 assert.equal(patched.placements[0].content_url,updates.content_url);assert.equal(patched.content_url,updates.content_url);
 const both=normalizeManualAdvertisement(legacy({target_location:'both'}),request({approval_status:'approved'}),now);
 for(const changes of [{is_active:false,approval_status:'approved'},{title:'New title',link_url:'/Home',approval_status:'approved'}]){
  const next=normalizeManualAdvertisement({...both,...changes},request({updates:changes}),now+1);
  assert.deepEqual(next.placements,both.placements);assert.equal(next.target_location,'multiple');
 }
 const ambiguous={content_url:'/uploads/ambiguous.webp',approval_status:'approved'};
 assert.throws(()=>normalizeManualAdvertisement({...both,...ambiguous},request(ambiguous),now),e=>e.status===409);
 for(const placements of [null,[]])assert.throws(()=>normalizeManualAdvertisement({...both,placements},request({placements,approval_status:'approved'}),now),e=>e.status===400);
 const retarget={target_location:'home',content_url:'/uploads/home.webp',approval_status:'approved'};
 assert.deepEqual(normalizeManualAdvertisement({...both,...retarget},request(retarget),now).placements,[{placement:'home',type:'image',content_url:'/uploads/home.webp'}]);
});

test('each placement receives only its own creative and preserves one shared view-cap identity',()=>{
 const record=multi({owner_email:'private@example.com',target_merchant_ids:['merchant-1'],target_dealer_ids:['dealer-1'],max_views_per_day:3,max_views_per_session:1});
 for(const expected of [wallet,home,display]){
  const output=projectAdvertisement(record,{merchantId:'merchant-1',dealerId:'dealer-1'},now,expected.placement);
  assert.equal(output.id,record.id);assert.equal(output.type,expected.type);assert.equal(output.content_url,expected.content_url);assert.equal(output.max_views_per_day,3);assert.equal(output.max_views_per_session,1);
  assert.equal(output.placements,undefined);assert.equal(output.media_id,undefined);assert.equal(output.owner_email,undefined);assert.equal(output.target_merchant_ids,undefined);
  for(const other of [wallet,home,display].filter(p=>p!==expected))assert.ok(!JSON.stringify(output).includes(other.content_url));
 }
 assert.equal(projectAdvertisement(record,{merchantId:'merchant-2',dealerId:'dealer-1'},now,'wallet'),null);
 assert.equal(projectAdvertisement(record,{},now,'system_menu'),null);
 for(const change of [{approval_status:'pending_review'},{is_active:false},{schedule_end:new Date(now).toISOString()},{schedule_start:new Date(now+1).toISOString()}])assert.equal(projectAdvertisement({...multi(),...change},{},now,'home'),null);
});

test('authoritative arrays cannot leak legacy mirrors and unrelated locations do not consume selection limits',()=>{
 const arrayOnlyHome=legacy({placements:[home],target_location:'wallet'});
 assert.deepEqual(selectWalletAdvertisements([arrayOnlyHome],user,{now}),[]);
 assert.equal(publicAdSelection([arrayOnlyHome],user,'home',now)[0].content_url,home.content_url);
 const unrelated=Array.from({length:650},(_,i)=>legacy({id:'unrelated-'+i,target_location:'home'}));
 assert.equal(selectWalletAdvertisements([...unrelated,multi()],user,{now}).length,1);
 assert.equal(publicAdSelection([...unrelated,multi()],user,'wallet',now).length,1);
});

test('both feed queries filter arrays and legacy placement membership before database limits',async()=>{
 const calls=[];
 const db={query:async(sql,args)=>{calls.push({sql,args});return [[{id:'stored-multi',record_json:multi()}]];}};
 const walletFeed=await getWalletAdvertisements({user},{db,now});assert.equal(walletFeed.ads[0].content_url,wallet.content_url);
 const homeFeed=await getPublicAdvertisements({query:{placement:'home'},user},{db,now,paidFeed:async()=>[]});assert.equal(homeFeed.ads[0].content_url,home.content_url);
 for(const {sql} of calls){assert.match(sql,/JSON_CONTAINS_PATH/);assert.match(sql,/JSON_CONTAINS\(record_json,JSON_OBJECT\('placement',/);assert.ok(sql.indexOf('JSON_CONTAINS')<sql.indexOf('LIMIT 500'));assert.doesNotMatch(sql,/INSERT|UPDATE|DELETE/);}
 assert.deepEqual(calls[0].args,['Advertisement']);assert.deepEqual(calls[1].args,['home','home','home']);
 assert.match(calls[1].sql,/system_menu','customer_display/);
});
