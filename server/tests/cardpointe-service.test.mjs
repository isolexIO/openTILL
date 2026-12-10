import test from 'node:test';
import assert from 'node:assert/strict';
import {createCardPointeService,cardPointeActor} from '../cardpointe-service.js';
import {readCardPointeConfig,publicCardPointeConfig} from '../cardpointe-config.js';

const admin={id:'admin',status:'active',role:'super_admin',profile:{}},owner={id:'owner',status:'active',role:'merchant_owner',profile:{merchant_id:'merchant-a'}};
const config={environment:'sandbox',configured:true,sales_code:'TESTSALES',allowed_sales_codes:['TESTSALES'],gateway:{site:'test',username:'private-user',password:'private-secret'}};
const privateFs={realPath:value=>value,statFile:()=>({isFile:()=>true,size:100,mode:0o100600}),platform:'linux'};
function fixture(){
 const state={user:admin,merchant:{id:'merchant-a',status:'active',ambassador_id:'ambassador-a'},row:null,calls:[],audits:[]};
 const snapshot=m=>({merchant_id:m.id,merchant_ambassador_id:m.ambassador_id||null,merchant_dealer_id:m.dealer_id||null,ambassador_id:m.ambassador_id||null});
 const store={user:async()=>state.user,merchant:async id=>state.merchant?.id===id?state.merchant:null,snapshot:async m=>snapshot(m),binding:async()=>state.row,bindings:async()=>state.row?[state.row]:[],
  transact:async work=>work(store),save:async v=>{state.row={...v,version:(state.row?.version||0)+1,binding_status:'pending_verification'};},
  checked:async(id,env,v)=>{Object.assign(state.row,v);state.row.version++;},audit:async(...v)=>state.audits.push(v)};
 const service=createCardPointeService({store,loadConfig:async env=>({...config,environment:env}),gateways:async()=>({gateways:[{id:'cardpointe',enabled:true}]}),gatewayFactory:c=>({inquireMerchant:async()=>{state.calls.push(c);return {merchid:c.merchantId};}})});
 const req=(body={},user=state.user)=>({user,body});
 const save=()=>service.saveBinding(req({merchant_id:'merchant-a',environment:'sandbox',version:0,copilot_merchant_id:'12345678',processing_mid:'123456789012',sales_code:'TESTSALES'}));
 return {state,store,service,req,save};
}
test('merchant binding preserves server referral and never activates payments',async()=>{
 const f=fixture();const result=await f.save();assert.equal(f.state.row.ambassador_id,'ambassador-a');assert.equal(result.can_process,false);assert.equal(result.bindings[0].binding_status,'pending_verification');assert.equal(f.state.calls.length,0);
});
test('binding rejects client referral, arbitrary activation and stale versions',async()=>{
 const f=fixture();await assert.rejects(f.service.saveBinding(f.req({merchant_id:'merchant-a',environment:'sandbox',version:0,sales_code:'TESTSALES',ambassador_id:'attacker'})),/Unsupported/);
 await f.save();await assert.rejects(f.save(),/changed/);
});
test('binding requires fresh super admin and rejects preview/demo flags',async()=>{
 for(const modifier of [{actor:{}},{merchantContext:{}},{merchantPreview:true},{demoSession:{}},{user:{...admin,is_impersonating:true}},{user:{...admin,profile:{is_demo:true}}}])assert.throws(()=>cardPointeActor({user:admin,...modifier},{admin:true}),/demo|preview/);
 const f=fixture();f.state.user={...admin,role:'merchant_owner',profile:{merchant_id:'merchant-a'}};
 await assert.rejects(f.service.saveBinding(f.req({merchant_id:'merchant-a',environment:'sandbox',version:0,sales_code:'TESTSALES',processing_mid:'123456'},admin)),/permissions|Super Admin/);
});
test('merchant status is isolated by current database membership',async()=>{
 const f=fixture();f.state.user=owner;await assert.rejects(f.service.status(f.req({merchant_id:'merchant-b',environment:'sandbox'})),/merchant/i);
 f.state.user={...owner,profile:{merchant_id:'merchant-b'}};await assert.rejects(f.service.status(f.req({merchant_id:'merchant-a',environment:'sandbox'},owner)),/permission/);
});
test('no demo merchant can be linked to a real provider account',async()=>{
 const f=fixture();f.state.merchant.is_demo=true;await assert.rejects(f.save(),/live merchant/);assert.equal(f.state.row,null);
});
test('binding requires allowed sales code and refuses silent account replacement',async()=>{
 const f=fixture();await assert.rejects(f.service.saveBinding(f.req({merchant_id:'merchant-a',environment:'sandbox',version:0,sales_code:'OTHER',processing_mid:'123456'})),/not in/);
 await f.save();await assert.rejects(f.service.saveBinding(f.req({merchant_id:'merchant-a',environment:'sandbox',version:1,sales_code:'TESTSALES',processing_mid:'999999',copilot_merchant_id:'12345678'})),/cannot be replaced/);
});
test('referral changes block editing and provider checks',async()=>{
 const f=fixture();await f.save();f.state.merchant.ambassador_id='ambassador-b';
 await assert.rejects(f.service.checkConnection(f.req({merchant_id:'merchant-a',environment:'sandbox'})),/Referral assignment changed/);assert.equal(f.state.calls.length,0);
 await assert.rejects(f.service.saveBinding(f.req({merchant_id:'merchant-a',environment:'sandbox',version:1,sales_code:'TESTSALES',processing_mid:'123456789012',copilot_merchant_id:'12345678'})),/Referral assignment changed/);
});
test('gateway check is explicit admin-only and does not prove ownership or activate charges',async()=>{
 const f=fixture();await f.save();const r=await f.service.checkConnection(f.req({merchant_id:'merchant-a',environment:'sandbox'}));
 assert.equal(r.connection.gateway_verified,true);assert.equal(r.connection.provider_attribution_verified,false);assert.equal(r.connection.payments_enabled,false);assert.equal(f.state.row.binding_status,'pending_verification');assert.equal(f.state.calls[0].merchantId,'123456789012');
 f.state.user=owner;await assert.rejects(f.service.checkConnection(f.req({merchant_id:'merchant-a',environment:'sandbox'})),/Super Admin/);
});
test('merchant status never leaks credentials, routing or a fabricated signing link',async()=>{
 const f=fixture();await f.save();f.state.user=owner;const r=await f.service.status(f.req({merchant_id:'merchant-a',environment:'sandbox'}));
 assert.equal(r.can_admin_configure,false);assert.equal(r.onboarding.can_start,false);assert.equal(r.onboarding.can_refresh,false);assert.equal(r.onboarding.url,null);for(const item of Object.values(r.channels))assert.equal(item.ready,false);
 assert.equal(r.routing.can_select_online,false);assert(!JSON.stringify(r).includes('private-secret'));assert(!JSON.stringify(r).includes('123456789012'));
});
test('unconfirmed CoPilot status does not issue provider writes',async()=>{
 const f=fixture();await f.save();f.state.user=owner;await assert.rejects(f.service.syncBoarding(f.req({merchant_id:'merchant-a',environment:'sandbox'})),e=>e.code==='CARDPOINTE_BOARDING_NOT_READY');assert.equal(f.state.calls.length,0);
});
test('private configuration rejects web-root paths and projects no secrets',()=>{
 assert.throws(()=>readCardPointeConfig('sandbox',{file:'/app/public/credentials.json',webRoot:'/app',readFile:()=>JSON.stringify({version:1,environments:{sandbox:config}})}),/could not be loaded/);
 const c=readCardPointeConfig('sandbox',{...privateFs,file:'/private/cardpointe.json',webRoot:'/app',readFile:()=>JSON.stringify({version:1,environments:{sandbox:config}})});
 assert.equal(publicCardPointeConfig(c).gateway.configured,true);assert(!JSON.stringify(publicCardPointeConfig(c)).includes('private-secret'));
});
test('missing private config is honest and environments are never inferred',()=>{
 assert.throws(()=>readCardPointeConfig('live'),/sandbox or production/);
 const c=readCardPointeConfig('sandbox',{...privateFs,file:'/private/missing.json',webRoot:'/app',readFile:()=>{throw Object.assign(Error('missing'),{code:'ENOENT'});}});assert.equal(c.configured,false);assert.deepEqual(c.allowed_sales_codes,[]);
});
test('configuration refuses public symlink destinations and group-readable secrets',()=>{
 const opts={...privateFs,file:'/private/cardpointe.json',webRoot:'/app',readFile:()=>JSON.stringify({version:1,environments:{sandbox:config}})};
 assert.throws(()=>readCardPointeConfig('sandbox',{...opts,realPath:value=>value.endsWith('cardpointe.json')?'/app/public/secret.json':'/app'}),/could not be loaded/);
 assert.throws(()=>readCardPointeConfig('sandbox',{...opts,statFile:()=>({isFile:()=>true,size:100,mode:0o100644})}),/could not be loaded/);
});
test('admin readiness uses each merchant credential scope rather than global presence',async()=>{
 const f=fixture();await f.save();
 const service=createCardPointeService({store:f.store,loadConfig:async()=>({...config,gateway:undefined,merchants:{'merchant-a':{gateway:config.gateway}}})});
 const r=await service.admin(f.req({environment:'sandbox'}));assert.equal(r.configuration.gateway.configured,false);assert.equal(r.bindings[0].gateway_configured,true);assert(!JSON.stringify(r).includes('private-secret'));
});
