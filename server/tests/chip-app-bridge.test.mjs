import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {checkedChipRuntime,checkedChipStorage,checkedChipServiceRequest,createChipAppBridge,CHIP_APP_NAMESPACE} from '../../src/lib/chipAppBridge.mjs';
import {resolvePublicSeo} from '../../shared/public-seo-catalog.mjs';

const origin='https://builder.example';
const parentOrigin='https://main.opentill.io';
const runtime=()=>({runtime_id:'a'.repeat(64),app:{url:origin+'/app',origin,version:'1.0.0',protocol_version:'1',permissions:['storage']},context:{merchant_id:'merchant-a',merchant_name:'Merchant',chip_id:'chip-a',chip_name:'Notes',private_key:'never-shared',email:'private@example.com'}});
const request=(method,extra={})=>({namespace:CHIP_APP_NAMESPACE,version:1,type:'request',id:randomUUID(),method,...extra});
function harness(options={}){
 const replies=[],calls=[];
 const frame={postMessage:(message,target)=>replies.push({message,target})};
 const bridge=createChipAppBridge({origin,getFrameWindow:()=>frame,context:async()=>runtime().context,getStorage:async()=>({data:{notes:'stored'},revision:3}),setStorage:async value=>{calls.push(value);return {data:value.data,revision:4};},...options});
 return {frame,replies,calls,bridge,send:(message,other={})=>bridge.receive({source:frame,origin,data:message,...other})};
}

test('hosted runtime requires a separate HTTPS origin and verified protocol',()=>{
 assert.deepEqual(checkedChipRuntime(runtime(),parentOrigin).context,{merchant_id:'merchant-a',merchant_name:'Merchant',chip_id:'chip-a',chip_name:'Notes'});
 for(const url of [parentOrigin+'/app','https://node1.opentill.io/app','https://merchant.opentill.app/app','http://builder.example/app','https://user:password@builder.example/app']){
  const value=runtime();value.app.url=url;value.app.origin=new URL(url).origin;
  assert.throws(()=>checkedChipRuntime(value,parentOrigin));
 }
 for(const mutate of [r=>r.runtime_id='fake',r=>r.app.origin='https://other.example',r=>r.app.protocol_version='2',r=>r.app.permissions=['payments'],r=>delete r.context.merchant_id]){
  const value=runtime();mutate(value);assert.throws(()=>checkedChipRuntime(value,parentOrigin));
 }
});

test('workspace stays private and never embeds merchant ids into public SEO',()=>{
 const seo=resolvePublicSeo({pathname:'/ChipWorkspace',search:'?id=secret-chip&preview=private-submission'});
 assert.equal(seo.indexable,false);assert.equal(seo.canonical,null);
 assert.doesNotMatch(JSON.stringify(seo),/secret-chip|private-submission/);
});

test('bridge ignores another origin or frame even with a valid request',async()=>{
 const h=harness();
 await h.send(request('context'),{origin:'https://attacker.example'});
 await h.send(request('context'),{source:{postMessage:()=>assert.fail('untrusted frame received response')}});
 await h.send(request('context'),{origin:origin+'.attacker.example'});
 assert.equal(h.replies.length,0);
 await h.send(request('context'));
 assert.equal(h.replies.length,1);assert.equal(h.replies[0].target,origin);
 assert.equal(h.replies[0].message.ok,true);
 assert.doesNotMatch(JSON.stringify(h.replies),/private_key|never-shared|email|private@example/);
 h.bridge.dispose();
});

test('bridge rejects unsupported methods without calling storage',async()=>{
 const h=harness({getStorage:async()=>assert.fail('unexpected read')});
 for(const method of ['payments','fetch','eval','merchant','__proto__'])await h.send(request(method));
 assert.equal(h.replies.length,5);assert.equal(h.calls.length,0);
 for(const {message} of h.replies){assert.equal(message.ok,false);assert.match(message.error,/not supported/);}
 h.bridge.dispose();
});

test('bridge forwards only checked storage and revision, never supplied scope',async()=>{
 const h=harness();await h.send(request('setStorage',{data:{notes:'mine'},revision:3,merchant_id:'victim',chip_id:'other'}));
 assert.deepEqual(h.calls,[{data:{notes:'mine'},revision:3}]);
 assert.deepEqual(h.replies[0].message.data,{data:{notes:'mine'},revision:4});
 await h.send(request('setStorage',{data:{notes:'bad'},revision:-1}));
 assert.equal(h.calls.length,1);assert.equal(h.replies[1].message.ok,false);
 h.bridge.dispose();
});

test('storage rejects oversized, non-JSON, reserved-key and deep content',()=>{
 for(const value of [null,[],{x:NaN},{x:Infinity},{x:undefined},{x:new Date()},{x:()=>{}},JSON.parse('{"__proto__":{"admin":true}}')])assert.throws(()=>checkedChipStorage(value));
 assert.throws(()=>checkedChipStorage({notes:'é'.repeat(40000)}),/64 KB/);
 let deep={};for(let i=0;i<40;i++)deep={nested:deep};assert.throws(()=>checkedChipStorage(deep),/deeply/);
 const valid={list:['a',null,true,4],nested:{note:'ok'}};
 assert.deepEqual(checkedChipStorage(valid),valid);assert.notEqual(checkedChipStorage(valid),valid);
});

test('access denial closes workspace without leaking backend details',async()=>{
 let denied=0;
 const h=harness({context:async()=>{throw Object.assign(new Error('private SQL or token'),{status:403});},onAccessDenied:()=>denied++});
 await h.send(request('context'));
 assert.equal(denied,1);assert.equal(h.replies[0].message.ok,false);assert.doesNotMatch(h.replies[0].message.error,/SQL|token/);
 h.bridge.dispose();
});

test('disposed bridge drops delayed replies and duplicate requests run once',async()=>{
 let resolve,reads=0;
 const h=harness({getStorage:()=>{reads++;return new Promise(r=>{resolve=r});}});
 const message=request('getStorage'),pending=h.send(message);
 await h.send(message);assert.equal(reads,1);
 h.bridge.dispose();resolve({data:{notes:'late'},revision:1});await pending;
 assert.equal(h.replies.length,0);await h.send(request('context'));assert.equal(h.replies.length,0);
});

test('bridge limits concurrent app work',async()=>{
 const resolvers=[];
 const h=harness({getStorage:()=>new Promise(resolve=>resolvers.push(resolve))});
 const pending=Array.from({length:9},()=>h.send(request('getStorage')));
 assert.equal(resolvers.length,8);assert.equal(h.replies.length,1);assert.match(h.replies[0].message.error,/Too many/);
 resolvers.forEach(resolve=>resolve({data:{},revision:0}));await Promise.all(pending);h.bridge.dispose();
});

const sdkSource=await readFile(new URL('../../public/chip-sdk/v1.js',import.meta.url),'utf8');
function sdkHarness(session=''){
 const listeners=new Map(),sent=[];
 const parent={postMessage:(message,target)=>{sent.push({message,target});}};
 const window={parent,location:{hash:session?'#opentill_chip_session='+session:''},crypto:{randomUUID},addEventListener:(name,handler)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(handler);},removeEventListener:(name,handler)=>listeners.get(name)?.delete(handler)};
 vm.runInNewContext(sdkSource,{window,document:{referrer:parentOrigin+'/ChipWorkspace?id=chip-a'},URL,URLSearchParams,TextEncoder,setTimeout,clearTimeout,setInterval,clearInterval});
 const respond=(entry,data,extra={})=>{
  const event={source:parent,origin:parentOrigin,data:{namespace:CHIP_APP_NAMESPACE,version:1,type:'response',id:entry.message.id,ok:true,data,...(session?{session}:{})},...extra};
  for(const listener of listeners.get('message')||[])listener(event);
 };
 return {window,parent,sent,respond,listeners};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function connectedSdk(h){const promise=h.window.openTILLChip.connect();h.respond(h.sent.at(-1),runtime().context);return promise;}

test('SDK trusts only its exact parent origin and window',async()=>{
 const h=sdkHarness();let settled=false;
 const promise=h.window.openTILLChip.connect().then(client=>{settled=true;return client;});
 const entry=h.sent[0];assert.equal(entry.target,parentOrigin);
 h.respond(entry,{}, {origin:'https://attacker.example'});h.respond(entry,{}, {source:{}});await tick();assert.equal(settled,false);
 h.respond(entry,runtime().context);const client=await promise;assert.equal(settled,true);client.dispose();
 await assert.rejects(h.window.openTILLChip.connect({parentOrigin:'https://attacker.example'}),/not a supported/);
});

test('SDK reads revision before first write and serializes saves',async()=>{
 const h=sdkHarness(),client=await connectedSdk(h);
 const first=client.setStorage({notes:'first'}),second=client.setStorage({notes:'second'});await tick();
 assert.equal(h.sent.at(-1).message.method,'getStorage');h.respond(h.sent.at(-1),{data:{},revision:7});await tick();
 assert.equal(h.sent.at(-1).message.method,'setStorage');assert.equal(h.sent.at(-1).message.revision,7);
 h.respond(h.sent.at(-1),{data:{notes:'first'},revision:8});await first;await tick();
 assert.equal(h.sent.at(-1).message.revision,8);h.respond(h.sent.at(-1),{data:{notes:'second'},revision:9});
 assert.equal((await second).notes,'second');client.dispose();
});

test('SDK disposal rejects pending requests and removes listeners',async()=>{
 const h=sdkHarness(),client=await connectedSdk(h),request=client.getStorage();client.dispose();
 await assert.rejects(request,/closed/);assert.equal(h.listeners.get('message').size,0);
 await assert.rejects(client.getStorage(),/closed/);
});


test('SDK storage conflict requires a fresh read before a successful retry',async()=>{
 const h=sdkHarness(),client=await connectedSdk(h);
 const initial=client.getStorage();h.respond(h.sent.at(-1),{data:{notes:'old'},revision:2});await initial;
 const save=client.setStorage({notes:'mine'});await tick();
 const rejected=assert.rejects(save,/changed/),entry=h.sent.at(-1);
 h.respond(entry,null,{data:{namespace:CHIP_APP_NAMESPACE,version:1,type:'response',id:entry.message.id,ok:false,error:'Saved data changed. Reload.'}});await rejected;
 const read=client.getStorage();h.respond(h.sent.at(-1),{data:{notes:'someone else'},revision:3});await read;
 const retry=client.setStorage({notes:'merged'});await tick();assert.equal(h.sent.at(-1).message.revision,3);
 h.respond(h.sent.at(-1),{data:{notes:'merged'},revision:4});assert.equal((await retry).notes,'merged');client.dispose();
});


const packageApp=()=>({type:'platform',package_id:'12345678-1234-4234-8234-123456789abc',sha256:'b'.repeat(64),url:'https://main.opentill.io/chip-apps/'+'b'.repeat(64)+'/index.html',origin:'null',version:'1.0.0',protocol_version:1,permissions:['storage']});
test('platform runtime accepts only immutable canonical packages and opaque origins',()=>{
 const value=runtime();value.app=packageApp();
 assert.equal(checkedChipRuntime(value,parentOrigin).app.origin,'null');
 for(const patch of [{url:parentOrigin+'/api/private'},{url:parentOrigin+'/chip-apps/'+'a'.repeat(64)+'/index.html'},{origin:parentOrigin},{sha256:'invalid'},{package_id:'../other'}]){
  assert.throws(()=>checkedChipRuntime({...value,app:{...value.app,...patch}},parentOrigin));
 }
 assert.throws(()=>checkedChipRuntime(value,'https://untrusted.example'));
});

test('opaque platform bridge requires the exact current frame and its private frame session',async()=>{
 const session=randomUUID(),h=harness({origin:'null',app:packageApp(),session});
 const message=request('context',{session});
 await h.send(message,{origin:'null',source:{postMessage:()=>assert.fail('foreign frame')}});
 await h.send(request('context'),{origin:'null'});
 await h.send(request('context',{session:randomUUID()}),{origin:'null'});
 await h.send(message,{origin:parentOrigin});
 assert.equal(h.replies.length,0);
 await h.send(message,{origin:'null'});
 assert.equal(h.replies.length,1);assert.equal(h.replies[0].target,'*');assert.equal(h.replies[0].message.session,session);
 assert.doesNotMatch(JSON.stringify(h.replies),/private_key|never-shared|email/);
 h.bridge.dispose();await h.send(request('context',{session}),{origin:'null'});assert.equal(h.replies.length,1);
});

test('wildcard reply authority cannot be selected for a legacy app or arbitrary null origin',()=>{
 assert.throws(()=>harness({origin:'null'}),/verified platform/);
 assert.throws(()=>harness({origin:'*'}),/verified platform/);
 assert.throws(()=>harness({origin:'null',app:{...packageApp(),url:'https://attacker.example/'},session:randomUUID()}));
 assert.throws(()=>harness({origin:'null',app:packageApp(),session:''}),/frame session/);
});

test('SDK includes the frame nonce and rejects otherwise valid replies for another frame session',async()=>{
 const session=randomUUID(),h=sdkHarness(session);let settled=false;
 const connect=h.window.openTILLChip.connect().then(client=>{settled=true;return client;});
 const sent=h.sent.at(-1);assert.equal(sent.message.session,session);
 h.respond(sent,{}, {data:{namespace:CHIP_APP_NAMESPACE,version:1,type:'response',id:sent.message.id,ok:true,data:{},session:randomUUID()}});
 await tick();assert.equal(settled,false);
 h.respond(sent,runtime().context);const client=await connect;
 const read=client.getStorage();assert.equal(h.sent.at(-1).message.session,session);
 h.respond(h.sent.at(-1),{data:{},revision:0});await read;client.dispose();
});

test('runtime services are restricted to supported managed apps',()=>{
 const managed={...runtime(),app:{...packageApp(),services:['social-scheduler']}};
 assert.deepEqual(checkedChipRuntime(managed,parentOrigin).app.services,['social-scheduler']);
 for(const services of [['payments'],['social-scheduler','social-scheduler'],'social-scheduler'])assert.throws(()=>checkedChipRuntime({...managed,app:{...managed.app,services}},parentOrigin),/unsupported services/);
 assert.throws(()=>checkedChipRuntime({...runtime(),app:{...runtime().app,services:['social-scheduler']}},parentOrigin),/unsupported services/);
});

test('service bridge requires advertised authority, bounds payloads and forwards no caller scope',async()=>{
 const session=randomUUID(),calls=[],h=harness({origin:'null',session,app:{...packageApp(),services:['social-scheduler']},requestService:async value=>{calls.push(value);return {id:'saved'};}});
 await h.send(request('requestService',{session,service:'social-scheduler',operation:'save',data:{caption:'A draft'},merchant_id:'victim',chip_id:'other'}),{origin:'null'});
 assert.deepEqual(calls,[{service:'social-scheduler',operation:'save',data:{caption:'A draft'}}]);
 assert.deepEqual(h.replies[0].message.data,{id:'saved'});
 await h.send(request('requestService',{session,service:'social-scheduler',operation:'delete-all',data:{}}),{origin:'null'});
 await h.send(request('requestService',{session,service:'payments',operation:'save',data:{}}),{origin:'null'});
 await h.send(request('requestService',{session,service:'social-scheduler',operation:'save',data:{caption:'x'.repeat(32769)}}),{origin:'null'});
 assert.equal(calls.length,1);assert.ok(h.replies.slice(1).every(reply=>reply.message.ok===false));h.bridge.dispose();
 const noService=harness({origin:'null',session,app:packageApp(),requestService:async()=>assert.fail('unadvertised service called')});
 await noService.send(request('requestService',{session,service:'social-scheduler',operation:'state',data:{}}),{origin:'null'});
 assert.equal(noService.replies[0].message.ok,false);noService.bridge.dispose();
 for(const data of [[],{caption:NaN},JSON.parse('{"__proto__":{"admin":true}}')])assert.throws(()=>checkedChipServiceRequest('social-scheduler','save',data));
});

test('SDK exposes bounded service requests without credential or merchant arguments',async()=>{
 const h=sdkHarness(randomUUID()),client=await connectedSdk(h);
 const call=client.requestService('social-scheduler','state');
 const entry=h.sent.at(-1);assert.equal(entry.message.method,'requestService');assert.equal(entry.message.service,'social-scheduler');assert.equal(entry.message.operation,'state');
 assert.deepEqual(JSON.parse(JSON.stringify(entry.message.data)),{});assert.equal(entry.message.merchant_id,undefined);
 h.respond(entry,{mode:'demo',posts:[]});assert.equal((await call).mode,'demo');
 await assert.rejects(client.requestService('payments','save',{}),/not supported/);
 await assert.rejects(client.requestService('social-scheduler','save',{caption:'x'.repeat(32769)}),/32 KB/);client.dispose();
});

test('service validation gives actionable input feedback while backend and authorization failures stay private',async()=>{
 const session=randomUUID();let failure=Object.assign(Error('Instagram needs a public HTTPS JPEG.'),{status:400});
 const h=harness({origin:'null',session,app:{...packageApp(),services:['social-scheduler']},requestService:async()=>{throw failure;}});
 const send=()=>h.send(request('requestService',{session,service:'social-scheduler',operation:'save',data:{}}),{origin:'null'});
 await send();assert.equal(h.replies.at(-1).message.error,'Instagram needs a public HTTPS JPEG.');
 failure=Object.assign(Error('Scheduler requests are limited to 32 KB.'),{status:413});await send();assert.match(h.replies.at(-1).message.error,/32 KB/);
 for(const status of [403,500,503]){failure=Object.assign(Error('private backend details'),{status});await send();assert.doesNotMatch(h.replies.at(-1).message.error,/private backend/);}
 failure=Object.assign(Error('x'.repeat(301)),{status:400});await send();assert.equal(h.replies.at(-1).message.error,'Unable to complete this Chip request.');h.bridge.dispose();
});
