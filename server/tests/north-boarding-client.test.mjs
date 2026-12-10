// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBoardingConfig,publicBoardingConfig,createBoardingClient,parseBoardingApplication,loadBoardingConfig,checkBoardingConnection} from '../north-boarding-client.js';

// Synthetic adapter contract only. This is not a verified North sandbox response.
const raw={product:'merchant_boarding',environment:'sandbox',agent_id:'424242',enabled:true,sandbox_authorized:true,
  approval_reference:'test-only',client_id:'synthetic-client',client_secret:'synthetic-secret',origin:'synthetic-origin',
  response_contract:{verified:true,reference:'synthetic-contract-for-unit-tests-only',fields:{externalKey:'key',agent:'agency',applicationStatus:'state',underwritingStatus:'review',mid:'mid',merchantSigned:'signed',readyForMerchant:'sendReady',readyForUnderwriting:'submitReady',enrollmentUrl:'url'},approvedUnderwritingStatuses:['Approved'],validationReadyPath:'data.valid'},
  submission_contract:{verified:true,reference:'synthetic-submission-contract-only',businessPath:'business',pricingFields:{isFlatRatePricing:'flat',edgeProgramFee:'fees.edge'},equipmentItemsPath:'items',equipmentTypePath:'kind',terminalEquipmentTypes:['terminal'],nonTerminalEquipmentTypes:['accessory'],equipmentFields:{isEdgeProgramEnabled:'edge',isCashDiscountProgramEnabled:'discount'}}};
const business=()=>({businessSince:'2020-01-01',billingModelDistribution:{oneTimePercentage:100,recurringPercentage:0},hasCreditCardProcessingHistory:false});
const config=()=>validateBoardingConfig(structuredClone(raw));
const envelope=(overrides={})=>({success:true,data:{key:'ot123',agency:424242,state:'complete',review:'Approved',mid:'000012345',signed:true,sendReady:true,submitReady:true,...overrides}});
const response=(body,status=200)=>({ok:status>=200&&status<300,status,text:async()=>JSON.stringify(body)});

test('boarding credentials alone never enable automation; official approval and verified contract are required',()=>{
  for(const change of [{response_contract:null},{submission_contract:null},{sandbox_authorized:false},{approval_reference:''},{enabled:false},{client_secret:''},{environment:'bad'}])assert.equal(publicBoardingConfig(validateBoardingConfig({...raw,...change})).ready,false);
  assert.equal(publicBoardingConfig(config()).ready,true);
  assert.equal(publicBoardingConfig(validateBoardingConfig({...raw,environment:'production'})).ready,false);
  assert.equal(publicBoardingConfig(validateBoardingConfig({...raw,environment:'production',production_approved:true,agent_id:'111'})).ready,false);
  assert.equal(config().appsubmitSupported,false);
  const safe=JSON.stringify(publicBoardingConfig(config()));
  for(const key of ['synthetic-client','synthetic-secret','synthetic-origin','synthetic-contract'])assert.equal(safe.includes(key),false);
});
test('missing private boarding configuration returns a safe disabled status',async()=>{
  const c=await loadBoardingConfig({file:'this-private-config-does-not-exist.json'});
  assert.equal(publicBoardingConfig(c).ready,false);assert.equal(c.reason.includes('this-private'),false);
});
test('response contracts reject prototype paths and unconfirmed status mappings',()=>{
  for(const key of ['__proto__.x','constructor.x','a.prototype','a[0]','']){
    const r=structuredClone(raw);r.response_contract.fields.mid=key;assert.equal(validateBoardingConfig(r).contractReady,false);
  }
  const r=structuredClone(raw);r.response_contract.approvedUnderwritingStatuses=[];assert.equal(validateBoardingConfig(r).contractReady,false);
});
test('MID parsing preserves leading zeros and rejects wrong keys, agency, malformed envelope and numeric MID',()=>{
  const c=config();assert.equal(parseBoardingApplication(envelope(),c,{externalKey:'ot123'}).mid,'000012345');
  for(const body of [envelope({key:'other'}),envelope({agency:999}),envelope({mid:12345}),envelope({review:null}),{...envelope(),success:false}])assert.throws(()=>parseBoardingApplication(body,c,{externalKey:'ot123'}));
  assert.equal(parseBoardingApplication(envelope({review:'Pending Submission',signed:'true',submitReady:1}),c,{externalKey:'ot123'}).merchantSigned,false);
  assert.equal(parseBoardingApplication(envelope({review:'Pending Submission'}),c,{externalKey:'ot123'}).approved,false);
});
test('enrollment links cannot switch environment or redirect a merchant to another site',()=>{
  const c=config();for(const url of ['https://evil.example','https://apply.paymentshub.com/x','http://apply.paymentshub.dev/x','https://user:pass@apply.paymentshub.dev/x'])assert.throws(()=>parseBoardingApplication(envelope({url}),c,{externalKey:'ot123'}));
  assert.equal(parseBoardingApplication(envelope({url:'https://apply.paymentshub.dev/hosted'}),c,{externalKey:'ot123'}).enrollmentUrl,'https://apply.paymentshub.dev/hosted');
});
test('approved MID requires independent provider MID lookup bound to same application and agency',async()=>{
  const calls=[];const client=createBoardingClient(config(),{transport:async(url,o)=>{
    calls.push([url,o.method]);assert.equal(o.redirect,'error');
    if(url.includes('/oauth/token'))return response({access_token:'synthetic-token'});
    return response(envelope());
  }});
  const a=await client.getApplication('ot123');assert.equal(a.bindingVerified,true);
  assert.ok(calls.some(([url])=>url==='https://boarding-api.paymentshub.dev/enroll/application/mid/000012345'));
  assert.equal(calls.some(([url])=>url.includes('paymentshub.com')),false);
  const bad=createBoardingClient(config(),{transport:async url=>response(url.includes('/oauth/token')?{access_token:'synthetic-token'}:url.includes('/mid/')?envelope({key:'other'}):envelope())});
  await assert.rejects(bad.getApplication('ot123'),e=>e.code==='NORTH_BOARDING_BINDING');
});
test('creation sends new business fields without inventing pricing; rejects AppSubmit suffixes as agent/source mappings',async()=>{
  let body;const c=createBoardingClient(config(),{transport:async(url,o)=>{
    if(url.includes('/oauth/token'))return response({access_token:'synthetic-token'});
    assert.equal(url,'https://boarding-api.paymentshub.dev/enroll/application');body=JSON.parse(o.body);return response({success:true});
  }});
  const input={externalKey:'ot123',agent:'424242',planId:123,applicationName:'Synthetic merchant',contact:{firstName:'Test',lastName:'Merchant',email:'test@example.com'},business:{...business(),yearsInBusiness:6,extra:'not forwarded'}};
  await c.createApplication(input);assert.deepEqual(Object.keys(body).sort(),['agent','applicationName','business','externalKey','plan','principals']);
  assert.equal(body.plan.planId,123);assert.equal(body.agent,424242);
  assert.deepEqual(body.business,business());assert.deepEqual(body.plan,{planId:123});
  await assert.rejects(c.createApplication({...input,business:undefined}),e=>e.code==='NORTH_BOARDING_BUSINESS_DATE');
  await assert.rejects(c.createApplication({...input,appsubmitSource:'424242.1'}));
  await assert.rejects(c.createApplication({...input,agent:'424242.1'}));
  await assert.rejects(c.createApplication({...input,externalKey:'../../other'}));
});
test('OAuth rejection does not attempt application creation and never leaks provider text',async()=>{
  let calls=0;const client=createBoardingClient(config(),{transport:async()=>{calls++;return response({secret:'synthetic-secret'},403);}});
  await assert.rejects(client.createApplication({externalKey:'ot123',agent:'424242',planId:123,applicationName:'Test',business:business()}),e=>e.providerStatus===403&&e.uncertain===false&&!e.message.includes('synthetic-secret'));
  assert.equal(calls,1);
});
test('uncertain writes are identified while network errors and raw application data are not exposed',async()=>{
  const c=createBoardingClient(config(),{transport:async url=>{if(url.includes('/oauth/token'))return response({access_token:'synthetic-token'});if(url.includes('/merchant/validate/'))return response({});throw Error('synthetic-secret with bank details');}});
  await assert.rejects(c.sendApplication('ot123'),e=>e.uncertain===true&&!e.message.includes('synthetic'));
  await assert.rejects(c.getApplication('ot123'),e=>e.uncertain===false);
});

test('read-only connection check works with disabled, unapproved and unmapped credentials without changing config',async()=>{
  const input={...raw,enabled:false,sandbox_authorized:false,response_contract:null,submission_contract:null};
  const before=structuredClone(input),calls=[];
  const result=await checkBoardingConnection(input,{now:()=>new Date('2026-12-03T00:00:00Z'),transport:async(url,options)=>{
    calls.push({url,options});assert.equal(options.redirect,'error');
    assert.equal(options.headers['n-partner-identity-origin'],'synthetic-origin');
    if(url.endsWith('/oauth/token'))return response({access_token:'synthetic-token'});
    assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer synthetic-token');
    return response({success:true,data:{unconfirmedShape:[{private:'never shown'}]}});
  }});
  assert.equal(result.authenticated,true);assert.equal(result.auth_status,200);assert.equal(result.plans_reachable,true);assert.equal(result.plans_status,200);
  assert.equal(calls.length,2);assert.equal(calls[1].url,'https://boarding-api.paymentshub.dev/enroll/plan/list-all-by-agent/424242');
  assert.equal(result.checked_at,'2026-12-03T00:00:00.000Z');assert.deepEqual(input,before);
  for(const secret of ['synthetic-client','synthetic-secret','synthetic-origin','synthetic-token','never shown'])assert.equal(JSON.stringify(result).includes(secret),false);
  assert.equal('plan_count' in result,false);assert.equal(publicBoardingConfig(validateBoardingConfig(input)).ready,false);
});

test('connection diagnostic reports auth 403 without reading rejected body or making other calls',async()=>{
  let count=0;const result=await checkBoardingConnection(config(),{transport:async()=>{count++;return {ok:false,status:403,text:async()=>{throw Error('must not read');}};}});
  assert.equal(count,1);assert.equal(result.auth_status,403);assert.equal(result.authenticated,false);assert.equal(result.plans_status,null);assert.equal(result.plans_reachable,false);
});

test('connection check distinguishes valid authentication from rejected agent plan access',async()=>{
  const result=await checkBoardingConnection(config(),{transport:async url=>url.includes('/oauth/token')?response({access_token:'test-token'}):response({secret:'must not return'},403)});
  assert.equal(result.authenticated,true);assert.equal(result.plans_reachable,false);assert.equal(result.plans_status,403);assert.match(result.message,/affiliation/);
  assert.equal(JSON.stringify(result).includes('must not return'),false);
});

test('connection diagnostics safely reject absent credentials, bad tokens, invalid JSON and transport failures',async()=>{
  let calls=0;const missing=await checkBoardingConnection(null,{transport:async()=>{calls++;throw Error('not expected');}});
  assert.equal(calls,0);assert.equal(missing.auth_status,null);
  for(const transport of [async()=>response({access_token:'bad\nheader'}),async()=>({ok:true,status:200,text:async()=>'<html>wrong service</html>'}),async()=>{throw Error('synthetic-secret');}]){
    const result=await checkBoardingConnection(config(),{transport});assert.equal(result.authenticated,false);assert.equal(result.plans_reachable,false);assert.equal(JSON.stringify(result).includes('synthetic-secret'),false);
  }
});

test('connection diagnostics do not treat provider-declared failure or invalid plan JSON as reachable',async()=>{
  for(const plan of [response({success:false}),response(null),{ok:true,status:200,text:async()=>'<html>login</html>'}]){
    const result=await checkBoardingConnection(config(),{transport:async url=>url.includes('/oauth/token')?response({access_token:'test-token'}):plan});
    assert.equal(result.authenticated,true);assert.equal(result.plans_reachable,false);
  }
});

test('merchant email uses documented read-only validation before dispatch, with no invented response fields',async()=>{
  const calls=[];const client=createBoardingClient(config(),{transport:async(url,options)=>{
    calls.push([url,options.method]);
    if(url.endsWith('/oauth/token'))return response({access_token:'synthetic-token'});
    if(url.includes('/merchant/validate/'))return {ok:true,status:200,text:async()=>{throw Error('HTTP status is documented readiness');}};
    return response({success:true});
  }});
  await client.sendApplication('ot123');
  assert.deepEqual(calls.filter(([url])=>!url.endsWith('/oauth/token')),[[
    'https://boarding-api.paymentshub.dev/enroll/application/merchant/validate/key/ot123','GET'],[
    'https://boarding-api.paymentshub.dev/enroll/application/merchant/send/key/ot123','PUT']]);
});

test('merchant validation rejection never sends and is distinguished from ambiguous dispatched email',async()=>{
  for(const status of [403,404,422,500]){
    const calls=[];const client=createBoardingClient(config(),{transport:async(url,options)=>{
      calls.push(options.method);return url.includes('/oauth/token')?response({access_token:'synthetic-token'}):response({secret:'never shown'},status);
    }});
    await assert.rejects(client.sendApplication('ot123'),error=>error.sendNotDispatched===true&&error.uncertain===false&&error.providerStatus===status&&(status!==422||error.code==='NORTH_BOARDING_MERCHANT_NOT_READY'));
    assert.equal(calls.includes('PUT'),false);
  }
});

function submissionFixture({application={},pricing={flat:true,fees:{edge:9.95}},equipment={items:[{kind:'terminal',edge:true,discount:true}]},providerReady=true,failPut=false,allowedAgents}={}){
  const calls=[];
  const c=config();if(allowedAgents)c.allowedAgents=allowedAgents;
  const client=createBoardingClient(c,{today:()=> '2026-12-01',transport:async(url,options)=>{
    calls.push({url,method:options.method,body:options.body});
    if(url.includes('/oauth/token'))return response({access_token:'synthetic-token'});
    if(url.endsWith('/enroll/application/key/ot123'))return response(envelope({mid:null,review:'Pending Submission',business:business(),...application}));
    if(url.endsWith('/pricing/key/ot123'))return response({success:true,data:pricing});
    if(url.endsWith('/equipment/key/ot123'))return response({success:true,data:equipment});
    if(url.endsWith('/validate/ot123'))return response({success:true,data:{valid:providerReady}});
    if(url.endsWith('/submit/ot123')){if(failPut)throw Error('synthetic sensitive provider failure');return response({success:true});}
    throw Error('Unexpected test endpoint');
  }});
  return {client,calls};
}

test('new provider response mappings must be verified and use safe paths',()=>{
  for(const change of [{verified:false},{businessPath:'constructor.value'},{equipmentItemsPath:'items[0]'},{pricingFields:{isFlatRatePricing:'flat',edgeProgramFee:null}},{equipmentFields:{isEdgeProgramEnabled:'edge'}},{equipmentTypePath:null},{equipmentTypePath:'constructor.kind'},{terminalEquipmentTypes:[]},{terminalEquipmentTypes:['terminal','terminal']},{terminalEquipmentTypes:[{}]},{nonTerminalEquipmentTypes:null},{nonTerminalEquipmentTypes:['terminal']}]){
    const c=validateBoardingConfig({...raw,submission_contract:{...raw.submission_contract,...change}});
    assert.equal(c.submissionContractReady,false);assert.equal(publicBoardingConfig(c).ready,false);
  }
  assert.equal(validateBoardingConfig({...raw,submission_contract:{...raw.submission_contract,equipmentItemsPath:'$'}}).submissionContractReady,true);
});

test('submission validation reads effective North business, pricing and equipment without modifying fees',async()=>{
  const {client,calls}=submissionFixture();
  assert.deepEqual(await client.validateApplication('ot123'),{success:true,readyForUnderwriting:true,issues:[]});
  for(const path of ['/enroll/application/key/ot123','/enroll/application/pricing/key/ot123','/enroll/application/equipment/key/ot123','/enroll/application/validate/ot123'])assert.ok(calls.some(c=>c.url.endsWith(path)&&c.method==='GET'));
  assert.equal(calls.some(c=>!c.url.includes('/oauth/token')&&c.method!=='GET'),false);
});

test('invalid effective business, ambiguous equipment and incorrect fee stop submission with safe codes',async()=>{
  const cases=[
    [{application:{business:{...business(),businessSince:'2026-12-02'}}},'NORTH_BOARDING_BUSINESS_DATE'],
    [{application:{business:{...business(),billingModelDistribution:{oneTimePercentage:50,recurringPercentage:49}}}},'NORTH_BOARDING_BILLING_DISTRIBUTION'],
    [{application:{business:{...business(),hasCreditCardProcessingHistory:null}}},'NORTH_BOARDING_PROCESSING_HISTORY'],
    [{pricing:{flat:true,fees:{edge:0}}},'NORTH_BOARDING_EDGE_FEE'],
    [{pricing:{flat:'true',fees:{edge:9.95}}},'NORTH_BOARDING_PRICING_UNVERIFIED'],
    [{equipment:{items:[{kind:'terminal',edge:true}] }},'NORTH_BOARDING_PRICING_UNVERIFIED'],
    [{equipment:{items:[{edge:true,discount:true}] }},'NORTH_BOARDING_PRICING_UNVERIFIED'],
    [{equipment:{items:[{kind:'unknown',edge:true,discount:true}] }},'NORTH_BOARDING_PRICING_UNVERIFIED'],
    [{application:{signed:false}},'NORTH_BOARDING_APPLICATION_NOT_READY'],
    [{application:{review:'Approved',mid:'000123'}},'NORTH_BOARDING_APPLICATION_NOT_READY'],
    [{providerReady:false},'NORTH_BOARDING_APPLICATION_NOT_READY'],
  ];
  for(const [options,code] of cases){
    const {client,calls}=submissionFixture(options);
    assert.deepEqual(await client.validateApplication('ot123'),{success:true,readyForUnderwriting:false,issues:[code]});
    await assert.rejects(client.submitApplication('ot123',{expectedAgent:'424242'}),e=>e.status===422&&e.code===code&&e.submissionNotDispatched===true&&e.uncertain===false);
    assert.equal(calls.some(c=>c.method==='PUT'||c.method==='PATCH'),false);
  }
});

test('final submit rechecks requirements and never labels a dispatched PUT safe to retry',async()=>{
  const good=submissionFixture();await good.client.submitApplication('ot123',{expectedAgent:'424242'});
  const put=good.calls.findIndex(c=>c.method==='PUT');assert.ok(put>0);assert.ok(good.calls.slice(0,put).some(c=>c.url.endsWith('/validate/ot123')));
  const uncertain=submissionFixture({failPut:true});await assert.rejects(uncertain.client.submitApplication('ot123',{expectedAgent:'424242'}),e=>e.uncertain===true&&e.submissionNotDispatched!==true&&!e.message.includes('synthetic'));
  const wrong=submissionFixture({application:{agency:999}});await assert.rejects(wrong.client.submitApplication('ot123',{expectedAgent:'424242'}),e=>e.code==='NORTH_BOARDING_BINDING'&&e.submissionNotDispatched!==true);
});

test('final submission binds to the reserved agent even when North allows another agent',async()=>{
  const application={agency:424242},f=submissionFixture({application,allowedAgents:['424242','999']});
  assert.equal((await f.client.validateApplication('ot123',{expectedAgent:'424242'})).readyForUnderwriting,true);
  application.agency=999;
  await assert.rejects(f.client.submitApplication('ot123',{expectedAgent:'424242'}),e=>e.code==='NORTH_BOARDING_BINDING');
  await assert.rejects(f.client.submitApplication('ot123'),e=>e.code==='NORTH_BOARDING_BINDING');
  assert.equal(f.calls.some(c=>c.method==='PUT'),false);
});

test('Edge fee is not required for a confirmed combination missing any condition',async()=>{
  for(const options of [{pricing:{flat:false}},{equipment:{items:[{kind:'terminal',edge:false,discount:true}]},pricing:{flat:true}},{equipment:{items:[{kind:'terminal',edge:true,discount:false}]},pricing:{flat:true}}]){
    const {client,calls}=submissionFixture(options);assert.equal((await client.validateApplication('ot123')).readyForUnderwriting,true);
    assert.equal(calls.some(c=>c.method==='PATCH'||c.method==='PUT'),false);
  }
});

test('only verified terminal cash discount triggers the fee; Edge can be enabled on other equipment',async()=>{
  for(const discount of [undefined,null,true,false]){
    const f=submissionFixture({pricing:{flat:true},equipment:{items:[{kind:'accessory',edge:true,discount},{kind:'terminal',edge:false,discount:false}]}});
    assert.equal((await f.client.validateApplication('ot123')).readyForUnderwriting,true);
    assert.equal(f.calls.some(call=>call.method==='PUT'),false);
  }
  const required=submissionFixture({pricing:{flat:true},equipment:{items:[{kind:'accessory',edge:true},{kind:'terminal',edge:false,discount:true}]}});
  assert.deepEqual(await required.client.validateApplication('ot123'),{success:true,readyForUnderwriting:false,issues:['NORTH_BOARDING_EDGE_FEE']});
});
