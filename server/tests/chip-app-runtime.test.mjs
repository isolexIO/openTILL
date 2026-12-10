import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {normalizeChipApp,normalizeChipLaunchUrl,reviewedChipApp,normalizeChipAppData,MAX_CHIP_APP_STORAGE_BYTES} from '../../shared/chip-app-policy.js';
import {chipTerms} from '../../shared/chip-policy.js';
import {loadBuilderChips,projectChipLicenses} from '../chip-access.js';
import {reviewChipSubmission} from '../chip-review-service.js';
import {reconcile} from '../chip-purchase-routes.js';
import {chipAppMerchantScope,chipAppRuntimeId,getChipAppRuntime,previewChipApp,getChipAppStorage,setChipAppStorage} from '../chip-app-service.js';
after(()=>pool.end());

const app={type:'hosted',url:'https://apps.example.com/social',version:'1.0.0',permissions:['storage']};
const chip={id:'builder-social',name:'Social Scheduler',builder_id:'builder-1',submission_id:'submission-1',source:'builder_submission',activation_type:'builder_extension',feature_flags:[],require_chip_nft:true,is_active:true,status:'PUBLISHED',billing_type:'FREE',app,app_tested:true,app_reviewed_by:'admin-1',app_reviewed_at:'2026-12-06T12:00:00.000Z'};
const merchant={id:'merchant-1',status:'active',business_name:'Example Merchant',private_setting:'not-for-the-app'};
const submission={id:'submission-1',name:chip.name,builder_id:chip.builder_id,catalog_chip_id:chip.id,status:'published',launch_url:app.url,app_version:app.version,setup_instructions:'Open the planner and create a sample post.'};
const request=()=>({user:{id:'merchant-user',role:'merchant_owner',merchant_id:merchant.id},headers:{'x-chip-runtime':chipAppRuntimeId(chip,app,merchant.id)},ip:'127.0.0.1'});
const admin={user:{id:'admin-1',role:'super_admin'},ip:'127.0.0.1'};
const clone=value=>structuredClone(value);
const recordKey=(entity,id)=>entity+':'+id;
function fixture({auditFails=false}={}){
 const records=new Map([[recordKey('Merchant',merchant.id),clone(merchant)],[recordKey('Merchant','merchant-2'),{...merchant,id:'merchant-2'}],[recordKey('Chip',chip.id),clone(chip)],[recordKey('ChipSubmission',submission.id),clone(submission)]]);
 const state={records,storage:new Map(),purchases:new Map(),audits:[],queries:[],commits:0,rollbacks:0,releases:0,license:'active',auditFails};
 let snapshot;
 const query=async(sql,args=[])=>{
  state.queries.push({sql,args:clone(args)});
  if(sql.startsWith('CREATE TABLE'))return [{}];
  if(sql.startsWith('SELECT id,record_json')||sql.startsWith('SELECT record_json FROM entity_records')){const r=records.get(recordKey(args[0],args[1]));return [r?[{id:r.id,record_json:clone(r)}]:[]];}
  if(sql.startsWith('SELECT c.id'))return [args.flatMap(id=>{const c=records.get(recordKey('Chip',id));if(!c)return [];const b=records.get(recordKey('Builder',c.builder_id)),s=records.get(recordKey('ChipSubmission',c.submission_id));return [{id:c.id,record_json:clone(c),builder_record_id:b?.id,builder_record:clone(b),submission_record_id:s?.id,submission_record:clone(s)}];})];
  if(sql.startsWith('INSERT INTO entity_records')){const k=recordKey(args[0],args[1]);assert.equal(records.has(k),false);records.set(k,JSON.parse(args[2]));return [{}];}
  if(sql.startsWith('UPDATE entity_records')){const k=recordKey(args[1],args[2]);assert.equal(records.has(k),true);records.set(k,JSON.parse(args[0]));return [{}];}
  if(sql.startsWith('UPDATE chip_purchase_orders')){state.purchases.set(args[4],JSON.parse(args[3]));return [{}];}
  if(sql.startsWith('SELECT data_json,revision')){const r=state.storage.get(args[0]+':'+args[1]);return [r?[clone(r)]:[]];}
  if(sql.startsWith('INSERT INTO chip_app_storage')){const k=args[0]+':'+args[1];assert.equal(state.storage.has(k),false);state.storage.set(k,{revision:args[2],data_json:args[3],updated_by:args[4]});return [{}];}
  if(sql.startsWith('UPDATE chip_app_storage')){state.storage.set(args[3]+':'+args[4],{data_json:args[0],revision:args[1],updated_by:args[2]});return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){if(state.auditFails)throw Error('Audit unavailable');state.audits.push(clone(args));return [{}];}
  throw Error('Unexpected runtime database query');
 };
 const db={query,async getConnection(){return {query,async beginTransaction(){snapshot={storage:clone(state.storage),records:clone(records),purchases:clone(state.purchases),audits:clone(state.audits)};},async commit(){state.commits++;},async rollback(){state.rollbacks++;for(const [live,previous]of [[state.storage,snapshot.storage],[records,snapshot.records],[state.purchases,snapshot.purchases]]){live.clear();for(const[k,v]of previous)live.set(k,v);}state.audits.splice(0,state.audits.length,...snapshot.audits);},release(){state.releases++;}};}};
 const options={async licenseReader(mid){return mid!==merchant.id?{items:[],extensions:[]}:{items:[{id:'purchase-1',chip_id:chip.id,activation_type:'builder_extension',activation_status:state.license,ownership_verified:state.license==='active'}],extensions:state.license==='active'?[{chip_id:chip.id,builder_id:chip.builder_id,submission_id:chip.submission_id,purchase_id:'purchase-1'}]:[]};}};
 return {db,state,options};
}

test('hosted URL policy accepts only public cross-origin HTTPS and exact storage-only semver manifests',()=>{
 assert.deepEqual(normalizeChipApp(app),app);
 assert.equal(normalizeChipLaunchUrl('https://APPS.EXAMPLE.COM./social'),app.url);
 for(const url of ['http://apps.example.com/app','https://main.opentill.io/app','https://node1.opentill.io/app','https://apps.opentill.io/app','https://merchant.opentill.app/app','https://localhost/app','https://localhost.localdomain/app','https://internal/app','https://service.internal/app','https://printer.local/app','https://192.168.1.1/app','https://127.0.0.1/app','https://0x7f000001/app','https://[::1]/app','https://user:secret@apps.example.com/app','https://apps.example.com:8443/app','https://apps.example.com/app?secret=value','https://apps.example.com/app#token','javascript:alert(1)',' https://apps.example.com/app'])assert.throws(()=>normalizeChipApp({...app,url}),{status:400},url);
 for(const version of ['1','1.0','v1.0.0','01.0.0','1.0.0-01','1.0.0+','x'.repeat(65)])assert.throws(()=>normalizeChipApp({...app,version}),{status:400});
 for(const version of ['0.1.0','1.0.0-beta.1','1.0.0+build.10'])assert.equal(normalizeChipApp({...app,version}).version,version);
 for(const permissions of [[],['payments'],['storage','pos'],['storage','storage'],'storage'])assert.throws(()=>normalizeChipApp({...app,permissions}),{status:400});
});

test('runnable app readiness requires exact review metadata, builder identity and active publication',()=>{
 assert.deepEqual(reviewedChipApp(chip),app);
 for(const patch of [{app_tested:false},{app_reviewed_by:''},{app_reviewed_at:'bad'},{is_active:false},{status:'DRAFT'},{source:'browser'},{activation_type:'core'},{feature_flags:['inventory']},{require_chip_nft:false},{app:{...app,permissions:['storage','payments']}}])assert.equal(reviewedChipApp({...chip,...patch}),null);
 assert.doesNotThrow(()=>chipTerms(chip));
 assert.throws(()=>chipTerms({...chip,app_tested:false}),/before minting/);
});

test('runtime exposes only approved app plus current merchant context, without account secrets or bearer tokens',async()=>{
 const {db,options}=fixture();
 const req=request();req.headers.authorization='Bearer never-share-this';req.body={merchant_id:'merchant-2'};req.query={merchant_id:'merchant-2'};
 const result=await getChipAppRuntime(db,req,chip.id,options);
 assert.deepEqual(result.context,{merchant_id:merchant.id,merchant_name:merchant.business_name,chip_id:chip.id,chip_name:chip.name});
 assert.equal(result.app.url,app.url);assert.equal(result.app.origin,'https://apps.example.com');assert.equal(result.app.protocol_version,1);
 assert.equal(result.runtime_id,chipAppRuntimeId(chip,app,merchant.id));
 assert.doesNotMatch(JSON.stringify(result),/never-share-this|private_setting|not-for-the-app/);
});

test('anonymous, staff, preview, demo and cross-merchant callers cannot read runtime or storage',async()=>{
 const {db,state,options}=fixture();
 for(const req of [{},{user:{role:'builder'}},{user:{role:'staff',merchant_id:merchant.id}},{...request(),merchantContext:{}},{...request(),user:{...request().user,is_impersonating:true}},{...request(),user:{...request().user,demo_session:true}}])await assert.rejects(getChipAppRuntime(db,req,chip.id,options),{status:req.user?403:401});
 assert.equal(state.queries.length,0);
 await assert.rejects(getChipAppRuntime(db,{...request(),user:{...request().user,merchant_id:'merchant-2'}},chip.id,options),{status:403});
 state.records.get(recordKey('Merchant',merchant.id)).is_demo=true;
 await assert.rejects(getChipAppRuntime(db,request(),chip.id,options),{status:403});
 assert.throws(()=>chipAppMerchantScope({...request(),user:{...request().user,merchant_id:undefined,profile:'invalid-json'}}),{status:403});
});

test('runtime refuses expired, disabled and unowned licenses, withdrawal, or a changed linked submission',async()=>{
 const {db,state,options}=fixture();
 for(const status of ['expired','disabled','revoked','not_owned','ownership_unavailable','pending']){state.license=status;await assert.rejects(getChipAppRuntime(db,request(),chip.id,options),{status:403});}
 state.license='active';
 for(const patch of [{status:'reviewing'},{launch_url:'https://different.example.com/app'},{app_version:'2.0.0'},{builder_id:'other-builder'},{catalog_chip_id:'other-chip'}]){
  state.records.set(recordKey('ChipSubmission',submission.id),{...submission,...patch});
  await assert.rejects(getChipAppRuntime(db,request(),chip.id,options),{status:409});
 }
 state.records.set(recordKey('ChipSubmission',submission.id),clone(submission));
 state.records.get(recordKey('Chip',chip.id)).app_tested=false;
 await assert.rejects(getChipAppRuntime(db,request(),chip.id,options),{status:409});
});

test('admin app preview supports proposed review fields but contains only simulated context and no storage authorization',async()=>{
 const {db,state}=fixture();
 const result=await previewChipApp(db,admin,submission.id,{launch_url:'https://preview.example.com/app',app_version:'1.1.0',setup_instructions:'Try the sample workflow.'});
 assert.equal(result.preview,true);assert.equal(result.context.merchant_id,'preview');assert.equal(result.app.origin,'https://preview.example.com');assert.equal(result.app.version,'1.1.0');
 assert.equal(state.queries.some(q=>!q.sql.startsWith('SELECT')),false);
 assert.doesNotMatch(JSON.stringify(result),/private_setting|Example Merchant|merchant-user/);
 await assert.rejects(previewChipApp(db,request(),submission.id),{status:403});
 await assert.rejects(previewChipApp(db,{...admin,merchantPreview:true},submission.id),{status:403});
 await assert.rejects(previewChipApp(db,admin,submission.id,{permissions:['payments']}),{status:400});
 await assert.rejects(previewChipApp(db,admin,submission.id,{launch_url:'https://localhost/app'}),{status:400});
});

test('storage accepts bounded JSON objects and rejects cycles, dangerous keys, excessive nesting and non-JSON values',()=>{
 assert.deepEqual(normalizeChipAppData({posts:[{caption:'Hello',published:false}],count:1}).data,{posts:[{caption:'Hello',published:false}],count:1});
 assert.equal(normalizeChipAppData({text:'x'.repeat(MAX_CHIP_APP_STORAGE_BYTES-11)}).json.length,MAX_CHIP_APP_STORAGE_BYTES);
 const cyclic={};cyclic.self=cyclic;let deep={};for(let i=0;i<34;i++)deep={child:deep};
 for(const data of [null,[],new Date(),{x:undefined},{x:Infinity},{x:1n},cyclic,deep,JSON.parse('{"__proto__":{"admin":true}}'),{text:'x'.repeat(MAX_CHIP_APP_STORAGE_BYTES)},{text:'☢'.repeat(25000)}])assert.throws(()=>normalizeChipAppData(data),{status:400});
});

test('storage is isolated by authenticated merchant and Chip, audited without content, and guarded by revisions',async()=>{
 const {db,state,options}=fixture();
 state.storage.set('merchant-2:'+chip.id,{data_json:'{"private":"other merchant"}',revision:7});
 assert.deepEqual(await getChipAppStorage(db,request(),chip.id,options),{success:true,data:{},revision:0});
 const first=await setChipAppStorage(db,request(),chip.id,{data:{posts:[{caption:'My private draft'}]},revision:0},options);
 assert.equal(first.revision,1);
 assert.equal((await getChipAppStorage(db,request(),chip.id,options)).data.posts[0].caption,'My private draft');
 await assert.rejects(setChipAppStorage(db,request(),chip.id,{data:{posts:[]},revision:0},options),{status:409});
 await assert.rejects(setChipAppStorage(db,request(),chip.id,{data:{posts:[]}},options),{status:409});
 const second=await setChipAppStorage(db,request(),chip.id,{data:{posts:[]},revision:1},options);
 assert.equal(second.revision,2);
 assert.equal(state.storage.get('merchant-2:'+chip.id).revision,7);
 assert.equal(state.audits.length,2);
 assert.doesNotMatch(JSON.stringify(state.audits),/My private draft|caption/);
 await assert.rejects(setChipAppStorage(db,request(),chip.id,{data:{},revision:2,merchant_id:'merchant-2'},options),{status:400});
});

test('stale or missing runtime fingerprints stop old frames from reading and overwriting storage',async()=>{
 const {db,state,options}=fixture();
 await setChipAppStorage(db,request(),chip.id,{data:{value:'existing'},revision:0},options);
 const stale={...request(),headers:{'x-chip-runtime':'a'.repeat(64)}};
 await assert.rejects(getChipAppStorage(db,stale,chip.id,options),{status:409});
 await assert.rejects(setChipAppStorage(db,stale,chip.id,{data:{value:'changed'},revision:1},options),{status:409});
 await assert.rejects(getChipAppStorage(db,{...request(),headers:{}},chip.id,options),{status:409});
 state.records.get(recordKey('Chip',chip.id)).app_reviewed_at='2026-12-06T14:00:00.000Z';
 await assert.rejects(getChipAppStorage(db,request(),chip.id,options),{status:409});
 assert.equal(JSON.parse(state.storage.get(merchant.id+':'+chip.id).data_json).value,'existing');
});

test('storage mutation rolls back when its audit cannot be recorded',async()=>{
 const {db,state,options}=fixture({auditFails:true});
 await assert.rejects(setChipAppStorage(db,request(),chip.id,{data:{value:'not committed'},revision:0},options),/Audit unavailable/);
 assert.equal(state.storage.size,0);assert.equal(state.audits.length,0);assert.equal(state.commits,0);assert.equal(state.rollbacks,1);assert.equal(state.releases,1);
});

test('switching between licensed merchants cannot reuse the previous merchant iframe storage session',async()=>{
 const {db,state,options}=fixture();
 const sharedLicenseOptions={licenseReader:()=>options.licenseReader(merchant.id)};
 const first=request();
 const second={...request(),user:{...request().user,merchant_id:'merchant-2'}};
 state.storage.set('merchant-2:'+chip.id,{data_json:'{"private":"second merchant"}',revision:1});
 const firstRuntime=await getChipAppRuntime(db,first,chip.id,sharedLicenseOptions);
 const secondRuntime=await getChipAppRuntime(db,second,chip.id,sharedLicenseOptions);
 assert.notEqual(firstRuntime.runtime_id,secondRuntime.runtime_id);
 await assert.rejects(getChipAppStorage(db,second,chip.id,sharedLicenseOptions),{status:409});
 await assert.rejects(setChipAppStorage(db,second,chip.id,{data:{private:'stale first merchant frame'},revision:1},sharedLicenseOptions),{status:409});
 second.headers={'x-chip-runtime':secondRuntime.runtime_id};
 assert.deepEqual(await getChipAppStorage(db,second,chip.id,sharedLicenseOptions),{success:true,data:{private:'second merchant'},revision:1});
 assert.throws(()=>chipAppRuntimeId(chip,app),{status:403});
});

test('mint preparation readiness requires matching submitted runtime while historical license lookup remains separate',async()=>{
 const builder={id:chip.builder_id,status:'active'};
 const row={id:chip.id,record_json:chip,builder_record_id:builder.id,builder_record:builder,submission_record_id:submission.id,submission_record:submission};
 let current=row;
 const db={async query(){return [[current]];}};
 assert.equal((await loadBuilderChips(db,[chip.id],{requireRuntime:true})).length,1);
 for(const patch of [{status:'reviewing'},{launch_url:'https://changed.example.com/app'},{app_version:'2.0.0'}]){
  current={...row,submission_record:{...submission,...patch}};
  assert.equal((await loadBuilderChips(db,[chip.id],{requireRuntime:true})).length,0);
 }
 current={...row,record_json:{...chip,app_tested:false}};
 assert.equal((await loadBuilderChips(db,[chip.id],{requireRuntime:true})).length,0);
 assert.equal((await loadBuilderChips(db,[chip.id])).length,1,'existing NFT installation is not fabricated or erased by app-readiness changes');
});

for(const hostingType of ['hosted','platform'])test('reviewed '+hostingType+' submission proceeds through exact finalized mint, owned installation, runtime and isolated persistent storage',async()=>{
 const {db,state}=fixture();
 state.records.delete(recordKey('Chip',chip.id));
 state.records.set(recordKey('Builder',chip.builder_id),{id:chip.builder_id,status:'active'});
 state.records.set(recordKey('ChipSubmission',submission.id),{
  ...submission,status:'submitted',catalog_chip_id:undefined,short_description:'Plan your posts',description:'A hosted planner using isolated Chip storage.',
  category:'integration',repository_url:'https://github.com/example/fixture',documentation_url:'https://docs.example.com/chip',
  pricing_model:'free',price:0,billing_period:'one-time',
  ...(hostingType==='platform'?{hosting_type:'platform',hosting_status:'ready',package_id:platformPackage.id,package_sha256:platformPackage.sha256,launch_url:platformPackage.launch_url}:{})
 });
 const packageReader=async(_db,packageId,{builderId})=>{assert.equal(packageId,platformPackage.id);assert.equal(builderId,chip.builder_id);return platformPackage;};
 const reviewed=await reviewChipSubmission(db,admin,submission.id,{action:'approve',app_tested:true},{packageReader});
 const approved=reviewed.chip;
 assert.equal(reviewed.created,true);assert.equal(reviewed.submission.catalog_chip_id,approved.id);
 const terms=chipTerms(approved);
 assert.equal(terms.usd_amount,'0');assert.deepEqual(terms.features,['builder_chip:'+approved.id]);
 assert.equal((await loadBuilderChips(db,[approved.id],{requireRuntime:true,packageReader})).length,1);
 const message=Buffer.from('isolated fixture exact prepared mint message');
 const order={...terms,id:'workflow-order',merchant_id:merchant.id,user_id:request().user.id,chip_id:approved.id,name:approved.name,
  status:'submitted',renewal:false,wallet:'11111111111111111111111111111111',mint:'So11111111111111111111111111111111111111112',
  signature:'fixture-finalized-signature',message:message.toString('base64'),created_at:new Date().toISOString()};
 const result=await reconcile(db,request(),order,{async getTransaction(signature,config){
  assert.equal(signature,order.signature);assert.equal(config.commitment,'finalized');
  return {meta:{err:null},transaction:{message:{serialize:()=>message}}};
 }});
 assert.equal(result.status,'active');assert.equal(state.records.get(recordKey('Chip',approved.id)).mints_count,1);
 const options={packageReader,async licenseReader(mid){
  const installs=[...state.records.entries()].filter(([key])=>key.startsWith('MotherboardInstall:')).map(([,value])=>value);
  return projectChipLicenses(state.records.get(recordKey('Merchant',mid)),[...state.purchases.values()],installs,[],{
   builderChips:await loadBuilderChips(db,[approved.id]),
   ownership:async wallet=>{assert.equal(wallet,order.wallet);return new Set([order.mint]);}
  });
 }};
 const license=await options.licenseReader(merchant.id);
 assert.equal(license.items[0].activation_status,'active');assert.equal(license.items[0].ownership_verified,true);
 assert.deepEqual(license.features,['pos']);assert.equal(license.extensions[0].purchase_id,order.id);
 const req=request();
 const runtime=await getChipAppRuntime(db,req,approved.id,options);req.headers['x-chip-runtime']=runtime.runtime_id;
 assert.equal(runtime.app.url,reviewed.submission.launch_url);assert.equal(runtime.context.chip_id,approved.id);
 assert.equal(runtime.app.origin,hostingType==='platform'?'null':'https://apps.example.com');
 assert.equal(runtime.context.merchant_id,merchant.id);assert.deepEqual(runtime.app.permissions,['storage']);
 assert.deepEqual(await getChipAppStorage(db,req,approved.id,options),{success:true,data:{},revision:0});
 const data={posts:[{id:'draft-1',caption:'Plan the next event',status:'draft'}]};
 assert.equal((await setChipAppStorage(db,req,approved.id,{data,revision:0},options)).revision,1);
 assert.deepEqual(await getChipAppStorage(db,req,approved.id,options),{success:true,data,revision:1});
 await assert.rejects(getChipAppRuntime(db,{...req,user:{...req.user,merchant_id:'merchant-2'}},approved.id,options),{status:403});
 state.records.get(recordKey('Builder',approved.builder_id)).status='suspended';
 await assert.rejects(getChipAppStorage(db,req,approved.id,options),{status:403});
 assert.equal(state.storage.size,1,'revoking runtime access preserves the previously saved merchant data');
 assert.ok(state.audits.some(row=>row[1]==='chip_submission_review'));
 assert.ok(state.audits.some(row=>row[1]==='chip.purchase.activated'));
 assert.ok(state.audits.some(row=>row[1]==='chip.app.storage.updated'));
});

const platformPackage={id:'3f460b40-c7a9-4f9e-aa85-a4dbf9084534',builder_id:chip.builder_id,sha256:'a'.repeat(64),launch_url:'https://main.opentill.io/chip-apps/'+'a'.repeat(64)+'/index.html',status:'ready'};
function platformFixture(){
 const result=fixture(),{state,options}=result;
 const app={type:'platform',url:platformPackage.launch_url,package_id:platformPackage.id,sha256:platformPackage.sha256,version:'1.0.0',permissions:['storage']};
 const hostedChip={...chip,app},hostedSubmission={...submission,hosting_type:'platform',hosting_status:'ready',package_id:platformPackage.id,package_sha256:platformPackage.sha256,launch_url:app.url};
 state.records.set(recordKey('Chip',chip.id),hostedChip);state.records.set(recordKey('ChipSubmission',submission.id),hostedSubmission);
 state.records.set(recordKey('Builder',chip.builder_id),{id:chip.builder_id,status:'active'});
 options.packageReader=async(db,id,{builderId})=>{assert.equal(id,platformPackage.id);assert.equal(builderId,chip.builder_id);return platformPackage;};
 const req=request();req.headers['x-chip-runtime']=chipAppRuntimeId(hostedChip,app,merchant.id);
 return {...result,hostedChip,hostedSubmission,req};
}

test('platform runtime uses an opaque origin and verifies exact Builder-owned immutable package before app access',async()=>{
 const {db,options,hostedChip,req}=platformFixture();
 const result=await getChipAppRuntime(db,req,chip.id,options);
 assert.equal(result.app.type,'platform');assert.equal(result.app.origin,'null');assert.equal(result.app.package_id,platformPackage.id);assert.equal(result.app.sha256,platformPackage.sha256);
 assert.equal(result.runtime_id,chipAppRuntimeId(hostedChip,hostedChip.app,merchant.id));
 assert.doesNotMatch(JSON.stringify(result),/private_setting|not-for-the-app/);
 for(const patch of [{sha256:'b'.repeat(64)},{launch_url:'https://main.opentill.io/home'}])await assert.rejects(getChipAppRuntime(db,req,chip.id,{...options,packageReader:async()=>({...platformPackage,...patch})}),{status:409});
 for(const status of [403,404,409])await assert.rejects(getChipAppRuntime(db,req,chip.id,{...options,packageReader:async()=>{throw Object.assign(Error('Package unavailable'),{status});}}),{status});
});

test('platform preview derives its URL from the owned package and rejects unsupported or forged proposal fields',async()=>{
 const {db,state,options}=platformFixture();
 const result=await previewChipApp(db,admin,submission.id,{package_id:platformPackage.id,app_version:'1.2.0',setup_instructions:'Try save and reload.'},options);
 assert.equal(result.app.origin,'null');assert.equal(result.app.type,'platform');assert.equal(result.app.url,platformPackage.launch_url);assert.equal(result.context.merchant_id,'preview');assert.equal(result.app.version,'1.2.0');
 assert.equal(state.queries.some(q=>!q.sql.startsWith('SELECT')),false);assert.equal(state.storage.size,0);
 for(const proposed of [{package_id:platformPackage.id,launch_url:'https://attacker.example.com/app'},{package_id:platformPackage.id,sha256:'b'.repeat(64)},{package_id:platformPackage.id,permissions:['payments']}])await assert.rejects(previewChipApp(db,admin,submission.id,proposed,options),{status:400});
 await assert.rejects(previewChipApp(db,admin,submission.id,{package_id:platformPackage.id},{packageReader:async()=>{throw Object.assign(Error('Foreign package'),{status:403});}}),{status:403});
 state.records.get(recordKey('ChipSubmission',submission.id)).package_id='';
 await assert.rejects(previewChipApp(db,admin,submission.id,{launch_url:'https://external.example.com/app'},options),{status:400});
});

test('platform packages preserve merchant-bound storage and reject stale frames after switching licensed merchants',async()=>{
 const {db,state,options,req}=platformFixture();
 await setChipAppStorage(db,req,chip.id,{data:{draft:'First merchant'},revision:0},options);
 const both={...options,licenseReader:()=>options.licenseReader(merchant.id)};
 const second={...req,user:{...req.user,merchant_id:'merchant-2'}};
 const runtime=await getChipAppRuntime(db,second,chip.id,both);assert.notEqual(runtime.runtime_id,req.headers['x-chip-runtime']);
 await assert.rejects(getChipAppStorage(db,second,chip.id,both),{status:409});
 second.headers={'x-chip-runtime':runtime.runtime_id};
 assert.deepEqual(await getChipAppStorage(db,second,chip.id,both),{success:true,data:{},revision:0});
 await setChipAppStorage(db,second,chip.id,{data:{draft:'Second merchant'},revision:0},both);
 assert.equal((await getChipAppStorage(db,req,chip.id,options)).data.draft,'First merchant');
 assert.equal(state.storage.size,2);
});

test('platform mint readiness requires current package files but retains historical installations if package becomes unavailable',async()=>{
 const {db,state,options}=platformFixture();
 const ready={requireRuntime:true,packageReader:options.packageReader};
 assert.equal((await loadBuilderChips(db,[chip.id],ready)).length,1);
 for(const status of [403,404,409])assert.equal((await loadBuilderChips(db,[chip.id],{requireRuntime:true,packageReader:async()=>{throw Object.assign(Error('Package unavailable'),{status});}})).length,0);
 assert.equal((await loadBuilderChips(db,[chip.id],{requireRuntime:true,packageReader:async()=>({...platformPackage,sha256:'b'.repeat(64)})})).length,0);
 state.records.get(recordKey('ChipSubmission',submission.id)).package_id='3f460b40-c7a9-4f9e-aa85-a4dbf9084535';
 assert.equal((await loadBuilderChips(db,[chip.id],ready)).length,0);
 assert.equal((await loadBuilderChips(db,[chip.id])).length,1);
});
