import test from 'node:test';
import assert from 'node:assert/strict';
import {publicAdSelection,getPublicAdvertisements} from '../ad-public-feed.js';
import {normalizeManualAdvertisement} from '../ad-admin-policy.js';
const now=Date.parse('2026-11-26T12:00:00Z');
const ad=changes=>({id:'manual-1',title:'Reviewed offer',type:'image',content_url:'/api/uploads/media-1',link_url:'https://example.com',target_location:'home',is_active:true,approval_status:'approved',...changes});
const admin={id:'admin-1',role:'super_admin',status:'active'};
test('every placement requires explicit approval and active dates',()=>{
  for(const placement of ['home','wallet','system_menu','customer_display','duc_dispenser']){
    for(const approval_status of [undefined,null,'pending_review','rejected','paid','APPROVED'])assert.equal(publicAdSelection([ad({target_location:placement,approval_status})],null,placement,now).length,0);
    assert.equal(publicAdSelection([ad({target_location:placement})],null,placement,now).length,1);
    for(const change of [{is_active:false},{schedule_end:new Date(now).toISOString()},{schedule_start:new Date(now+1000).toISOString()}])assert.equal(publicAdSelection([ad({target_location:placement,...change})],null,placement,now).length,0);
  }
});
test('both means system menu and customer display only; targeting uses trusted profile',()=>{
  const combined=ad({target_location:'both'});
  for(const placement of ['system_menu','customer_display'])assert.equal(publicAdSelection([combined],null,placement,now).length,1);
  for(const placement of ['home','wallet','duc_dispenser'])assert.equal(publicAdSelection([combined],null,placement,now).length,0);
  const targeted=ad({target_merchant_ids:['merchant-a']});
  assert.equal(publicAdSelection([targeted],null,'home',now).length,0);
  assert.equal(publicAdSelection([targeted],{status:'disabled',profile:{merchant_id:'merchant-a'}},'home',now).length,0);
  assert.equal(publicAdSelection([targeted],{status:'active',profile:{merchant_id:'merchant-a'}},'home',now).length,1);
});
test('public feed merges reviewed campaigns without leaking buyer or payment data',async()=>{
  const db={query:async()=>[[{id:'manual-1',record_json:ad({owner_email:'private@example.com'})},{id:'hidden',record_json:ad({approval_status:'pending_review'})}]]};
  const result=await getPublicAdvertisements({query:{placement:'home',merchant_id:'merchant-a'}},{db,now,paidFeed:async()=>[ad({id:'campaign-1',buyer_id:'private-user',signature:'private-payment'}),ad({id:'targeted',target_merchant_ids:['merchant-a']})]});
  assert.deepEqual(result.ads.map(item=>item.id),['campaign-1','manual-1']);
  assert.doesNotMatch(JSON.stringify(result),/private@example|private-user|private-payment|merchant-a/);
});
test('invalid placement fails before database work',async()=>{
  let calls=0;await assert.rejects(getPublicAdvertisements({query:{placement:'unknown'}},{db:{query:async()=>{calls++;return [[]];}},now,paidFeed:async()=>[]}),error=>error.status===400);assert.equal(calls,0);
});
test('manual creative changes require explicit admin approval and cannot forge reviewer',()=>{
  const waiting=normalizeManualAdvertisement(ad({approved_by:'forged'}),{user:admin,body:{title:'edit'}},now);
  assert.equal(waiting.approval_status,'pending_review');assert.equal(waiting.is_active,false);assert.equal(waiting.approved_by,null);
  const approved=normalizeManualAdvertisement(ad({approved_by:'forged'}),{user:admin,body:{approval_status:'approved'}},now);
  assert.equal(approved.approved_by,admin.id);assert.equal(approved.approved_at,new Date(now).toISOString());assert.equal(approved.is_active,true);
});
test('manual approval rejects unauthorized actors and unsafe destinations',()=>{
  for(const role of ['customer','merchant_owner','ambassador','builder','admin'])assert.throws(()=>normalizeManualAdvertisement(ad(),{user:{...admin,role},body:{approval_status:'approved'}},now),error=>error.status===403);
  for(const change of [{link_url:'javascript:alert(1)'},{content_url:'//evil.example/file'},{target_location:'arbitrary'}])assert.throws(()=>normalizeManualAdvertisement(ad(change),{user:admin,body:{approval_status:'approved'}},now),error=>error.status===400);
});


test('Dispenser feed serves only its explicitly approved creative without expanding other ad audiences',async()=>{
 const creative={placement:'duc_dispenser',type:'image',content_url:'/uploads/dispenser.webp'};
 const normalized=normalizeManualAdvertisement(ad({placements:[creative],target_location:'home'}),{user:admin,body:{placements:[creative],approval_status:'approved'}},now);
 assert.equal(normalized.target_location,'duc_dispenser');
 const queries=[];
 const records=[normalized,ad({id:'home-only'}),ad({id:'pending',target_location:'duc_dispenser',approval_status:'pending_review'}),ad({id:'targeted',target_location:'duc_dispenser',target_merchant_ids:['merchant-a']})];
 const db={query:async(sql,args)=>{queries.push({sql,args});return [records.map(record=>({id:record.id,record_json:record}))];}};
 const paidFeed=async(_db,placement)=>{assert.equal(placement,'duc_dispenser');return [];};
 const result=await getPublicAdvertisements({query:{placement:'duc_dispenser',merchant_id:'merchant-a'}},{db,now,paidFeed});
 assert.equal(result.ads.length,1);assert.equal(result.ads[0].content_url,creative.content_url);
 assert.deepEqual(queries[0].args,['duc_dispenser','duc_dispenser','duc_dispenser']);
 assert.equal(publicAdSelection([normalized],null,'home',now).length,0);
 assert.equal(publicAdSelection([ad({target_location:'wallet'})],null,'duc_dispenser',now).length,0);
 assert.doesNotMatch(JSON.stringify(result),/merchant-a/);
});
