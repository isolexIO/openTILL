import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {configuredNorthMainAgentId} from '../north-agent-config.js';
import {parseAppSubmit,appSubmitAssignment} from '../appsubmit-policy.js';
import {assignedNorthAgent} from '../merchant-referral.js';

test('North main agency must be an explicit valid deployment setting', () => {
  for (const value of [undefined, null, '', ' ', '0', '424242.1', '424242\n', '1234567890123']) {
    assert.equal(configuredNorthMainAgentId({NORTH_MAIN_AGENT_ID:value}), null);
  }
  assert.equal(configuredNorthMainAgentId({NORTH_MAIN_AGENT_ID:'424242'}), '424242');
  assert.equal(configuredNorthMainAgentId({NORTH_APPSUBMIT_ACCOUNT_ID:'424242'}), null,
    'An unrelated legacy setting must not silently bind a published instance');
  const previous = process.env.NORTH_MAIN_AGENT_ID;
  try {
    delete process.env.NORTH_MAIN_AGENT_ID;
    assert.throws(() => parseAppSubmit('424242.1'), /Configure/);
    process.env.NORTH_MAIN_AGENT_ID='424242';
    assert.equal(parseAppSubmit('424242.1').source_id, '424242.1');
    assert.throws(() => parseAppSubmit('434343.1'), /North account/);
  } finally {
    if (previous === undefined) delete process.env.NORTH_MAIN_AGENT_ID;
    else process.env.NORTH_MAIN_AGENT_ID=previous;
  }
});

test('direct onboarding and AppSubmit assignments cannot reuse another configured agency', () => {
  const previous=process.env.NORTH_MAIN_AGENT_ID;
  const program={parent_agent_id:'424242'}, ambassador={id:'fixture',status:'active'};
  const profile={ambassador_id:ambassador.id,active:true,parent_agent_id:'424242',source_id:'424242.1',apply_url:'https://apply.paymentshub.com/?source=424242.1'};
  try {
    for(const main of ['', '434343']) {
      process.env.NORTH_MAIN_AGENT_ID=main;
      assert.throws(()=>assignedNorthAgent({},null,program),{status:409});
      assert.throws(()=>appSubmitAssignment(ambassador,program,profile),{status:409});
    }
    process.env.NORTH_MAIN_AGENT_ID='424242';
    assert.equal(assignedNorthAgent({},null,program).north_agent_id,'424242');
    assert.equal(appSubmitAssignment(ambassador,program,profile).appsubmit_source,'424242.1');
  } finally {
    if(previous===undefined)delete process.env.NORTH_MAIN_AGENT_ID;
    else process.env.NORTH_MAIN_AGENT_ID=previous;
  }
});

test('published North sandbox and Builder service bindings are unavailable by default', () => {
  const env={...process.env};
  for(const key of Object.keys(env)) {
    if(key.startsWith('NORTH_DEMO_') || key.startsWith('SOCIAL_SCHEDULER_')) delete env[key];
  }
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import {NORTH_DEMO_CHECKOUT,NORTH_DEMO_PROFILE,validateDemoBinding} from './server/north-demo-policy.js';
    import {SOCIAL_SCHEDULER_CHIP_ID,SOCIAL_SCHEDULER_SUBMISSION_ID,SOCIAL_SCHEDULER_BUILDER_ID,SOCIAL_SCHEDULER_PACKAGE_SHA256,isSocialSchedulerRuntime,decorateSocialSchedulerRuntime} from './server/social-scheduler-binding.js';
    assert.equal(NORTH_DEMO_CHECKOUT,'');assert.equal(NORTH_DEMO_PROFILE,'');
    assert.throws(()=>validateDemoBinding({enabled:true,environment:'sandbox',merchant_id:'fixture',checkout_id:'',profile_id:'',credential_file:'/private/fixture.json',max_amount_cents:100}),{code:'NORTH_DEMO_NOT_CONFIGURED'});
    for(const value of [SOCIAL_SCHEDULER_CHIP_ID,SOCIAL_SCHEDULER_SUBMISSION_ID,SOCIAL_SCHEDULER_BUILDER_ID,SOCIAL_SCHEDULER_PACKAGE_SHA256]) assert.equal(value,'');
    const runtime={app:{type:'platform',sha256:''},context:{chip_id:''}};
    assert.equal(isSocialSchedulerRuntime(runtime),false);
    assert.equal(decorateSocialSchedulerRuntime(runtime),runtime);
  `],{cwd:new URL('../../',import.meta.url),env,encoding:'utf8',timeout:20000,windowsHide:true});
  assert.equal(result.status,0,result.stderr || result.error?.message);
});
