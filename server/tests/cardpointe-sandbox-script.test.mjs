import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCardPointeSandboxArgs,runCardPointeSandboxCheck} from '../scripts/check-cardpointe-sandbox.mjs';

const id='11111111-1111-4111-8111-111111111111';
const snapshot={merchant_id:id,merchant_ambassador_id:'amb-1',merchant_dealer_id:null,ambassador_id:'amb-1'};
function fixture(){
  const state={requests:0,queries:[],binding:{merchant_id:id,environment:'sandbox',processing_mid:'123456789012',sales_code:'TEST',referral_snapshot:snapshot},config:{environment:'sandbox',configured:true,sales_code:'TEST',allowed_sales_codes:['TEST'],gateway:{site:'fts',username:'private-user',password:'private-password'}},result:{merchid:'123456789012',enabled:true}};
  const store={merchant:async key=>{state.queries.push(['merchant',key]);return{id:key};},binding:async(key,environment)=>{state.queries.push(['binding',key,environment]);return state.binding;},snapshot:async()=>snapshot};
  const options={store,loadConfig:async env=>{assert.equal(env,'sandbox');return state.config;},gatewayFactory:config=>{assert.equal(config.environment,'sandbox');assert.equal(config.merchantId,state.binding.processing_mid);return{inquireMerchant:async()=>{state.requests++;if(state.error)throw state.error;return state.result;}};}};
  return {state,options};
}
test('CLI accepts only a local merchant UUID and optional read-only gateway flag',()=>{
  assert.deepEqual(parseCardPointeSandboxArgs(['--merchant',id]),{merchant_id:id,gateway:true});
  assert.deepEqual(parseCardPointeSandboxArgs(['--gateway','--merchant',id]),{merchant_id:id,gateway:true});
  for(const args of [[],['--merchant','123456789012'],['--merchant',id,'--environment','production'],['--merchant',id,'--token','secret'],['--merchant',id,'--auth'],['--merchant',id,'--gateway','--gateway']])assert.throws(()=>parseCardPointeSandboxArgs(args),{code:'CARDPOINTE_CHECK_USAGE'});
});
test('sandbox script reads private config and DB binding, makes only one inquiry and writes nothing',async()=>{
  const f=fixture();const report=await runCardPointeSandboxCheck({merchant_id:id,gateway:true},f.options);
  assert.equal(report.ok,true);assert.equal(report.gateway_access_verified,true);assert.equal(report.provider_attribution_verified,false);assert.equal(report.live_payments_enabled,false);assert.equal(report.mid_last4,'9012');assert.equal(f.state.requests,1);
  assert.equal(JSON.stringify(report).includes('123456789012'),false);assert.equal(JSON.stringify(report).includes('private-'),false);
});
test('missing sandbox binding, production config and changed attribution stop before provider access',async()=>{
  for(const mutate of [f=>{f.state.binding=null;},f=>{f.state.binding.environment='production';},f=>{f.state.config.environment='production';},f=>{f.state.config.allowed_sales_codes=['OTHER'];},f=>{f.state.binding.referral_snapshot={...snapshot,ambassador_id:'other'};}]){
    const f=fixture();mutate(f);const report=await runCardPointeSandboxCheck({merchant_id:id,gateway:true},f.options);assert.equal(report.ok,false);assert.equal(f.state.requests,0);assert.equal(report.provider_request_made,false);
  }
});
test('script failure reports redact arbitrary database/provider errors and credentials',async()=>{
  const f=fixture();f.state.error=Object.assign(Error('private-password'),{code:'secret-code',body:{authorization:'private-key'}});
  const report=await runCardPointeSandboxCheck({merchant_id:id,gateway:true},f.options);
  assert.equal(report.error_code,'CARDPOINTE_CHECK_FAILED');assert.equal(JSON.stringify(report).includes('private-'),false);assert.equal(JSON.stringify(report).includes('secret-code'),false);
});
test('merchant-specific sandbox credentials are selected without using another merchant override',async()=>{
  const f=fixture();f.state.config.merchants={[id]:{gateway:{site:'scoped',username:'scoped-user',password:'scoped-secret'}},other:{gateway:{site:'other',username:'other-user',password:'other-secret'}}};
  f.options.gatewayFactory=config=>{assert.equal(config.site,'scoped');assert.equal(config.username,'scoped-user');return{inquireMerchant:async()=>f.state.result};};
  assert.equal((await runCardPointeSandboxCheck({merchant_id:id,gateway:true},f.options)).ok,true);
});
