import test from 'node:test';
import assert from 'node:assert/strict';
import {networkAwards,normalizeNetworkTerms,publicNetworkTerms,assertNetworkFieldsUnchanged,activeNetworkMember} from '../ambassador-network-policy.js';
import {assertNetworkContext,networkRelationshipAcyclic} from '../ambassador-network.js';

const source={id:'source1',ambassador_id:'child',kind:'north_residual',status:'reviewed',amount_cents:'10005',currency:'usd',reviewed_by:'admin',funding_reference:'funded-statement'};
const terms={ambassador_id:'parent',enabled:1,commission_bps:1250,signup_bonus_cents:5000,version:2};
const awards=(extra={})=>networkAwards({source,parentId:'parent',childId:'child',terms,firstEarning:true,...extra});
test('direct recruiter commission floors fractional cents and adds a separate one-time bonus without deducting child earnings',()=>{
 const before=structuredClone(source),result=awards();assert.equal(result[0].amount_cents,1250);assert.equal(result[1].amount_cents,5000);assert.deepEqual(source,before);assert.equal(result[0].terms_version,2);
 assert.equal(awards({firstEarning:false}).length,1);
});
test('retries and rate changes cannot create a second award for the same source; bonus is unique per child',()=>{
 const first=awards(),retry=awards({terms:{...terms,commission_bps:2000,version:3}});
 assert.equal(first[0].award_key,retry[0].award_key);assert.equal(first[1].award_key,retry[1].award_key);
 assert.equal(first[1].award_key,awards({source:{...source,id:'later-source'}})[1].award_key);
 assert.notEqual(first[0].award_key,awards({source:{...source,id:'later-source'}})[0].award_key);
});
test('network awards never recursively create commissions, self-referrals or unverified/unfunded earnings',()=>{
 for(const patch of [{kind:'sub_ambassador_commission'},{kind:'sub_ambassador_bonus'},{status:'usdc_needs_review'},{status:'reversed_or_partial'},{currency:'eur'},{reviewed_by:''},{funding_reference:''},{amount_cents:'-1'},{amount_cents:'1.5'},{amount_cents:'100000001'}])assert.deepEqual(awards({source:{...source,...patch}}),[]);
 assert.deepEqual(awards({parentId:'child'}),[]);assert.deepEqual(awards({terms:{...terms,enabled:0}}),[]);
 assert.deepEqual(awards({terms:{...terms,ambassador_id:'another'}}),[]);
});
test('agreed terms require explicit toggles, bounded decimals, reference, version and positive compensation to enable',()=>{
 const valid={allow_sub_ambassadors:true,enabled:true,commission_percent:'12.50',signup_bonus_usd:'50.00',autopay_enabled:false,agreement_reference:'Agreement 2026-12',expected_version:0};
 assert.equal(normalizeNetworkTerms(valid).commission_bps,1250);
 for(const patch of [{commission_percent:'101'},{commission_percent:'12.555'},{signup_bonus_usd:'-1'},{allow_sub_ambassadors:'true'},{agreement_reference:''},{expected_version:'0'},{commission_percent:'0',signup_bonus_usd:'0'},{enabled:false,autopay_enabled:true}])assert.throws(()=>normalizeNetworkTerms({...valid,...patch}));
 const recruitmentOnly=normalizeNetworkTerms({...valid,enabled:false,commission_percent:'0',signup_bonus_usd:'0',agreement_reference:''});assert.equal(recruitmentOnly.allow_sub_ambassadors,true);
});
test('missing terms are disabled and show explicit USDC additional-cost basis',()=>{
 const defaults=publicNetworkTerms();assert.equal(defaults.enabled,false);assert.equal(defaults.autopay_enabled,false);assert.equal(defaults.allow_sub_ambassadors,false);assert.equal(defaults.expense_model,'additional_platform_expense');assert.equal(defaults.currency,'USDC');
});
test('generic record writes cannot alter referral parent or compensation settings',()=>{
 const old={parent_ambassador_id:'a',referral_commission_percent:10};assert.doesNotThrow(()=>assertNetworkFieldsUnchanged(old,{...old,name:'Updated'}));
 for(const patch of [{parent_ambassador_id:'b'},{referral_commission_percent:99},{allow_sub_ambassadors:true}])assert.throws(()=>assertNetworkFieldsUnchanged(old,{...old,...patch}),e=>e.status===403);
});
test('network APIs reject preview/demo/impersonation and regular admin roles for financial changes',()=>{
 const req={user:{id:'root',role:'super_admin',profile:{}}};assert.doesNotThrow(()=>assertNetworkContext(req,true));
 for(const extra of [{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{actor:{}},{user:{...req.user,is_impersonating:true}},{user:{...req.user,profile:{is_demo:true}}},{user:{...req.user,role:'admin'}},{user:{...req.user,role:'ambassador'}}])assert.throws(()=>assertNetworkContext({...req,...extra},true),e=>e.status===403);
});
test('only an active owner-backed real ambassador is an eligible network member',()=>{
 const user={id:'u',role:'ambassador',status:'active',profile:{}},record={user_id:'u',status:'active'};assert.equal(activeNetworkMember(record,user),true);
 for(const change of [{status:'pending'},{user_id:'other'},{is_demo:true},{demo_session_id:'demo'},{is_deleted:true}])assert.equal(activeNetworkMember({...record,...change},user),false);
});
test('ancestry validation rejects cycles, ambiguity and excessive depth but preserves ordinary direct networks',async()=>{
 const fixture=map=>({query:async(sql,[id])=>[(map[id]||[]).map(referrer_id=>({referrer_id}))]});
 assert.equal(await networkRelationshipAcyclic(fixture({parent:['grandparent']}),'parent','child'),true);
 assert.equal(await networkRelationshipAcyclic(fixture({parent:['child']}),'parent','child'),false);
 assert.equal(await networkRelationshipAcyclic(fixture({parent:['a','b']}),'parent','child'),false);
 const long=Object.fromEntries(Array.from({length:65},(_,i)=>['p'+i,['p'+(i+1)]]));assert.equal(await networkRelationshipAcyclic(fixture(long),'p0','child'),false);
});
