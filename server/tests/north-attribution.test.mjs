// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {northAttributionBinding,northAttributionStatus,recordNorthAttribution} from '../north-attribution.js';

const assignment={ambassador_id:'a1',parent_agent_id:'424242',north_agent_id:'424242',appsubmit_source:'424242.2',attribution_type:'appsubmit',provider_verified:false};
const merchant={id:'m1',status:'active',ambassador_id:'a1',north_referral_assignment:assignment};
const config={mid:'MID-1',checkoutId:'checkout',profileId:'profile',environment:'production'};
test('manual North confirmation is bound to exact merchant, referral and processor identifiers',()=>{
 assert.deepEqual(northAttributionStatus({id:'m1'},config),{required:false,verified:true,verification_source:null,api_verified:false});
 assert.equal(northAttributionStatus(merchant,config).verified,false);
 const evidence={...northAttributionBinding(merchant,config),provider_reference:'North case 123',confirmed_by:'admin',confirmed_at:'2026-11-29T00:00:00Z',verification_source:'administrator_recorded_north_confirmation',api_verified:false};
 const verified={...merchant,north_referral_assignment:{...assignment,manual_confirmation:evidence}};
 assert.equal(northAttributionStatus(verified,config).verified,true);
 for(const field of Object.keys(northAttributionBinding(merchant,config))){const changed={...evidence,[field]:'different'};assert.equal(northAttributionStatus({...merchant,north_referral_assignment:{...assignment,manual_confirmation:changed}},config).verified,false,field);}
 for(const change of [{provider_reference:''},{confirmed_by:''},{confirmed_at:'bad'},{api_verified:true},{verification_source:'provider_api'}])assert.equal(northAttributionStatus({...merchant,north_referral_assignment:{...assignment,manual_confirmation:{...evidence,...change}}},config).verified,false);
 assert.equal(northAttributionStatus({...verified,ambassador_id:'a2'},config).verified,false);
 assert.equal(northAttributionStatus(verified,{...config,mid:'MID-2'}).verified,false);
 assert.equal(northAttributionStatus({...verified,north_referral_assignment:{...verified.north_referral_assignment,appsubmit_source:'424242.3'}},config).verified,false);
});

function fixture(){
 let current=structuredClone(merchant),saved=null,audits=[],writes=0;
 const row={scope_key:'m1',merchant_mid:'MID-1',checkout_id:'checkout',profile_id:'profile',environment:'production',currency:'USD',private_key_cipher:'opaque',enabled:0,certified:1,onboarding_status:'approved',approval_reference:'North approval',version:2};
 const ambassador={id:'a1',status:'active'},profile={ambassador_id:'a1',parent_agent_id:'424242',source_id:'424242.2',apply_url:'https://apply.paymentshub.com/?source=424242.2',active:1};
 const db={query:async(sql,v)=>{
  if(sql.startsWith('SELECT id,record_json')&&v?.[0]==='Merchant'){assert.match(sql,/FOR UPDATE/);return [[{id:'m1',record_json:current}]];}
  if(sql.startsWith('SELECT id,record_json')&&v?.[0]==='Ambassador'){assert.match(sql,/FOR UPDATE/);return [[{id:'a1',record_json:ambassador}]];}
  if(sql.includes("entity_name='Ambassador'"))return [[{id:'a1',record_json:ambassador}]];
  if(sql.startsWith('SELECT * FROM north_merchant_configs')){assert.match(sql,/FOR UPDATE/);return [[row]];}
  if(sql.startsWith('SELECT * FROM north_agent_program')){assert.match(sql,/FOR UPDATE/);return [[{parent_agent_id:'424242'}]];}
  if(sql.startsWith('SELECT * FROM ambassador_appsubmit_profiles')){assert.match(sql,/FOR UPDATE/);return [[profile]];}
  if(sql.startsWith('UPDATE entity_records')){writes++;saved=JSON.parse(v[0]);return [{}];}
  if(sql.startsWith('UPDATE north_merchant_configs')){writes++;assert.match(sql,/version=version\+1/);return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){audits.push(v);return [{}];}
  throw Error('Unexpected test query '+sql);
 }};
 const req={user:{id:'admin-1',role:'super_admin'},ip:'127.0.0.1',body:{merchant_id:'m1',version:2,mid:'MID-1',parent_agent_id:'424242',north_agent_id:'424242',ambassador_id:'a1',appsubmit_source:'424242.2',provider_reference:'North attribution confirmation 123',confirmed:true}};
 return {db,req,row,ambassador,profile,get current(){return current},get saved(){return saved},get writes(){return writes},audits};
}
test('recording North attribution requires explicit evidence, exact saved settings and current active source',async()=>{
 const f=fixture();
 for(const change of [{confirmed:false},{provider_reference:''},{provider_reference:'bad\nreference'},{version:1},{mid:'OTHER'},{ambassador_id:'a2'},{parent_agent_id:'999'},{appsubmit_source:'424242.3'},{extra:true}])await assert.rejects(recordNorthAttribution({...f.req,body:{...f.req.body,...change}},f.db));
 assert.equal(f.writes,0);
 f.row.enabled=1;await assert.rejects(recordNorthAttribution(f.req,f.db),/disabled/);f.row.enabled=0;
 f.profile.active=0;await assert.rejects(recordNorthAttribution(f.req,f.db),/active/);f.profile.active=1;
 f.ambassador.status='inactive';await assert.rejects(recordNorthAttribution(f.req,f.db));f.ambassador.status='active';
 f.row.environment='sandbox';await assert.rejects(recordNorthAttribution(f.req,f.db),/production/);f.row.environment='production';
 f.current.is_demo=true;await assert.rejects(recordNorthAttribution(f.req,f.db),/live merchant/);delete f.current.is_demo;
 const result=await recordNorthAttribution(f.req,f.db);assert.deepEqual(result,{success:true,verification_source:'administrator_recorded_north_confirmation',api_verified:false});assert.equal(f.writes,2);assert.equal(f.audits.length,1);assert.equal(f.audits[0][1],'north.merchant_attribution.confirmed');assert.equal(f.saved.north_referral_assignment.provider_verified,false);assert.equal(northAttributionStatus(f.saved,config).verified,true);assert.ok(!JSON.stringify(f.saved).includes('opaque'));
});
test('North attribution cannot be recorded by merchant, preview, demo or impersonation sessions',async()=>{
 const f=fixture();
 for(const role of ['merchant_owner','merchant_admin','ambassador','admin'])await assert.rejects(recordNorthAttribution({...f.req,user:{id:'user',role}},f.db),e=>e.status===403);
 for(const change of [{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{user:{...f.req.user,is_impersonating:true}},{user:{...f.req.user,profile:{is_demo:true}}}])await assert.rejects(recordNorthAttribution({...f.req,...change},f.db),e=>e.status===403);
 assert.equal(f.writes,0);
});
