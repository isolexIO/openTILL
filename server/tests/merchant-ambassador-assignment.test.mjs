// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createMerchantAmbassadorAssignment, currentAmbassador} from '../merchant-ambassador-assignment.js';

const admin = {id:'admin1',role:'super_admin',status:'active',profile:{}};
const request = (body, extra={}) => ({user:admin,ip:'127.0.0.1',body,...extra});
function fixture(overrides={}) {
  let state = {
    user:structuredClone(admin),
    merchant:{id:'m1',business_name:'Merchant',status:'active',settings:{solana_pay:{enabled:true}},user_id:'owner1'},
    ambassadors:[{id:'a1',name:'First',status:'active',legacy_dealer_id:'dealer-legacy'},{id:'a2',name:'Second',status:'active'}],
    config:null,boarding:null,payment:null,cardApplication:null,audits:[],
    history:{commissions:[{ambassador_id:'a1',amount:25}],payouts:[{ambassador_id:'a1',amount:10}],signup_referral:{referrer_id:'a1'}},
    ...structuredClone(overrides)
  };
  let snapshot, failAuditAt=0, auditCalls=0, commits=0, rollbacks=0;
  const queries=[];
  const connection = {
    beginTransaction:async()=>{snapshot=structuredClone(state);},
    commit:async()=>{commits++;},rollback:async()=>{state=snapshot;rollbacks++;},release(){},
    async query(sql, values=[]) {
      queries.push({sql,values});
      if(sql.startsWith('SELECT id,role,status,profile FROM users'))return [[state.user].filter(Boolean)];
      if(sql.startsWith('SELECT id,record_json FROM entity_records WHERE entity_name=?')) {
        const record=values[0]==='Merchant' ? (state.merchant?.id===values[1]?state.merchant:null) : state.ambassadors.find(a=>a.id===values[1]);
        return [record?[{id:record.id,record_json:JSON.stringify(record)}]:[]];
      }
      if(sql==="SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador'")return [state.ambassadors.map(a=>({id:a.id,record_json:JSON.stringify(a)}))];
      if(sql.includes('FROM north_merchant_configs'))return [[state.config].filter(Boolean)];
      if(sql.includes('FROM north_boarding_applications'))return [[state.boarding].filter(Boolean)];
      if(sql.includes('FROM north_payment_attempts'))return [[state.payment].filter(Boolean)];
      if(sql.includes('FROM card_processing_applications'))return [[state.cardApplication].filter(Boolean)];
      if(sql.startsWith('UPDATE north_merchant_configs')) {
        if(state.config?.version!==values[2])return [{affectedRows:0}];
        state.config={...state.config,onboarding_status:'not_started',onboarding_url:null,requested_at:null,version:state.config.version+1,updated_by:values[0]};
        return [{affectedRows:1}];
      }
      if(sql.startsWith('UPDATE entity_records')) {assert.equal(values[1],'Merchant');assert.equal(values[2],state.merchant.id);state.merchant=JSON.parse(values[0]);return [{affectedRows:1}];}
      if(sql.startsWith('INSERT INTO audit_logs')) {auditCalls++;if(failAuditAt===auditCalls)throw Error('audit unavailable');state.audits.push({actor:values[0],action:values[1],entity:values[2],id:values[3],details:JSON.parse(values[5])});return [{affectedRows:1}];}
      throw Error('Unexpected SQL: '+sql);
    }
  };
  const db={getConnection:async()=>connection};
  return {service:createMerchantAmbassadorAssignment({db,legacyConfig:async()=>overrides.legacyConfig||null}),get state(){return state;},queries,failAudit:(at=1)=>{failAuditAt=at;},get commits(){return commits;},get rollbacks(){return rollbacks;}};
}

test('context resolves a legacy Dealer alias and returns only eligible minimal targets',async()=>{
  const f=fixture({merchant:{id:'m1',dealer_id:'dealer-legacy'},ambassadors:[{id:'a1',legacy_dealer_id:'dealer-legacy',name:'Legacy',status:'active',owner_email:'private@example.test'},{id:'pending',status:'pending'},{id:'demo',status:'active',is_demo:true},{id:'deleted',status:'active',is_deleted:true}]});
  const result=await f.service.read(request({merchant_id:'m1'}));
  assert.deepEqual(result.assignment,{ambassador_id:'a1',dealer_id:'dealer-legacy',version:0});
  assert.deepEqual(result.ambassadors,[{id:'a1',name:'Legacy'}]);
  assert.equal(result.locked,false);assert.equal(f.state.audits.length,0);
});

test('assigns both canonical IDs, locks actors and records, audits atomically and preserves history and ownership',async()=>{
  const f=fixture(),before=structuredClone(f.state),result=await f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0}));
  assert.deepEqual(result,{success:true,changed:true,assignment:{ambassador_id:'a1',dealer_id:'a1',version:1}});
  assert.equal(f.state.merchant.ambassador_id,'a1');assert.equal(f.state.merchant.dealer_id,'a1');
  assert.deepEqual(f.state.merchant.settings,before.merchant.settings);assert.equal(f.state.merchant.user_id,before.merchant.user_id);
  assert.deepEqual(f.state.user,before.user);assert.deepEqual(f.state.ambassadors,before.ambassadors);assert.deepEqual(f.state.history,before.history);
  assert.equal(f.state.audits[0].action,'merchant.ambassador.assigned');assert.equal(f.state.audits[0].actor,'admin1');
  assert.deepEqual(f.state.audits[0].details.before,{ambassador_id:null,dealer_id:null,version:0});
  assert.equal(f.state.audits[0].details.historical_financial_records_changed,false);
  for(const q of f.queries.filter(q=>q.sql.startsWith('SELECT')&&!q.sql.includes("entity_name='Ambassador'")))assert.match(q.sql,/FOR UPDATE$/);
  assert.equal(f.commits,1);
});

test('reassignment resolves old legacy mapping and only changes future relationship',async()=>{
  const f=fixture({merchant:{id:'m1',ambassador_id:'a1',dealer_id:'dealer-legacy'}});
  await f.service.assign(request({merchant_id:'m1',ambassador_id:'a2',version:0}));
  assert.equal(f.state.merchant.ambassador_id,'a2');assert.equal(f.state.merchant.dealer_id,'a2');
  assert.equal(f.state.history.signup_referral.referrer_id,'a1');assert.equal(f.state.history.commissions[0].ambassador_id,'a1');
});

test('same canonical ambassador is idempotent and preserves a protected legacy North snapshot exactly',async()=>{
  const merchant={id:'m1',ambassador_id:'a1',dealer_id:'dealer-legacy',north_referral_assignment:{ambassador_id:'a1',manual_confirmation:{confirmed_by:'admin1'}}};
  const f=fixture({merchant}),result=await f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0}));
  assert.equal(result.changed,false);assert.deepEqual(f.state.merchant,merchant);assert.equal(f.state.audits.length,0);
});

test('unconfigured demo merchants can be assigned by a real Super Admin',async()=>{
  const f=fixture({merchant:{id:'m1',status:'active',is_demo:true,demo_session_id:'demo1'}});
  assert.equal((await f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0}))).changed,true);
  assert.equal(f.state.merchant.is_demo,true);
});

test('rejects unauthorized roles, preview/demo contexts and freshly revoked admin roles',async()=>{
  for(const role of ['admin','ambassador','merchant_owner','merchant_admin','employee']) {
    const f=fixture();await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0},{user:{...admin,role}})),e=>e.status===403);assert.equal(f.queries.length,0);
  }
  for(const extra of [{actor:{id:'admin1'}},{merchantPreview:true},{merchantContext:{mode:'full'}},{demoSession:true},{user:{...admin,is_impersonating:true}},{user:{...admin,demo_session:true}},{user:{...admin,profile:{is_demo:true}}}]) {
    const f=fixture();await assert.rejects(f.service.read(request({merchant_id:'m1'},extra)),e=>e.status===403);assert.equal(f.queries.length,0);
  }
  for(const user of [{...admin,role:'merchant_owner'},{...admin,status:'suspended'},null]) {
    const f=fixture({user});await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0})),e=>[401,403].includes(e.status));assert.equal(f.rollbacks,1);assert.equal(f.state.audits.length,0);
  }
});

test('stale assignments do not overwrite another administrator change',async()=>{
  const f=fixture();await f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0}));
  await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a2',version:0})),e=>e.code==='MERCHANT_ASSIGNMENT_STALE');
  assert.equal(f.state.merchant.ambassador_id,'a1');assert.equal(f.state.audits.length,1);
});

test('unknown, inactive, pending, demo, deleted and ambiguous target profiles cannot receive merchants',async()=>{
  for(const target of [null,{id:'a1',status:'pending'},{id:'a1',status:'inactive'},{id:'a1',status:'active',is_demo:true},{id:'a1',status:'active',demo_session_id:'s1'},{id:'a1',status:'active',is_deleted:true}]) {
    const f=fixture({ambassadors:target?[target]:[]});await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0})),e=>e.code==='AMBASSADOR_NOT_ELIGIBLE');assert.equal(f.state.merchant.ambassador_id,undefined);
  }
  const f=fixture({ambassadors:[{id:'a1',status:'active'},{id:'a2',status:'active',legacy_dealer_id:'a1'}]});
  await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0})),e=>e.code==='AMBASSADOR_NOT_ELIGIBLE');
});

test('conflicting legacy relationship fails closed without guessing a new owner',async()=>{
  const f=fixture({merchant:{id:'m1',ambassador_id:'a1',dealer_id:'a2'}});
  assert.equal((await f.service.read(request({merchant_id:'m1'}))).locked,true);
  await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a2',version:0})),e=>e.code==='MERCHANT_ASSIGNMENT_RECONCILIATION');
  assert.equal(currentAmbassador({dealer_id:'missing'},f.state.ambassadors).conflict,true);
});

test('North bindings, sandbox and live configurations, boarding and payment histories require reconciliation',async()=>{
  const cases=[
    {merchant:{id:'m1',north_referral_assignment:{ambassador_id:'a1'}}},
    {config:{merchant_mid:'123',environment:'production'}},
    {config:{checkout_id:'sandbox-checkout',environment:'sandbox'}},
    {config:{onboarding_status:'requested'}},
    {config:{approval_reference:'existing-approval'}},
    {legacyConfig:{mid:'123'}},
    {legacyConfig:{approvalReference:'existing-approval'}},
    {boarding:{id:'app1'}},{payment:{id:'attempt1'}},{cardApplication:{id:'card-app1'}}
  ];
  for(const override of cases) {
    const f=fixture(override),before=structuredClone(f.state);
    const context=await f.service.read(request({merchant_id:'m1'}));assert.equal(context.locked,true);assert.ok(context.reason.includes('Reconcile'));
    await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a2',version:0})),e=>e.code==='MERCHANT_ASSIGNMENT_RECONCILIATION');
    assert.deepEqual(f.state,before);
  }
});

test('audit failure rolls back the merchant relationship and assignment version',async()=>{
  const f=fixture(),before=structuredClone(f.state);f.failAudit();
  await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0})),/audit unavailable/);
  assert.deepEqual(f.state,before);assert.equal(f.commits,0);assert.equal(f.rollbacks,1);
});

test('strict payload rejects forged financial attribution, invalid versions, and missing merchants',async()=>{
  for(const change of [{north_referral_assignment:{}},{dealer_id:'a2'},{version:-1},{version:'0'},{version:null},{version:0.5},{ambassador_id:''}]) {
    const f=fixture();await assert.rejects(f.service.assign(request({merchant_id:'m1',ambassador_id:'a1',version:0,...change})),e=>e.status===400);assert.equal(f.queries.length,0);
  }
  const f=fixture();await assert.rejects(f.service.assign(request({merchant_id:'other-merchant',ambassador_id:'a1',version:0})),e=>e.status===404);
  assert.equal(f.state.merchant.ambassador_id,undefined);
});

const internalRequest = () => ({
  merchant:{id:'m1',status:'active',north_referral_assignment:{ambassador_id:null,parent_agent_id:'424242',north_agent_id:'424242',provider_verified:false,recorded_at:'2026-12-02T12:00:00.000Z'}},
  config:{environment:'sandbox',enabled:0,certified:0,onboarding_status:'requested',merchant_mid:null,checkout_id:null,profile_id:null,private_key_cipher:null,approval_reference:null,onboarding_url:null,requested_at:'2026-12-02T12:00:00.000Z',version:2}
});
const resetBody = () => ({merchant_id:'m1',ambassador_id:'a1',version:0,reset_unsubmitted_north_request:true});

test('unassigned internal direct-parent North request offers an explicit reset, never an automatic one',async()=>{
  const original=internalRequest(),f=fixture(original),context=await f.service.read(request({merchant_id:'m1'}));
  assert.equal(context.locked,false);assert.equal(context.can_reset_unsubmitted_north_request,true);assert.match(context.reason,/unsubmitted internal North/);
  for(const confirmation of [undefined,false]){
    const body=resetBody();if(confirmation===undefined)delete body.reset_unsubmitted_north_request;else body.reset_unsubmitted_north_request=confirmation;
    await assert.rejects(f.service.assign(request(body)),e=>e.code==='NORTH_UNSUBMITTED_RESET_REQUIRED');
    assert.deepEqual(f.state.merchant,original.merchant);assert.deepEqual(f.state.config,original.config);assert.equal(f.state.audits.length,0);
  }
});

test('acknowledged reset audits prior intent, resets only unsubmitted setup and assigns the first ambassador',async()=>{
  const original=internalRequest(),f=fixture(original),history=structuredClone(f.state.history);
  const result=await f.service.assign(request(resetBody()));
  assert.equal(result.north_setup_reset,true);assert.match(result.message,/Restart North onboarding/);
  assert.deepEqual(result.assignment,{ambassador_id:'a1',dealer_id:'a1',version:1});
  assert.equal(Object.hasOwn(f.state.merchant,'north_referral_assignment'),false);
  assert.deepEqual(f.state.config,{...original.config,onboarding_status:'not_started',onboarding_url:null,requested_at:null,version:3,updated_by:'admin1'});
  assert.deepEqual(f.state.audits.map(a=>a.action),['north.unsubmitted_onboarding.reset_for_assignment','merchant.ambassador.assigned']);
  assert.deepEqual(f.state.audits[0].details.prior_assignment,original.merchant.north_referral_assignment);
  assert.equal(f.state.audits[0].details.prior_configuration.version,2);
  assert.equal(f.state.audits[0].details.provider_request_sent,false);
  assert.deepEqual(f.state.history,history);assert.equal(f.state.config.enabled,0);assert.equal(f.state.config.certified,0);
});

test('any provider binding, non-initial assignment, unknown snapshot evidence or legacy config prevents reset',async()=>{
  const mutations=[
    data=>{data.merchant.ambassador_id='a2';data.merchant.dealer_id='a2';},
    data=>{data.merchant.north_referral_assignment.ambassador_id='a2';},
    data=>{data.merchant.north_referral_assignment.manual_confirmation={confirmed_by:'admin1'};},
    data=>{data.merchant.north_referral_assignment.provider_verified=true;},
    data=>{data.merchant.north_referral_assignment.provider_verified='false';},
    data=>{data.merchant.north_referral_assignment.appsubmit_source='424242.1';},
    data=>{data.merchant.north_referral_assignment.appsubmit_url='https://apply.paymentshub.com/?source=424242.1';},
    data=>{data.merchant.north_referral_assignment.application_id='unknown-provider-evidence';},
    data=>{data.merchant.north_referral_assignment.parent_agent_id='different';data.merchant.north_referral_assignment.north_agent_id='different';},
    data=>{data.merchant.north_referral_assignment.north_agent_id='child-agent';},
    data=>{data.config.environment='production';},data=>{data.config.enabled=1;},data=>{data.config.certified=1;},
    data=>{data.config.enabled=null;},data=>{data.config.certified='0';},
    data=>{data.config.merchant_mid='123';},data=>{data.config.checkout_id='issued';},data=>{data.config.profile_id='issued';},
    data=>{data.config.private_key_cipher='present';},data=>{data.config.approval_reference='approved';},data=>{data.config.onboarding_status='in_review';},
    data=>{data.config.onboarding_url='https://apply.paymentshub.dev/application';},data=>{data.config.version='2';},data=>{data.config.version=0;},
    data=>{data.boarding={id:'app1'};},data=>{data.payment={id:'payment1'};},data=>{data.cardApplication={id:'processing-app1'};},
    data=>{data.legacyConfig={mid:'legacy-mid',environment:'production'};}
  ];
  for(const mutate of mutations){
    const data=internalRequest();mutate(data);const f=fixture(data),before=structuredClone(f.state);
    const context=await f.service.read(request({merchant_id:'m1'}));assert.equal(context.locked,true);assert.equal(context.can_reset_unsubmitted_north_request,false);
    await assert.rejects(f.service.assign(request(resetBody())),e=>e.code==='MERCHANT_ASSIGNMENT_RECONCILIATION');
    assert.deepEqual(f.state,before);
  }
});

test('North setup changes after read are checked again under locks and block a previously offered reset',async()=>{
  const f=fixture(internalRequest());assert.equal((await f.service.read(request({merchant_id:'m1'}))).can_reset_unsubmitted_north_request,true);
  f.state.config.profile_id='issued-after-read';
  await assert.rejects(f.service.assign(request(resetBody())),e=>e.code==='MERCHANT_ASSIGNMENT_RECONCILIATION');
  assert.equal(f.state.config.profile_id,'issued-after-read');assert.equal(f.state.merchant.ambassador_id,undefined);assert.equal(f.state.audits.length,0);
});

test('final assignment audit failure rolls back North reset, earlier audit and relationship together',async()=>{
  const f=fixture(internalRequest()),before=structuredClone(f.state);f.failAudit(2);
  await assert.rejects(f.service.assign(request(resetBody())),/audit unavailable/);
  assert.deepEqual(f.state,before);assert.equal(f.rollbacks,1);assert.equal(f.commits,0);
});

test('reset acknowledgement must be a boolean and cannot reset ordinary unbound assignments',async()=>{
  const f=fixture(internalRequest());
  await assert.rejects(f.service.assign(request({...resetBody(),reset_unsubmitted_north_request:'true'})),e=>e.status===400);
  const unbound=fixture();await assert.rejects(unbound.service.assign(request(resetBody())),e=>e.code==='MERCHANT_ASSIGNMENT_STALE');
  assert.equal(unbound.state.merchant.ambassador_id,undefined);
});
