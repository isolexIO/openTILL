import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {environmentPermissionPlan,runSecurityAutoRemediation} from '../security-auto-remediation.js';

const root=path.resolve('/security-auto-fixture');
const rule='env_file_permissions';
const uid=1234;
const failure=code=>Object.assign(Error('Do not expose this private error text'),{code});

function rawStat(patch={}){
 const value={mode:0o100644,uid,nlink:1,ino:10,dev:1,file:true,symlink:false,...patch};
 return {...value,isFile:()=>value.file,isSymbolicLink:()=>value.symlink};
}

function harness({files={'.env':{mode:0o644}},enabled=true,pending=[],health=true,onPrepare,onHealth,onFinish,prepareError,finishError,chmodError}={}){
 const calls=[],nodes=new Map(),handles=new Map(),journal=pending.map(item=>({...item}));
 let nextFd=90,nextInode=100,currentEnabled=enabled,lastError=null;
 for(const [name,patch] of Object.entries(files))nodes.set(path.join(root,name),{mode:0o644,uid,nlink:1,ino:nextInode++,dev:1,file:true,symlink:false,...patch});
 const snapshot=node=>rawStat({...node,mode:0o100000|node.mode});
 const getNode=full=>{const node=nodes.get(full);if(!node)throw failure('ENOENT');return node;};
 const io={
  async realpath(value){calls.push(['realpath',value]);if(value===root)return root;if(value.startsWith('/proc/self/fd/')){const handle=handles.get(Number(value.split('/').at(-1)));if(!handle)throw failure('EBADF');return handle.full;}const node=getNode(value);return node.realpath||value;},
  async lstat(value){calls.push(['lstat',value]);return snapshot(getNode(value));},
  async open(value,flags){calls.push(['open',value,flags]);const node=getNode(value),fd=nextFd++;const handle={fd,full:value,node,closed:false,
   async stat(){calls.push(['fstat',fd]);return snapshot(node);},
   async chmod(mode){calls.push(['chmod',value,mode]);if(chmodError)throw failure(chmodError);node.mode=mode;},
   async close(){calls.push(['close',fd]);handle.closed=true;},
   async read(){calls.push(['SECRET_READ']);throw Error('Environment content must not be read');},
   async readFile(){calls.push(['SECRET_READ']);throw Error('Environment content must not be read');},
  };handles.set(fd,handle);return handle;},
  async readFile(){calls.push(['SECRET_READ']);throw Error('Environment content must not be read');},
  async chmod(){calls.push(['PATH_CHMOD']);throw Error('Repairs must use the verified handle');},
 };
 const store={
  async config(){calls.push(['config']);return {enabled:currentEnabled,version:1};},
  async pending(){calls.push(['pending']);return journal.filter(item=>item.status==='prepared').map(item=>({...item}));},
  async prepare(action){calls.push(['prepare',action.target]);if(prepareError)throw failure(prepareError);journal.push({...action,rule,status:'prepared'});await onPrepare?.({action,nodes,calls,setEnabled:value=>{currentEnabled=value;}});},
  async finish(action,status,reason){calls.push(['finish',action.target,status,reason]);await onFinish?.({action,status,reason,nodes,calls});if(finishError)throw failure(finishError);const row=journal.find(item=>item.id===action.id);if(row)Object.assign(row,{status,reason});},
  async markRun(error){calls.push(['markRun',error]);lastError=error;},
 };
 const healthCheck=async()=>{calls.push(['health']);if(onHealth)return onHealth({nodes,calls});if(health instanceof Error)throw health;return health;};
 return {nodes,calls,journal,handles,store,io,healthCheck,get lastError(){return lastError;},run:options=>runSecurityAutoRemediation({root,uid,platform:'linux',store,io,healthCheck,...options})};
}

const prepared=(patch={})=>({id:'00000000-0000-4000-8000-000000000001',rule,target:'.env',status:'prepared',original_mode:0o644,new_mode:0o600,device:1,inode:100,...patch});
const chmods=h=>h.calls.filter(item=>item[0]==='chmod');

test('permission plan preserves owner permissions and only removes group/other access',()=>{
 for(const [original,expected] of [[0o644,0o600],[0o444,0o400],[0o755,0o700],[0o477,0o400]]){
  const result=environmentPermissionPlan(rawStat({mode:0o100000|original}),{uid,platform:'linux'});
  assert.equal(result.eligible,true);assert.equal(result.original_mode,original);assert.equal(result.new_mode,expected);
 }
});

test('permission plan refuses unsupported OS, symlink, hard link, foreign owner and owner-unreadable file',()=>{
 for(const [patch,options] of [[{}, {platform:'win32'}],[{symlink:true},{}],[{file:false},{}],[{nlink:2},{}],[{uid:9999},{}],[{mode:0o100244},{}],[{mode:0o104644},{}]]){
  assert.equal(environmentPermissionPlan(rawStat(patch),{uid,platform:'linux',...options}).eligible,false);
 }
 assert.equal(environmentPermissionPlan(rawStat({mode:0o100600}),{uid,platform:'linux'}).reason,'ALREADY_PRIVATE');
});

test('journal is durable before handle chmod, health verification, and final success',async()=>{
 const h=harness();const result=await h.run();
 assert.equal(result.actions,1);assert.equal(result.error,null);assert.equal(h.nodes.get(path.join(root,'.env')).mode,0o600);
 const index=name=>h.calls.findIndex(item=>item[0]===name);
 assert.ok(index('prepare')<index('chmod'));assert.ok(index('chmod')<index('health'));assert.ok(index('health')<index('finish'));
 assert.equal(h.journal[0].original_mode,0o644);assert.equal(h.journal[0].new_mode,0o600);assert.equal(h.journal[0].status,'fixed');
 assert.ok([...h.handles.values()].every(handle=>handle.closed));
 assert.equal(h.calls.some(item=>['SECRET_READ','PATH_CHMOD'].includes(item[0])),false);
});

test('owner read-only permission stays read-only after repair',async()=>{
 const h=harness({files:{'.env':{mode:0o444}}});await h.run();assert.equal(h.nodes.get(path.join(root,'.env')).mode,0o400);
});

test('health rejection rolls back original mode and reports rolled_back instead of fixed',async()=>{
 const h=harness({health:false});const result=await h.run();
 assert.deepEqual(chmods(h).map(item=>item[2]),[0o600,0o644]);assert.equal(h.journal[0].status,'rolled_back');assert.equal(result.error,'AUTO_REPAIR_ROLLED_BACK');
});

test('thrown health check also rolls back, without storing raw error details',async()=>{
 const h=harness({health:Error('private-token-should-never-be-recorded')});const result=await h.run();
 assert.deepEqual(chmods(h).map(item=>item[2]),[0o600,0o644]);assert.equal(h.journal[0].status,'rolled_back');assert.equal(result.error,'AUTO_REPAIR_ROLLED_BACK');
 assert.doesNotMatch(JSON.stringify(h.journal),/private-token/);
});

test('disabled policy starts no new repairs and unsupported platform changes nothing',async()=>{
 const disabled=harness({enabled:false});assert.equal((await disabled.run()).enabled,false);assert.equal(chmods(disabled).length,0);
 const unsupported=harness();const result=await unsupported.run({platform:'win32'});assert.equal(result.error,'POSIX_REPAIR_UNAVAILABLE');assert.equal(chmods(unsupported).length,0);
});

test('an already applied prepared attempt is verified without repeating chmod',async()=>{
 const h=harness({files:{'.env':{mode:0o600}},pending:[prepared()]});await h.run();
 assert.equal(chmods(h).length,0);assert.equal(h.journal[0].status,'fixed');assert.equal(h.journal[0].reason,'INTERRUPTED_REPAIR_VERIFIED');
});

test('prepared attempt left at original mode is marked unapplied, not charged through as a new repair',async()=>{
 const h=harness({pending:[prepared()]});await h.run();
 assert.equal(chmods(h).length,0);assert.equal(h.journal[0].status,'skipped');assert.equal(h.journal[0].reason,'INTERRUPTED_REPAIR_NOT_APPLIED');
});

test('disabled policy still safely recovers an earlier prepared repair',async()=>{
 const h=harness({enabled:false,files:{'.env':{mode:0o600},'.env.production':{mode:0o644}},pending:[prepared()],health:false});const result=await h.run();
 assert.equal(result.enabled,false);assert.equal(h.journal[0].status,'rolled_back');assert.deepEqual(chmods(h).map(item=>[path.basename(item[1]),item[2]]),[['.env',0o644]]);
 assert.equal(h.nodes.get(path.join(root,'.env.production')).mode,0o644);
});

test('pending repair with another inode or device is never applied or rolled back',async()=>{
 for(const patch of [{inode:555},{device:9}]){
  const h=harness({files:{'.env':{mode:0o600}},pending:[prepared(patch)]});await h.run();assert.equal(chmods(h).length,0);assert.equal(h.journal[0].status,'failed');
 }
});

test('invalid or unrelated pending journal rows cannot authorize permission changes',async()=>{
 for(const patch of [{rule:'unreviewed_rule'},{target:'../outside.env'},{original_mode:0o244,new_mode:0o200},{original_mode:0o600,new_mode:0o600},{original_mode:0o4644,new_mode:0o600},{new_mode:0o777}]){
  const h=harness({files:{'.env':{mode:0o600}},pending:[prepared(patch)]});await h.run();
  assert.equal(chmods(h).length,0,JSON.stringify(patch));assert.equal(h.journal[0].status,'failed');
  assert.equal(h.calls.some(item=>item[0]==='open'&&!['.env','.env.production'].includes(path.basename(item[1]))),false);
 }
});

test('failed durable journal write prevents every chmod',async()=>{
 const h=harness({prepareError:'JOURNAL_UNAVAILABLE'});const result=await h.run();
 assert.equal(chmods(h).length,0);assert.equal(h.nodes.get(path.join(root,'.env')).mode,0o644);assert.equal(result.error,'AUTO_REPAIR_REQUIRES_REVIEW');
});

test('concurrent owner, inode, device, hard-link or mode change after prepare prevents chmod',async()=>{
 const changes=[node=>{node.uid=9999;},node=>{node.ino=999;},node=>{node.dev=2;},node=>{node.nlink=2;},node=>{node.mode=0o640;},node=>{node.mode|=0o4000;}];
 for(const change of changes){
  const h=harness({onPrepare:({nodes})=>change(nodes.get(path.join(root,'.env')))});await h.run();
  assert.equal(chmods(h).length,0);assert.equal(h.journal[0].status,'failed');
 }
});

test('a prepared target with subsequently added special bits requires review without mutation',async()=>{
 const h=harness({files:{'.env':{mode:0o4600}},pending:[prepared()]});await h.run();
 assert.equal(chmods(h).length,0);assert.equal(h.journal[0].status,'failed');
});

test('a journal finalization outage leaves an earlier durable prepared action recoverable',async()=>{
 const h=harness();const finish=h.store.finish;h.store.finish=async()=>{throw failure('DATABASE_UNAVAILABLE');};
 const result=await h.run();assert.equal(result.error,'AUTO_REPAIR_UNAVAILABLE');assert.equal(h.journal[0].status,'prepared');
 assert.equal(h.nodes.get(path.join(root,'.env')).mode,0o600);assert.equal(chmods(h).length,1);
 h.store.finish=finish;await h.run();assert.equal(h.journal[0].status,'fixed');assert.equal(chmods(h).length,1,'Recovery must verify the earlier change rather than repeating it');
});

test('same inode number at another device cannot replace a target after prepare',async()=>{
 const h=harness({onPrepare:({nodes})=>{const full=path.join(root,'.env');nodes.set(full,{...nodes.get(full),dev:7});}});await h.run();
 assert.equal(chmods(h).length,0);assert.equal(h.journal[0].status,'failed');
});

test('rollback preserves a concurrent administrator permission change',async()=>{
 const h=harness({onHealth:({nodes})=>{nodes.get(path.join(root,'.env')).mode=0o400;return false;}});await h.run();
 assert.deepEqual(chmods(h).map(item=>item[2]),[0o600]);assert.equal(h.nodes.get(path.join(root,'.env')).mode,0o400);assert.equal(h.journal[0].status,'failed');
});

test('post-health identity change cannot be marked fixed',async()=>{
 const h=harness({onHealth:({nodes})=>{nodes.get(path.join(root,'.env')).uid=9999;return true;}});await h.run();
 assert.equal(h.journal[0].status,'failed');assert.equal(h.calls.some(item=>item[0]==='finish'&&item[2]==='fixed'),false);
});

test('only the two fixed environment targets are considered and no secret bytes are read',async()=>{
 const h=harness({files:{'.env':{mode:0o644},'.env.production':{mode:0o644},'unrelated.env':{mode:0o666}}});await h.run();
 assert.deepEqual(chmods(h).map(item=>path.basename(item[1])).sort(),['.env','.env.production']);
 assert.equal(h.nodes.get(path.join(root,'unrelated.env')).mode,0o666);assert.equal(h.calls.some(item=>item[0]==='SECRET_READ'),false);
});

test('symlink, hardlink, foreign owner and unreadable owner are not automatically repaired',async()=>{
 for(const patch of [{symlink:true},{nlink:2},{uid:9999},{mode:0o244}]){
  const h=harness({files:{'.env':patch}});await h.run();assert.equal(chmods(h).length,0);assert.equal(h.journal.length,0);
 }
});

test('changing policy before preparation prevents new repairs',async()=>{
 const h=harness();let checks=0;h.store.config=async()=>({enabled:++checks===1,version:checks});await h.run();
 assert.equal(chmods(h).length,0);assert.equal(h.journal.length,0);
});

test('default health verification only calls the configured loopback health endpoint',async()=>{
 const originalFetch=globalThis.fetch,originalPort=process.env.PORT;let fetched=0;
 try{
  process.env.PORT='3006';globalThis.fetch=async(url,options)=>{
   fetched++;assert.equal(url,'http://127.0.0.1:3006/api/health');assert.equal(options.redirect,'error');assert.ok(options.signal);
   return new Response(JSON.stringify({ok:true,database:'mysql'}),{status:200});
  };
  const h=harness();await h.run({healthCheck:undefined});assert.equal(fetched,1);assert.equal(h.journal[0].status,'fixed');
 }finally{globalThis.fetch=originalFetch;if(originalPort===undefined)delete process.env.PORT;else process.env.PORT=originalPort;}
});

test('default health check rejects redirects, malformed or oversized bodies, and unhealthy database state',async()=>{
 const originalFetch=globalThis.fetch,originalPort=process.env.PORT;
 try{
  process.env.PORT='3006';
  for(const response of [()=>new Response('',{status:302}),()=>new Response('{invalid',{status:200}),()=>new Response('a'.repeat(4097),{status:200}),()=>new Response(JSON.stringify({ok:true,database:'unavailable'}),{status:200})]){
   globalThis.fetch=async()=>response();const h=harness();await h.run({healthCheck:undefined});assert.equal(h.journal[0].status,'rolled_back');assert.equal(h.nodes.get(path.join(root,'.env')).mode,0o644);
  }
  process.env.PORT='not-a-port';globalThis.fetch=async()=>{throw Error('Invalid port must never be requested');};
  const h=harness();await h.run({healthCheck:undefined});assert.equal(h.journal[0].status,'rolled_back');
 }finally{globalThis.fetch=originalFetch;if(originalPort===undefined)delete process.env.PORT;else process.env.PORT=originalPort;}
});

test('an already aborted worker does not prepare or mutate files',async()=>{
 const controller=new AbortController();controller.abort();const h=harness();const result=await h.run({signal:controller.signal});
 assert.equal(result.error,'AUTO_REPAIR_INTERRUPTED');assert.equal(chmods(h).length,0);assert.equal(h.journal.length,0);assert.equal(h.calls.some(item=>item[0]==='health'),false);
});

test('abort after durable preparation leaves the unapplied journal for later recovery',async()=>{
 const controller=new AbortController();const h=harness({files:{'.env':{mode:0o644},'.env.production':{mode:0o644}},onPrepare:()=>controller.abort()});
 const result=await h.run({signal:controller.signal});assert.equal(result.error,'AUTO_REPAIR_INTERRUPTED');assert.equal(chmods(h).length,0);assert.equal(h.journal.length,1);assert.equal(h.journal[0].status,'prepared');
 assert.equal(h.nodes.get(path.join(root,'.env.production')).mode,0o644);assert.equal(h.calls.some(item=>item[0]==='health'),false);
});

test('shutdown during health leaves an applied repair prepared without rollback or another target',async()=>{
 const controller=new AbortController();let shouldAbort=true;
 const h=harness({files:{'.env':{mode:0o644},'.env.production':{mode:0o644}},onHealth:()=>{if(shouldAbort){controller.abort();return false;}return true;}});
 const result=await h.run({signal:controller.signal});assert.equal(result.error,'AUTO_REPAIR_INTERRUPTED');assert.equal(h.journal[0].status,'prepared');
 assert.deepEqual(chmods(h).map(item=>[path.basename(item[1]),item[2]]),[['.env',0o600]]);assert.equal(h.nodes.get(path.join(root,'.env.production')).mode,0o644);
 shouldAbort=false;await h.run();assert.equal(h.journal[0].status,'fixed');assert.equal(h.journal[0].reason,'INTERRUPTED_REPAIR_VERIFIED');
 assert.equal(chmods(h).filter(item=>path.basename(item[1])==='.env').length,1,'Recovery verifies the prior inode without reapplying its chmod');
});

test('default health request receives shutdown cancellation and does not cause a shutdown rollback',async()=>{
 const originalFetch=globalThis.fetch,originalPort=process.env.PORT,controller=new AbortController();let requested=0;
 try{
  process.env.PORT='3006';globalThis.fetch=async(_url,options)=>{
   requested++;assert.ok(options.signal);controller.abort();assert.equal(options.signal.aborted,true);throw new DOMException('Aborted','AbortError');
  };
  const h=harness({files:{'.env':{mode:0o644},'.env.production':{mode:0o644}}});const result=await h.run({healthCheck:undefined,signal:controller.signal});
  assert.equal(requested,1);assert.equal(result.error,'AUTO_REPAIR_INTERRUPTED');assert.equal(h.journal[0].status,'prepared');assert.deepEqual(chmods(h).map(item=>item[2]),[0o600]);assert.equal(h.nodes.get(path.join(root,'.env.production')).mode,0o644);
 }finally{globalThis.fetch=originalFetch;if(originalPort===undefined)delete process.env.PORT;else process.env.PORT=originalPort;}
});
