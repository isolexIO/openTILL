import {test} from 'node:test';
import assert from 'node:assert/strict';
import {platformChecks,verifiedRedirect,startCommerceSignup} from '../moonpay-commerce-signup.js';
import {callCommerceApi,commerceCredentials} from '../moonpay-commerce-api.js';
import {saveMoonPayCommerceConfiguration} from '../moonpay-commerce-config.js';
import {gatewaySetupProvider} from '../payment-gateway-settings.js';

const env={MOONPAY_COMMERCE_API_KEY:'platform-fixture',MOONPAY_COMMERCE_API_SECRET:'server-only-fixture',MOONPAY_COMMERCE_PLATFORM_APPROVED:'true',MOONPAY_COMMERCE_SIGNUP_ENABLED:'true'};
const redirect='https://app.hel.io/auth/external-login?token='+'z'.repeat(50);
const company='a'.repeat(24);
function fixture(){
  const state={calls:[],logs:[],enabled:1,signup:null,review:null};
  const req={user:{status:'active',role:'merchant_owner',merchant_id:'m',name:'Test Owner',id:'owner',email:'test@example.org'},
    body:{merchant_id:'m',name:'Test Owner',company:'Test Shop',email:'test@example.org',consent:true}};
  const db={getConnection:async()=>db,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},
    async query(sql,args=[]){
      if(sql.includes('FROM entity_records'))return [[{id:'m',record_json:{user_id:'owner',business_name:'Test Shop',status:'active'}}]];
      if(sql.includes('FROM card_gateway_availability'))return [[{provider:'moonpay_commerce',enabled:state.enabled}]];
      if(sql.includes('FROM moonpay_commerce_onboarding'))return [state.review?[state.review]:[]];
      if(sql.includes('FROM moonpay_commerce_configs'))return [state.config?[state.config]:[]];
      if(sql.includes('INSERT INTO moonpay_commerce_signups')){
        if(state.signup)throw Object.assign(Error('duplicate'),{code:'ER_DUP_ENTRY'});
        state.signup={merchant_id:args[0]};return [{affectedRows:1}];
      }
      if(sql.includes('UPDATE moonpay_commerce_signups')){state.signup.company_id=args[0];return [{affectedRows:1}];}
      if(sql.includes('INSERT INTO audit_logs')){state.logs.push(args);return [{}];}
      throw Error('Unexpected database action');
    }};
  const fetchImpl=async(url,init)=>{
    state.calls.push({url,init});
    return Response.json({company:{id:company},redirectUrl:redirect});
  };
  return {state,req,opts:{db,env:{...env},fetchImpl}};
}
test('assisted signup requires explicit platform credentials and gateway controls',()=>{
  assert.equal(gatewaySetupProvider('/startMoonPayCommerceSignup'),'moonpay_commerce');
  for (const patch of [{MOONPAY_COMMERCE_API_KEY:'pk_live_example'},{MOONPAY_COMMERCE_API_SECRET:'sk_test_example'},{MOONPAY_COMMERCE_PLATFORM_APPROVED:'false'},{MOONPAY_COMMERCE_SIGNUP_ENABLED:'false'}])
    assert.equal(platformChecks({...env,...patch}).assisted_signup,false);
  const info=platformChecks(env);
  assert.equal(info.assisted_signup,true);assert.equal(info.checkout_enabled,false);
  assert.ok(Object.values(info).every(v=>typeof v==='boolean'));
});
test('one consented owner signup reserves first and keeps the login URL out of storage',async()=>{
  const {req,opts,state}=fixture();
  const result=await startCommerceSignup(req,opts);
  assert.equal(result.company_id,company);assert.equal(result.redirect_url,redirect);
  const {url,init}=state.calls[0], body=JSON.parse(init.body);
  assert.equal(url.origin,'https://api.hel.io');assert.equal(url.pathname,'/v1/auth/external/sign-up');
  assert.equal(url.searchParams.get('apiKey'),env.MOONPAY_COMMERCE_API_KEY);
  assert.equal(init.headers.Authorization,'Bearer '+env.MOONPAY_COMMERCE_API_SECRET);
  assert.equal(init.redirect,'error');assert.equal(body.company.kycVerified,false);
  assert.equal(body.wallets,undefined);assert.match(body.id,/^[a-f0-9]{64}$/);
  assert.equal(state.signup.company_id,company);assert.equal(state.logs.length,2);
  assert.doesNotMatch(JSON.stringify([state.signup,state.logs]),/token=|server-only|test@example/);
  await assert.rejects(startCommerceSignup(req,opts),{status:409});assert.equal(state.calls.length,1);
});
test('no account transmission for forged identity, preview, demo, disabled setup or missing consent',async()=>{
 for(const mutate of [f=>f.req.body.consent=false,f=>f.req.body.merchant_id='other',f=>f.req.user.id='other',
 f=>f.req.user.role='super_admin',f=>f.req.actor={},f=>f.req.demoSession=true,f=>f.req.body.kycVerified=true,
 f=>f.req.body.email='other@example.org',f=>f.req.user.status='paused',f=>f.state.enabled=0,f=>f.state.review={status:'submitted'}]){
   const f=fixture();mutate(f);await assert.rejects(startCommerceSignup(f.req,f.opts));assert.equal(f.state.calls.length,0);
 }
});
test('ambiguous external signup fails closed and cannot duplicate an account',async()=>{
 const f=fixture();let calls=0;f.opts.fetchImpl=async()=>{calls++;throw Error('sensitive response');};
 for(let i=0;i<2;i++)await assert.rejects(startCommerceSignup(f.req,f.opts),e=>e.status===409&&!e.message.includes('sensitive'));
 assert.equal(calls,1);
});
test('login redirects accept only a single token on designated HTTPS Commerce domains',()=>{
 assert.equal(verifiedRedirect(redirect),redirect);
 for(const value of [redirect.replace('app.hel.io','other.invalid'),redirect+'&next=foo',redirect+'#x',redirect.replace('https','http'),redirect.replace('app.hel.io','user@app.hel.io'),redirect.replace('external-login','dashboard')])assert.equal(verifiedRedirect(value),null);
});
test('provider link rejection is actionable without disclosing credentials',async()=>{
 const config={...commerceCredentials(env),companyId:company};
 await assert.rejects(callCommerceApi(config,'/wallet/all',{},async()=>new Response(config.secret,{status:401})),e=>e.code==='COMMERCE_LINK_REQUIRED'&&!e.message.includes(config.secret));
});
test('merchant activation requires review of this exact account and destination',async()=>{
 const f=fixture(),wallet='11111111111111111111111111111111';
 f.state.config={merchant_id:'m',company_id:company,settlement_wallet:wallet,card_payments_approved:true,verified_at:new Date(),version:1};
 f.req.body={merchant_id:'m',version:1,enabled:true,preferred_card_provider:'moonpay_commerce'};
 for(const row of [null,{status:'submitted'},{status:'linked',active_company_id:company,company_id:company,settlement_wallet:'other'}]){
   f.state.review=row;await assert.rejects(saveMoonPayCommerceConfiguration(f.req,f.opts),/connection review/);
 }
});
