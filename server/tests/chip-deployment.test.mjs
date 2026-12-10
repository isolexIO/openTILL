import test from 'node:test';
import assert from 'node:assert/strict';
import {chipRepository,chipDeploymentManifest,fetchChipRepository,chipDeploymentZip,queueChipDeployment,getChipDeployment,processChipDeployment} from '../chip-deployment-service.js';
import {parseChipPackage} from '../chip-package-service.js';

const sha='a'.repeat(40),hash='b'.repeat(64),user={id:'user-1',email:'builder@example.com',role:'builder',status:'active'};
const manifest={schema_version:1,runtime:'static',version:'1.2.3',root:'dist',files:['index.html','app.js']};
const pkg={id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',builder_id:'builder-1',sha256:hash,status:'ready',launch_url:`https://main.opentill.io/chip-apps/${hash}/index.html`};
function database({submission={},builder={},account=user}={}){
 const records=new Map([['Builder:builder-1',{id:'builder-1',user_id:user.id,status:'verified',...builder}],['ChipSubmission:submission-1',{id:'submission-1',builder_id:'builder-1',status:'submitted',repository_url:'https://github.com/example/chip',...submission}]]);
 const jobs=new Map(),audits=[];let snapshot;
 const db={records,jobs,audits,account,async query(sql,args=[]){
  if(sql.startsWith('CREATE TABLE'))return[{}];
  if(sql.startsWith('SELECT id,email,role,status'))return[[...(db.account?[{...db.account}]:[])]];
  if(sql.startsWith('SELECT id,record_json')){const record=records.get(args[0]+':'+args[1]);return[[...(record?[{id:record.id,record_json:JSON.stringify(record)}]:[])]];}
  if(sql.startsWith('UPDATE entity_records')){records.set(args[1]+':'+args[2],JSON.parse(args[0]));return[{affectedRows:1}];}
  if(sql.startsWith('SELECT * FROM chip_repository_deployments')){
   const row=sql.includes('WHERE submission_id')?jobs.get(args[0]):[...jobs.values()].find(item=>item.status==='queued');return[[...(row?[{...row}]:[])]];
  }
  if(sql.startsWith('INSERT INTO chip_repository_deployments')){const[submission_id,builder_id,actor_id,request_id,repository_url,status,message]=args;jobs.set(submission_id,{submission_id,builder_id,actor_id,request_id,repository_url,status,message,attempts:0,updated_at:new Date().toISOString()});return[{}];}
  if(sql.startsWith("UPDATE chip_repository_deployments SET status=IF"))return[{}];
  if(sql.startsWith("UPDATE chip_repository_deployments SET status='deploying'")){const row=jobs.get(args[0]);if(row?.request_id!==args[1]||row.status!=='queued'||row.attempts!==args[2])return[{affectedRows:0}];row.status='deploying';row.attempts++;return[{affectedRows:1}];}
  if(sql.startsWith('UPDATE chip_repository_deployments SET status=?')){const[status,message,source_commit,app_version,package_id,package_sha256,id,request_id,attempts]=args;const row=jobs.get(id);if(row?.request_id!==request_id||row.status!=='deploying'||row.attempts!==attempts)return[{affectedRows:0}];Object.assign(row,{status,message,source_commit,app_version,package_id,package_sha256});return[{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO audit_logs')){audits.push(args);return[{}];}
  throw Error('Unexpected query '+sql);
 },async getConnection(){return db;},async beginTransaction(){snapshot=structuredClone({records,jobs});},async commit(){},async rollback(){records.clear();jobs.clear();for(const[k,v]of snapshot.records)records.set(k,v);for(const[k,v]of snapshot.jobs)jobs.set(k,v);},release(){}};
 return db;
}
const prepared=()=>({commit:sha,version:'1.2.3',file:chipDeploymentZip(new Map([['index.html',Buffer.from('<html><body>App</body></html>')]]))});
const worker={fetchRepository:async()=>prepared(),savePackage:async()=>({package:pkg})};

test('repository sources are exact public GitHub URLs or immutable commits',()=>{
 assert.deepEqual(chipRepository('https://github.com/example/chip'),{owner:'example',repo:'chip',commit:null});
 assert.equal(chipRepository(`https://github.com/example/chip/tree/${sha}`).commit,sha);
 for(const value of ['http://github.com/example/chip','https://github.com.evil.test/a/b','https://127.0.0.1/a/b','https://user:password@github.com/a/b','https://github.com/a/b?token=secret','https://github.com/a/b/tree/main','https://github.com/a/b.git','https://github.com/a/b#x','file:///tmp/repo'])assert.throws(()=>chipRepository(value),{status:422},value);
});
test('manifest rejects build commands, server runtimes and unsafe paths',()=>{
 assert.equal(chipDeploymentManifest(manifest).version,'1.2.3');
 for(const candidate of [{...manifest,build:'npm install'},{...manifest,runtime:'python'},{...manifest,root:'../dist'},{...manifest,files:['index.html','.env']},{...manifest,files:['index.html','server.py']},{...manifest,files:['index.html','a/../app.js']},{...manifest,files:['index.html','INDEX.HTML']},{...manifest,files:['app.js']},{...manifest,files:['index.html',...Array.from({length:64},(_,i)=>`${i}.js`)]}])assert.throws(()=>chipDeploymentManifest(candidate),{status:422});
});
test('repository downloads pin every file to one commit and prohibit redirects',async()=>{
 const urls=[];
 const fetchImpl=async(url,options)=>{urls.push(url);assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,undefined);
  const body=url==='https://api.github.com/repos/example/chip'?{private:false,default_branch:'main'}:url.includes('/commits/')?{sha}:url.endsWith('opentill-chip.json')?manifest:url.endsWith('index.html')?'<html><body>App</body></html>':'globalThis.chip=true;';
  return new Response(typeof body==='object'?JSON.stringify(body):body,{status:200});
 };
 const result=await fetchChipRepository('https://github.com/example/chip',{fetchImpl});
 assert.equal(result.commit,sha);assert.equal(result.version,'1.2.3');assert.equal(parseChipPackage(result.file).file_count,2);
 assert.equal(urls.length,5);assert.ok(urls.slice(2).every(url=>url.startsWith(`https://raw.githubusercontent.com/example/chip/${sha}/`)));
});
test('pinned repositories do not resolve a moving branch; missing manifest is actionable',async()=>{
 const urls=[];await assert.rejects(fetchChipRepository(`https://github.com/example/chip/tree/${sha}`,{fetchImpl:async url=>{urls.push(url);return new Response('',{status:404});}}),{status:422});
 assert.deepEqual(urls,[`https://raw.githubusercontent.com/example/chip/${sha}/opentill-chip.json`]);
});
test('repository byte limits are enforced before buffering all content',async()=>{
 await assert.rejects(fetchChipRepository(`https://github.com/example/chip/tree/${sha}`,{fetchImpl:async()=>new Response('{}',{headers:{'content-length':'999999999'}})}),{status:422});
 await assert.rejects(fetchChipRepository(`https://github.com/example/chip/tree/${sha}`,{fetchImpl:async()=>new Response(' '.repeat(65537))}),{status:422});
});
test('queue rejects other Builders, previews, impersonation and suspended profiles',async()=>{
 for(const req of [{user:{...user,id:'other'}},{user:{...user,role:'merchant_owner'}},{user:{...user,is_impersonating:true}},{user,merchantPreview:{}},{user:{...user,demo_session:true}}])await assert.rejects(queueChipDeployment(database(),req,'submission-1'),{status:403});
 await assert.rejects(queueChipDeployment(database({builder:{status:'suspended'}}),{user},'submission-1'),{status:403});
 await assert.rejects(getChipDeployment(database(),{user:{...user,id:'other'}},'submission-1'),{status:403});
});
test('queue is idempotent while pending and never changes catalog or approval',async()=>{
 const db=database();const a=await queueChipDeployment(db,{user},'submission-1'),b=await queueChipDeployment(db,{user},'submission-1');
 assert.equal(a.deployment.status,'queued');assert.equal(b.deployment.status,'queued');assert.equal(db.jobs.size,1);assert.equal(db.audits.length,1);
 assert.equal(db.records.get('ChipSubmission:submission-1').status,'submitted');assert.equal(db.records.size,2);
});
test('unsupported sources preserve submission and produce a useful action status',async()=>{
 const db=database({submission:{repository_url:'https://gitlab.com/example/chip'}});const result=await queueChipDeployment(db,{user},'submission-1');
 assert.equal(result.deployment.status,'action_required');assert.match(result.deployment.message,/github/i);assert.equal(db.records.get('ChipSubmission:submission-1').status,'submitted');
});
test('worker attaches a prepared package to an unreviewed submission, never approves it',async()=>{
 const db=database();await queueChipDeployment(db,{user},'submission-1');assert.equal(await processChipDeployment(db,worker),true);
 const row=db.records.get('ChipSubmission:submission-1');assert.equal(row.package_id,pkg.id);assert.equal(row.status,'submitted');assert.equal(row.app_tested,undefined);assert.equal(row.app_version,'1.2.3');
 assert.equal(db.jobs.get('submission-1').status,'ready');assert.equal(db.jobs.get('submission-1').source_commit,sha);assert.equal(db.records.size,2);
});
test('published release stays untouched while a new package becomes an admin review candidate',async()=>{
 const db=database({submission:{status:'published',app_tested:true,package_id:'existing-reviewed-package'}}),before=structuredClone(db.records.get('ChipSubmission:submission-1'));
 await queueChipDeployment(db,{user},'submission-1');await processChipDeployment(db,worker);
 assert.deepEqual(db.records.get('ChipSubmission:submission-1'),before);assert.equal(db.jobs.get('submission-1').package_id,pkg.id);assert.equal(db.jobs.get('submission-1').status,'ready');
});
test('worker stops if account becomes inactive or submission source changes',async()=>{
 const db=database({account:{...user,status:'disabled'}});await queueChipDeployment(db,{user},'submission-1');await processChipDeployment(db,{...worker,fetchRepository:async()=>assert.fail('must not fetch')});assert.equal(db.jobs.get('submission-1').status,'action_required');
 const changed=database();await queueChipDeployment(changed,{user},'submission-1');changed.records.get('ChipSubmission:submission-1').repository_url='https://github.com/other/repo';await processChipDeployment(changed,{...worker,fetchRepository:async()=>assert.fail('must not fetch')});assert.equal(changed.jobs.get('submission-1').status,'action_required');
});
test('transient network failures retry three times and never expose provider error details',async()=>{
 const db=database();await queueChipDeployment(db,{user},'submission-1');
 for(let i=0;i<3;i++)await processChipDeployment(db,{...worker,fetchRepository:async()=>{throw Error('private network details');}});
 assert.equal(db.jobs.get('submission-1').status,'failed');assert.equal(db.jobs.get('submission-1').attempts,3);assert.doesNotMatch(db.jobs.get('submission-1').message,/private/);assert.equal(db.records.get('ChipSubmission:submission-1').package_id,undefined);
});
test('a recovered newer worker claim cannot be completed or attached by a stale attempt',async()=>{
 const db=database();await queueChipDeployment(db,{user},'submission-1');
 await processChipDeployment(db,{...worker,fetchRepository:async()=>{const job=db.jobs.get('submission-1');job.attempts++;return prepared();}});
 assert.equal(db.records.get('ChipSubmission:submission-1').package_id,undefined);
 assert.equal(db.jobs.get('submission-1').status,'deploying');assert.equal(db.jobs.get('submission-1').attempts,2);
 assert.equal(db.jobs.get('submission-1').package_id,undefined);
});
test('revocation during download or package preparation prevents submission attachment',async()=>{
 const downloading=database();await queueChipDeployment(downloading,{user},'submission-1');
 await processChipDeployment(downloading,{...worker,fetchRepository:async()=>{downloading.account={...user,status:'disabled'};return prepared();},savePackage:async()=>assert.fail('revoked actor must not save package')});
 assert.equal(downloading.records.get('ChipSubmission:submission-1').package_id,undefined);assert.equal(downloading.jobs.get('submission-1').status,'action_required');
 const preparing=database();await queueChipDeployment(preparing,{user},'submission-1');
 await processChipDeployment(preparing,{...worker,savePackage:async()=>{preparing.account={...user,role:'customer'};return {package:pkg};}});
 assert.equal(preparing.records.get('ChipSubmission:submission-1').package_id,undefined);assert.equal(preparing.jobs.get('submission-1').status,'action_required');
});
