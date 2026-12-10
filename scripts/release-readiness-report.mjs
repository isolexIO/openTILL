#!/usr/bin/env node
// Local release gate: static checks always; staging probes only with explicit opt-in.
// Never prints cookies or database credentials. Writes JSON evidence locally.
import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const runId=crypto.randomUUID();
const stages=[
 ['server syntax','npm',['run','check:syntax']],
 ['security regression tests','npm',['run','test:security']],
 ['migration route discovery tests','node',['--test','migration-audit/routes.test.mjs']],
 ['backend syntax','node',['--check','server/merchant-payment-insights-routes.js']],
 ['analytics syntax','node',['--check','server/payment-case-analytics.js']],
 ['staging harness syntax','node',['--check','scripts/verify-payment-case-staging.mjs']],
 ['rollback harness syntax','node',['--check','scripts/verify-case-rollback-staging.mjs']],
 ['case workflow','node',['scripts/verify-payment-case-workflow.mjs']],
 ['case lifecycle','node',['scripts/verify-case-lifecycle.mjs']],
 ['POS acceptance static','node',['scripts/verify-pos-acceptance.mjs']],
 ['merchant operations static','node',['scripts/verify-merchant-ops.mjs']],
 ['manual acceptance gate syntax','node',['--check','scripts/verify-pos-manual-gate.mjs']]
];
const withBuild=process.env.OT_RELEASE_BUILD==='yes';
const withManual=process.env.OT_RELEASE_MANUAL_ACCEPTANCE==='yes';
const withHttp=process.env.OT_RELEASE_STAGING_HTTP==='yes';
const withRollback=process.env.OT_RELEASE_STAGING_ROLLBACK==='yes';
const withWrites=process.env.OT_CASE_TEST_WRITES==='I_UNDERSTAND_STAGING_WRITES';
const withParallel=process.env.OT_CASE_TEST_CONCURRENCY==='I_UNDERSTAND_PARALLEL_WRITES';
const evidence={schema:'openTILL-release-readiness-v1',run_id:runId,
 generated_at:new Date().toISOString(),checks:[],summary:{pass:0,fail:0,skip:0},ready:false};
function add(name,status,reason='',elapsed_ms=0){
 evidence.checks.push({name,status,reason,elapsed_ms});
 evidence.summary[status.toLowerCase()]++;
 console.log(`${status} ${name}${reason?' ('+reason+')':''}`);
}
function run(name,bin,args){
 const started=Date.now();
 const r=spawnSync(bin,args,{cwd:root,env:process.env,encoding:'utf8',timeout:120000,maxBuffer:2e6});
 // No subprocess output is written to the evidence file: it may contain
 // server details, environment values or sensitive debugging information.
 const status=r.status===0?'PASS':'FAIL';
 const reason=r.error?.code==='ETIMEDOUT'?'timeout':r.error?'process error':`exit ${r.status??'unknown'}`;
 add(name,status,status==='PASS'?'':reason,Date.now()-started);
 if(status==='FAIL')process.exitCode=1;
}
for(const [name,bin,args] of stages)run(name,bin,args);
if(withManual)run('manual POS acceptance','node',['scripts/verify-pos-manual-gate.mjs']);
else add('manual POS acceptance','SKIP','set OT_RELEASE_MANUAL_ACCEPTANCE=yes after all 18 staging cases are documented');
if(withBuild)run('frontend build','npm',['run','build']);
else add('frontend build','SKIP','set OT_RELEASE_BUILD=yes');
if(withHttp){
 if(!process.env.OT_STAGING_URL||!process.env.OT_TEST_MERCHANT_ID||
    !process.env.OT_ADMIN_COOKIE||!process.env.OT_MERCHANT_COOKIE)
  add('authenticated staging HTTP','FAIL','missing staging URL, merchant ID or test sessions');
 else run('authenticated staging HTTP','node',['scripts/verify-payment-case-staging.mjs']);
}else add('authenticated staging HTTP','SKIP','set OT_RELEASE_STAGING_HTTP=yes');
if(withRollback){
 if(process.env.OT_STAGING_CONFIRMED!=='yes'||
    process.env.OT_ROLLBACK_TEST_ENABLED!=='I_UNDERSTAND_DB_WRITES'||
    !process.env.OT_EXPECTED_STAGING_DB)
  add('staging MySQL rollback','FAIL','staging rollback consent or DB identity missing');
 else run('staging MySQL rollback','node',['scripts/verify-case-rollback-staging.mjs']);
}else add('staging MySQL rollback','SKIP','set OT_RELEASE_STAGING_ROLLBACK=yes');
if(withWrites&&!withHttp)add('staging case writes','FAIL','case writes requested without HTTP gate');
else if(!withWrites)add('staging case writes','SKIP','requires disposable staging order and explicit consent');
if(withParallel&&!withWrites)add('staging concurrency','FAIL','parallel writes requested without case-write consent');
else if(!withParallel)add('staging concurrency','SKIP','requires explicit parallel-write consent');
const required=['frontend build','authenticated staging HTTP','staging MySQL rollback','manual POS acceptance'];
evidence.ready=evidence.summary.fail===0&&required.every(name=>evidence.checks.some(x=>x.name===name&&x.status==='PASS'));
const dir=path.join(root,'release-evidence');mkdirSync(dir,{recursive:true});
const target=path.join(dir,`batch71-${runId}.json`);
writeFileSync(target,JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});
console.log(`EVIDENCE ${target}`);
console.log(`RELEASE READY: ${evidence.ready?'YES':'NO (required gates missing, skipped or failed)'}`);
// CI must never interpret missing required gates as a successful release.
if(!evidence.ready)process.exitCode=1;
