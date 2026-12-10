import test from 'node:test';
import assert from 'node:assert/strict';
import {assertBoardingStatus, assertBoardingAdmin, assertBoardingConnection, safeNorthEnrollmentLink, canStartBoarding, canEnableBoarding, boardingSettingsPayload, boardingLinkageLabel, boardingStateLabel, boardingBusinessPayload, emptyBoardingBusiness} from './northBoardingModel.mjs';

test('boarding UI rejects another merchant response and invalid payloads', () => {
  const data = {success:true,merchant_id:'m1',application:{merchant_id:'m1'}};
  assert.equal(assertBoardingStatus(data,'m1'),data);
  assert.throws(()=>assertBoardingStatus(data,'m2'));
  assert.throws(()=>assertBoardingStatus({...data,application:{merchant_id:'m2'}},'m1'));
  assert.throws(()=>assertBoardingStatus({...data,success:false},'m1'));
  assert.throws(()=>assertBoardingAdmin({success:true,settings:{},applications:{}}));
});

test('hosted enrollment links stay on the exact North environment and reject injected URLs', () => {
  assert.equal(safeNorthEnrollmentLink('https://apply.paymentshub.com/?source=424242.1','production'),'https://apply.paymentshub.com/?source=424242.1');
  assert.equal(safeNorthEnrollmentLink('https://apply.paymentshub.dev/application/test','sandbox'),'https://apply.paymentshub.dev/application/test');
  for (const value of ['javascript:alert(1)','https://apply.paymentshub.com.attacker.test/','http://apply.paymentshub.com','https://user@apply.paymentshub.com/','https://apply.paymentshub.com:444/']) {
    assert.equal(safeNorthEnrollmentLink(value,'production'),null);
  }
  assert.equal(safeNorthEnrollmentLink('https://apply.paymentshub.com','sandbox'),null);
  assert.equal(safeNorthEnrollmentLink('https://enrollment.paymentshub.dev','production'),null);
  assert.equal(safeNorthEnrollmentLink('https://enrollment.paymentshub.dev','sandbox'),null);
  assert.equal(safeNorthEnrollmentLink('https://enrollment.paymentshub.com','production'),null);
});

test('new application needs explicit server permission, merchant consent and no outstanding application', () => {
  const data={success:true,can_start:true,application:null};
  assert.equal(canStartBoarding(data,true,false),true);
  assert.equal(canStartBoarding(data,false,true),false);
  assert.equal(canStartBoarding({...data,can_start:false},true,true),false);
  assert.equal(canStartBoarding({...data,application:{state:'create_uncertain'}},true,true),false);
  assert.equal(canStartBoarding(data,true,true,true),false);
  assert.equal(canStartBoarding(data,true,undefined),false);
});

test('live automation cannot be offered without issued credentials and verified provider contract', () => {
  const config={has_credentials:true,contract_ready:true,environment:'production',approved:true,ready:true};
  assert.equal(canEnableBoarding(config,'production'),true);
  assert.equal(canEnableBoarding({...config,approved:false},'production'),false);
  assert.equal(canEnableBoarding({...config,contract_ready:false},'production'),false);
  assert.equal(canEnableBoarding({...config,environment:'sandbox'},'production'),false);
  assert.equal(canEnableBoarding({...config,ready:false},'production'),false);
  assert.equal(canEnableBoarding({...config,environment:'sandbox',approved:false},'sandbox'),false);
  assert.equal(canEnableBoarding(undefined,'production'),false);
});

test('API diagnostics distinguish rejected authentication from an unreachable plan list', () => {
  const connection={environment:'sandbox',agent_id:'123454539',checked_at:'2026-12-03T14:00:00.000Z',authenticated:false,auth_status:403,plans_reachable:false,plans_status:null,message:'North rejected authentication.'};
  assert.equal(assertBoardingConnection({success:true,connection}),connection);
  assert.equal(assertBoardingConnection({success:true,connection:{...connection,authenticated:true,auth_status:200,plans_status:403}}).plans_reachable,false);
  assert.equal(assertBoardingConnection({success:true,connection:{...connection,authenticated:true,auth_status:200,plans_reachable:true,plans_status:200,plan_count:0}}).plan_count,0);
  for (const patch of [{environment:'live'},{agent_id:''},{agent_id:' '},{agent_id:'agent-name'},{agent_id:424242},{checked_at:'invalid'},{authenticated:'true'},{authenticated:true},{plans_reachable:true,plans_status:200},{auth_status:'403'},{plan_count:-1}]) {
    assert.throws(()=>assertBoardingConnection({success:true,connection:{...connection,...patch}}));
  }
  assert.throws(()=>assertBoardingConnection({success:false,connection}));
});

test('absent configuration preserves the diagnostic explanation without implying API access', () => {
  const connection={environment:'sandbox',agent_id:null,checked_at:'2026-12-03T14:00:00.000Z',authenticated:false,auth_status:null,plans_reachable:false,plans_status:null,message:'North boarding credentials or agent configuration are missing.'};
  assert.equal(assertBoardingConnection({success:true,connection}),connection);
  assert.equal(canEnableBoarding(connection,'sandbox'),false);
});

test('a successful access check cannot enable applications or replace provider approval', () => {
  const connection={environment:'production',agent_id:'424242',checked_at:'2026-12-03T14:00:00.000Z',authenticated:true,auth_status:200,plans_reachable:true,plans_status:200,plan_count:2,message:'API access confirmed.'};
  assertBoardingConnection({success:true,connection});
  assert.equal(canEnableBoarding(connection,'production'),false);
  assert.equal(canEnableBoarding({...connection,has_credentials:true,ready:true,approved:true},'production'),false);
  assert.equal(canStartBoarding({success:true,connection},true,true),false);
});

test('admin payload contains only approved settings and validates template and version', () => {
  const input={version:2,enabled:true,environment:'production',plan_id:'12345',approval_reference:'North ticket',merchant_mid:'spoofed',ambassador_id:'spoofed'};
  assert.deepEqual(boardingSettingsPayload(input),{version:2,enabled:true,environment:'production',plan_id:12345,approval_reference:'North ticket'});
  for (const patch of [{plan_id:'-1'},{plan_id:'1e3'},{plan_id:''},{version:NaN},{approval_reference:'a\nb'},{environment:'test'}]) assert.throws(()=>boardingSettingsPayload({...input,...patch}));
});

test('MID linkage is not presented as processing activation or residual confirmation', () => {
  assert.equal(boardingLinkageLabel({mid:'1234',local_mid_linked:false}),'Waiting for North MID verification');
  assert.equal(boardingLinkageLabel({mid:'1234',local_mid_linked:true}),'MID linked in openTILL');
  assert.equal(boardingStateLabel({state:'unknown_live'}),'Application status needs review');
});

const businessForm={businessSince:'2020-02-29',oneTimePercentage:'62.5',recurringPercentage:'37.5',hasCreditCardProcessingHistory:'false'};
const businessOptions={today:'2026-12-01'};

test('merchant business answers preserve an explicit No and send only approved fields', () => {
  assert.deepEqual(boardingBusinessPayload({...businessForm,ambassador_id:'spoofed',edgeProgramFee:9.95},businessOptions),{
    businessSince:'2020-02-29',billingModelDistribution:{oneTimePercentage:62.5,recurringPercentage:37.5},hasCreditCardProcessingHistory:false,
  });
  assert.equal(boardingBusinessPayload({...businessForm,hasCreditCardProcessingHistory:'true'},businessOptions).hasCreditCardProcessingHistory,true);
  assert.deepEqual(boardingBusinessPayload({...businessForm,oneTimePercentage:'100',recurringPercentage:'0'},businessOptions).billingModelDistribution,{oneTimePercentage:100,recurringPercentage:0});
  assert.deepEqual(boardingBusinessPayload({...businessForm,oneTimePercentage:'.000001',recurringPercentage:'099.9999990'},businessOptions).billingModelDistribution,{oneTimePercentage:0.000001,recurringPercentage:99.999999});
});

test('blank business inputs never become zero percentages or No processing history', () => {
  assert.deepEqual(emptyBoardingBusiness(),{businessSince:'',oneTimePercentage:'',recurringPercentage:'',hasCreditCardProcessingHistory:''});
  const first=emptyBoardingBusiness();first.hasCreditCardProcessingHistory='true';assert.equal(emptyBoardingBusiness().hasCreditCardProcessingHistory,'');
  for (const key of ['businessSince','oneTimePercentage','recurringPercentage','hasCreditCardProcessingHistory']) {
    for (const value of ['',null,undefined]) assert.throws(()=>boardingBusinessPayload({...businessForm,[key]:value},businessOptions));
  }
  for (const history of [false,true,0,'0','no']) assert.throws(()=>boardingBusinessPayload({...businessForm,hasCreditCardProcessingHistory:history},businessOptions));
});

test('business form blocks invalid totals, dates and numeric input before an application request', () => {
  for (const patch of [{oneTimePercentage:'60'},{oneTimePercentage:'101',recurringPercentage:'-1'},{oneTimePercentage:'  '},{oneTimePercentage:'0x64',recurringPercentage:'0'},{oneTimePercentage:'1e2',recurringPercentage:'0'},{oneTimePercentage:'100.00000000000000000001',recurringPercentage:'0'},{businessSince:'2026-12-02'},{businessSince:'2025-02-29'},{businessSince:'2020-2-29'}]) {
    assert.throws(()=>boardingBusinessPayload({...businessForm,...patch},businessOptions));
  }
});
