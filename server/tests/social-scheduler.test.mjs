import {installSocialSchedulerFixture} from './fixtures/provider-bindings.mjs';
installSocialSchedulerFixture();
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
const {socialSchedulerScope,validateSocialSchedulerRequest,runSocialScheduler,socialSchedulerMerchantRequest,socialSchedulerPreviewRequest,tickSocialScheduler} = await import('../social-scheduler-service.js');
const {SOCIAL_SCHEDULER_CHIP_ID: chipId,SOCIAL_SCHEDULER_SUBMISSION_ID: submissionId,SOCIAL_SCHEDULER_BUILDER_ID: builderId,SOCIAL_SCHEDULER_PACKAGE_SHA256: packageSha,isSocialSchedulerRuntime,decorateSocialSchedulerRuntime} = await import('../social-scheduler-binding.js');

const app={type:'platform',sha256:packageSha};
const runtimeId='b'.repeat(64);
const req={user:{id:'owner-1',role:'merchant_owner',merchant_id:'merchant-1'},headers:{'x-chip-runtime':runtimeId},ip:'127.0.0.1'};
const current={merchant:{id:'merchant-1'},chip:{id:chipId,builder_id:builderId,submission_id:submissionId},app,runtime_id:runtimeId};
const fakeDb=rows=>({calls:[],async query(sql,values){this.calls.push({sql,values});return [sql.startsWith('SELECT scope_hash')?rows||[]:[]];}});
const options={authorize:async()=>current,run:async(scope,operation,data)=>({scope,operation,data})};

test('service requires the exact reviewed static package and catalog identity',()=>{
 const runtime={app,context:{chip_id:chipId}};
 assert.equal(isSocialSchedulerRuntime(runtime),true);
 assert.deepEqual(decorateSocialSchedulerRuntime(runtime).app.services,['social-scheduler']);
 assert.equal(isSocialSchedulerRuntime({...runtime,app:{...app,sha256:'c'.repeat(64)}}),false);
 assert.equal(isSocialSchedulerRuntime({...runtime,context:{chip_id:'lookalike'}}),false);
 assert.equal(isSocialSchedulerRuntime({...runtime,app:{...app,type:'hosted'}}),false);
 assert.equal(isSocialSchedulerRuntime({...runtime,context:{chip_id:'preview-'+submissionId}}),true);
});
test('tenant and preview scopes cannot overlap or select a filesystem path',()=>{
 assert.notEqual(socialSchedulerScope({merchantId:'a'}),socialSchedulerScope({merchantId:'b'}));
 assert.notEqual(socialSchedulerScope({merchantId:'a'}),socialSchedulerScope({adminId:'a',submissionId}));
 assert.notEqual(socialSchedulerScope({adminId:'a',submissionId}),socialSchedulerScope({adminId:'b',submissionId}));
 assert.throws(()=>socialSchedulerScope({merchantId:'../a'}));
});
test('operations reject tenant overrides, internal ticks and oversized or dangerous JSON',()=>{
 assert.throws(()=>validateSocialSchedulerRequest({operation:'tick',data:{}}));
 assert.throws(()=>validateSocialSchedulerRequest({operation:'save',data:{},merchant_id:'other'}));
 assert.throws(()=>validateSocialSchedulerRequest({operation:'save',data:{caption:'a'.repeat(33000)}}),{status:413});
 assert.throws(()=>validateSocialSchedulerRequest(JSON.parse('{"operation":"save","data":{"__proto__":{}}}')));
 assert.throws(()=>validateSocialSchedulerRequest({operation:'state',data:{value:NaN}}));
});
test('merchant request uses authenticated scope, current license and exact runtime',async()=>{
 const db=fakeDb();
 const result=await socialSchedulerMerchantRequest(db,req,chipId,{operation:'state',data:{}},options);
 assert.equal(result.data.scope,socialSchedulerScope({merchantId:'merchant-1'}));
 assert.equal(db.calls.find(x=>x.sql.startsWith('INSERT INTO chip_social')).values[1],'merchant-1');
 await assert.rejects(socialSchedulerMerchantRequest(fakeDb(),{...req,headers:{}},chipId,{operation:'state',data:{}},options),{status:409});
 await assert.rejects(socialSchedulerMerchantRequest(fakeDb(),req,chipId,{operation:'state',data:{}},{...options,authorize:async()=>{throw Object.assign(Error('NFT expired'),{status:403});}}),{status:403});
 await assert.rejects(socialSchedulerMerchantRequest(fakeDb(),req,chipId,{operation:'state',data:{}},{...options,authorize:async()=>({...current,chip:{...current.chip,builder_id:'other'}})}),{status:403});
});
test('admin preview invokes reviewer authorization and stays in separate admin scope',async()=>{
 let seen;
 const db=fakeDb();
 const admin={...req,user:{id:'admin-1',role:'super_admin'}};
 const preview=async(_db,r,id,fields)=>{seen={r,id,fields};return {runtime_id:runtimeId,app,context:{chip_id:'preview-'+submissionId}};};
 const result=await socialSchedulerPreviewRequest(db,admin,submissionId,{operation:'state',data:{},preview:{package_id:'test'}},{...options,preview});
 assert.equal(seen.id,submissionId);assert.deepEqual(seen.fields,{package_id:'test'});
 assert.equal(result.data.scope,socialSchedulerScope({adminId:'admin-1',submissionId}));
 assert.equal(db.calls.find(x=>x.sql.startsWith('INSERT INTO chip_social')).values[1],null);
 await assert.rejects(socialSchedulerPreviewRequest(fakeDb(),admin,submissionId,{operation:'state',data:{}},{...options,preview:async()=>{throw Object.assign(Error('Reviewer required'),{status:403});}}),{status:403});
});
test('background processing skips expired licenses and changed runtime, preserving namespace',async()=>{
 const row={scope_hash:socialSchedulerScope({merchantId:'merchant-1'}),merchant_id:'merchant-1',actor_id:'owner-1',runtime_id:runtimeId,preview:0};
 let runs=0;
 const opts={...options,run:async()=>{runs++;}};
 assert.equal((await tickSocialScheduler(fakeDb([row]),opts)).processed,1);
 assert.equal((await tickSocialScheduler(fakeDb([{...row,runtime_id:'changed'}]),opts)).processed,0);
 assert.equal((await tickSocialScheduler(fakeDb([{...row,scope_hash:socialSchedulerScope({merchantId:'other'})}]),opts)).processed,0);
 assert.equal((await tickSocialScheduler(fakeDb([row]),{...opts,authorize:async()=>{throw Error('revoked');}})).processed,0);
 assert.equal(runs,1);
});
test('worker runs a fixed command without platform secrets or inherited provider tokens',async()=>{
 let captured;
 const result=await runSocialScheduler('a'.repeat(64),'state',{}, {spawnImpl:(exe,args,opts)=>{
  captured={exe,args,opts};const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
  child.stdin.on('finish',()=>{child.stdout.write(JSON.stringify({ok:true,data:{mode:'demo'}}));child.emit('close',0);});return child;
 }});
 assert.equal(result.mode,'demo');assert.equal(captured.exe,'/usr/bin/python3.12');
 assert.ok(captured.args.includes('-E'));assert.ok(captured.args[2].endsWith('worker.py'));
 assert.deepEqual(Object.keys(captured.opts.env).sort(),['LANG','PATH','PYTHONUTF8']);
 assert.equal(captured.opts.shell,undefined);
});
