import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {deflateRawSync} from 'node:zlib';
import express from 'express';
import {CHIP_PACKAGE_MAX_UPLOAD_BYTES,parseChipPackage,chipPackageCRC32,chipPackageHeaders,chipPackageUrl,storeChipPackageFiles,readChipPackageAsset,readChipPackageManifest,loadOwnedChipPackage,saveChipPackage,assertChipPackageActor} from '../chip-package-service.js';
import {createChipPackageAssets,createChipPackageRouter} from '../chip-package-routes.js';

const html='<html><body><h1>Chip test</h1><script src="https://main.opentill.io/chip-sdk/v1.js"></script></body></html>';
const htmlFile=()=>({originalname:'my-chip.html',buffer:Buffer.from(html)});
const user={id:'builder-user',role:'builder',email:'builder@example.com'};
function zip(entries){
 const local=[],central=[];let offset=0;
 for(const entry of entries){
  const name=Buffer.from(entry.name),data=Buffer.from(entry.content||''),method=entry.method??8,compressed=method===8?deflateRawSync(data):data,flags=entry.flags??0,crc=entry.crc??chipPackageCRC32(data),size=entry.size??data.length;
  const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(flags,6);header.writeUInt16LE(method,8);header.writeUInt32LE(crc,14);header.writeUInt32LE(compressed.length,18);header.writeUInt32LE(size,22);header.writeUInt16LE(name.length,26);
  local.push(header,name,compressed);
  const index=Buffer.alloc(46);index.writeUInt32LE(0x02014b50);index.writeUInt16LE(0x0314,4);index.writeUInt16LE(20,6);index.writeUInt16LE(flags,8);index.writeUInt16LE(method,10);index.writeUInt32LE(crc,16);index.writeUInt32LE(compressed.length,20);index.writeUInt32LE(size,24);index.writeUInt16LE(name.length,28);index.writeUInt32LE(entry.attrs??0,38);index.writeUInt32LE(offset,42);central.push(index,name);offset+=header.length+name.length+compressed.length;
 }
 const index=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
 return {originalname:'dist.zip',buffer:Buffer.concat([...local,index,end])};
}
async function temp(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-chip-packages-'));t.after(async()=>{assert.equal(path.dirname(root),os.tmpdir());assert.ok(path.basename(root).startsWith('opentill-chip-packages-'));await fs.rm(root,{recursive:true,force:true});});return root;}
function database({builder={id:'builder-1',user_id:user.id,status:'verified'},auditFails=false}={}){
 const records=new Map(),audits=[];let snapshot;
 const db={records,audits,async query(sql,args=[]){
  if(sql.startsWith('CREATE TABLE'))return[{}];
  if(sql.startsWith('SELECT id,record_json'))return[[...(builder&&args[1]===builder.id?[{id:builder.id,record_json:JSON.stringify(builder)}]:[])]];
  if(sql.startsWith('SELECT id,builder_id')){
   const result=[...records.values()].find(record=>sql.includes('WHERE id=')?record.id===args[0]&&record.builder_id===args[1]:record.builder_id===args[0]&&record.sha256===args[1]);return[[...(result?[result]:[])]];
  }
  if(sql.startsWith('SELECT COUNT'))return[[{count:records.size,bytes:[...records.values()].reduce((n,v)=>n+v.total_bytes,0)}]];
  if(sql.startsWith('INSERT INTO chip_app_packages')){const[id,builder_id,owner_user_id,sha256,status,file_count,total_bytes]=args;records.set(id,{id,builder_id,owner_user_id,sha256,status,file_count,total_bytes});return[{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){if(auditFails)throw Error('Audit unavailable');audits.push(args);return[{}];}
  throw Error('Unexpected query: '+sql);
 },async getConnection(){return db;},async beginTransaction(){snapshot=new Map(records);},async commit(){},async rollback(){records.clear();for(const[k,v]of snapshot)records.set(k,v);},release(){}};
 return db;
}

test('HTML and built ZIP packages produce deterministic immutable file manifests',()=>{
 const single=parseChipPackage(htmlFile());assert.equal(single.file_count,1);assert.equal(single.total_bytes,Buffer.byteLength(html));assert.equal(single.files.get('index.html').toString(),html);assert.equal(single.sha256.length,64);
 const bundle=parseChipPackage(zip([{name:'assets/',method:0},{name:'assets/app.js',content:'console.log("app")'},{name:'index.html',content:html}]));
 assert.equal(bundle.file_count,2);assert.equal(bundle.files.get('assets/app.js').toString(),'console.log("app")');
 assert.equal(parseChipPackage(zip([{name:'index.html',content:html},{name:'assets/app.js',content:'console.log("app")'}])).sha256,bundle.sha256);
 assert.notEqual(parseChipPackage({originalname:'x.html',buffer:Buffer.from(html+'changed')}).sha256,single.sha256);
});
test('packages reject absolute/traversal/hidden/config/server-code/source-map and reserved metadata paths',()=>{
 for(const name of ['../index.html','/index.html','a/../secret.js','a\\app.js','.env','a/.secret.json','a//app.js','index.php','server.py','.htaccess','assets/app.js.map','package-manifest.json','a%2fscript.js','a;script.js'])assert.throws(()=>parseChipPackage(zip([{name:'index.html',content:html},{name,content:'x'}])),{status:400},name);
});
test('ZIP rejects links, duplicate paths, encryption, corrupt checksums and unsupported methods',()=>{
 for(const addition of [{name:'link.js',attrs:(0xa1ff<<16)>>>0},{name:'INDEX.HTML'},{name:'secret.js',flags:1},{name:'bad.js',crc:123},{name:'bad.js',method:99}])assert.throws(()=>parseChipPackage(zip([{name:'index.html',content:html},{...addition,content:'bad'}])),{status:400});
 assert.throws(()=>parseChipPackage(zip([{name:'index.html',content:html},{name:'a.js',content:'x'},{name:'a.js/child.js',content:'x'}])),{status:400});
});
test('ZIP and HTML enforce count, size and decompression bounds before storage',()=>{
 assert.throws(()=>parseChipPackage({originalname:'x.html',buffer:Buffer.alloc(CHIP_PACKAGE_MAX_UPLOAD_BYTES+1)}),{status:400});
 assert.throws(()=>parseChipPackage(zip([{name:'index.html',content:html},{name:'bomb.js',content:'a'.repeat(1000),size:1}])),{status:400});
 assert.throws(()=>parseChipPackage(zip([{name:'index.html',content:html},{name:'large.js',size:CHIP_PACKAGE_MAX_UPLOAD_BYTES+1}])),{status:400});
 assert.throws(()=>parseChipPackage(zip(Array.from({length:501},(_,i)=>({name:i?'x'+i+'.js':'index.html',content:html})))),{status:400});
 assert.throws(()=>parseChipPackage({originalname:'x.zip',buffer:Buffer.from('bad zip')}),{status:400});
 assert.throws(()=>parseChipPackage(zip([{name:'dist/index.html',content:html}])),{status:400});
 assert.throws(()=>parseChipPackage({originalname:'x.html',buffer:Buffer.from([255,254,255])}),{status:400});
});
test('private package storage is immutable and only manifest-listed files can be served',async t=>{
 const storageRoot=await temp(t),bundle=parseChipPackage(zip([{name:'index.html',content:html},{name:'assets/app.js',content:'export default 1'}]));
 await storeChipPackageFiles(bundle,{storageRoot});await storeChipPackageFiles(bundle,{storageRoot});
 assert.equal((await readChipPackageAsset(bundle.sha256,'index.html',{storageRoot})).content.toString(),html);
 assert.equal((await readChipPackageAsset(bundle.sha256,'assets/app.js',{storageRoot})).content_type,'text/javascript; charset=utf-8');
 await assert.rejects(readChipPackageAsset(bundle.sha256,'package-manifest.json',{storageRoot}),{status:404});
 await assert.rejects(readChipPackageAsset(bundle.sha256,'../../outside.html',{storageRoot}),{status:404});
 await assert.rejects(readChipPackageAsset(bundle.sha256,'other.html',{storageRoot}),{status:404});
 await fs.writeFile(path.join(storageRoot,bundle.sha256,'index.html'),'tampered');
 await assert.rejects(readChipPackageAsset(bundle.sha256,'index.html',{storageRoot}),{status:409});
});
test('manifest tampering and missing package roots fail closed',async t=>{
 const storageRoot=await temp(t),bundle=parseChipPackage(htmlFile());await storeChipPackageFiles(bundle,{storageRoot});
 await fs.writeFile(path.join(storageRoot,bundle.sha256,'package-manifest.json'),JSON.stringify({sha256:bundle.sha256,files:[{path:'../../x',sha256:'a'.repeat(64),size:1}]}));
 await assert.rejects(readChipPackageManifest(bundle.sha256,{storageRoot}),{status:409});
 await assert.rejects(readChipPackageManifest('b'.repeat(64),{storageRoot}),{status:404});
});
test('package headers force opaque sandbox for top-level HTML and all asset responses',()=>{
 const sha='a'.repeat(64),headers=chipPackageHeaders(sha),csp=headers['Content-Security-Policy'];
 assert.match(csp,/sandbox allow-scripts allow-forms;/);assert.ok(!csp.includes('allow-same-origin'));assert.match(csp,/frame-ancestors https:\/\/main.opentill.io https:\/\/node1.opentill.io/);assert.match(csp,/form-action 'none'/);assert.match(csp,/worker-src 'none'/);assert.match(csp,/base-uri 'none'/);
 assert.match(csp,new RegExp('connect-src https://main.opentill.io/chip-apps/'+sha+'/ https://node1.opentill.io/chip-apps/'+sha+'/'));
 assert.ok(!csp.includes('/api/'));assert.ok(!csp.includes('unsafe-eval'));assert.equal(headers['Access-Control-Allow-Origin'],'*');assert.equal(headers['Access-Control-Allow-Credentials'],undefined);assert.equal(headers['Cache-Control'],'no-store');assert.match(headers['X-Robots-Tag'],/noindex/);assert.equal(headers['X-Content-Type-Options'],'nosniff');
 assert.match(chipPackageHeaders()['Content-Security-Policy'],/connect-src 'none'/);
});
test('package actor and Builder ownership reject staff, previews, demo, impersonation and foreign profiles',async t=>{
 for(const req of [{},{user:{...user,role:'customer'}},{user:{...user,is_impersonating:true}},{user:{...user,demo_session:true}},{user,merchantContext:{}}])assert.throws(()=>assertChipPackageActor(req),{status:req.user?403:401});
 const storageRoot=await temp(t);
 await assert.rejects(saveChipPackage(database(),{user:{...user,id:'other'}},'builder-1',htmlFile(),{storageRoot}),{status:403});
 await assert.rejects(saveChipPackage(database({builder:{id:'builder-1',user_id:user.id,status:'suspended'}}),{user},'builder-1',htmlFile(),{storageRoot}),{status:403});
});
test('upload creates owned package and audit, is idempotent, and never creates a catalog approval',async t=>{
 const storageRoot=await temp(t),db=database();
 const first=await saveChipPackage(db,{user,ip:'127.0.0.1'},'builder-1',htmlFile(),{storageRoot});assert.equal(first.created,true);assert.equal(first.package.owner_user_id,user.id);assert.equal(first.package.builder_id,'builder-1');assert.equal(first.package.status,'ready');assert.equal(first.package.launch_url,chipPackageUrl(first.package.sha256));assert.equal(first.package.app_tested,undefined);assert.equal(db.audits[0][1],'chip.package.uploaded');
 const repeat=await saveChipPackage(db,{user},'builder-1',htmlFile(),{storageRoot});assert.equal(repeat.created,false);assert.equal(repeat.package.id,first.package.id);assert.equal(db.records.size,1);assert.equal(db.audits.length,1);
 const owned=await loadOwnedChipPackage(db,first.package.id,{builderId:'builder-1',user,storageRoot});assert.equal(owned.id,first.package.id);
 await assert.rejects(loadOwnedChipPackage(db,first.package.id,{builderId:'other',storageRoot}),{status:409});
 await assert.rejects(loadOwnedChipPackage(db,first.package.id,{builderId:'builder-1',user:{...user,id:'foreign'},storageRoot}),{status:403});
});
test('live administrator can attach package to chosen Builder; failed audit rolls back ownership record',async t=>{
 const storageRoot=await temp(t),db=database(),admin={id:'admin-1',role:'super_admin'};
 assert.equal((await saveChipPackage(db,{user:admin},'builder-1',htmlFile(),{storageRoot})).package.builder_id,'builder-1');
 const broken=database({auditFails:true});await assert.rejects(saveChipPackage(broken,{user},'builder-1',htmlFile(),{storageRoot}),/Audit unavailable/);assert.equal(broken.records.size,0);
});
test('HTTP assets preserve opaque CSP/CORS before API policy and never fall through to the SPA',async t=>{
 const storageRoot=await temp(t),bundle=parseChipPackage(zip([{name:'index.html',content:html},{name:'assets/app.js',content:'export default 1'}]));await storeChipPackageFiles(bundle,{storageRoot});
 const sdkPath=path.join(storageRoot,'sdk.js');await fs.writeFile(sdkPath,'window.openTILLChip = {};');
 const app=express();app.use((_req,res,next)=>{res.set('X-Frame-Options','SAMEORIGIN').set('Access-Control-Allow-Credentials','true');next();});app.use(createChipPackageAssets({storageRoot,sdkPath}));app.use((_req,res)=>res.status(418).send('SPA fallback'));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const response=await fetch(base+'/chip-apps/'+bundle.sha256+'/index.html',{headers:{Origin:'null'}});assert.equal(response.status,200);assert.equal(await response.text(),html);assert.equal(response.headers.get('x-frame-options'),null);assert.equal(response.headers.get('access-control-allow-credentials'),null);assert.equal(response.headers.get('access-control-allow-origin'),'*');assert.match(response.headers.get('content-security-policy'),/^sandbox allow-scripts allow-forms/);
 const js=await fetch(base+'/chip-apps/'+bundle.sha256+'/assets/app.js',{headers:{Origin:'null'}});assert.match(js.headers.get('content-type'),/javascript/);assert.equal(js.status,200);
 for(const suffix of ['/missing.html','/package-manifest.json','/index.html?query=1'])assert.equal((await fetch(base+'/chip-apps/'+bundle.sha256+suffix)).status,404);
 assert.equal((await fetch(base+'/chip-apps/missing')).status,404);assert.equal((await fetch(base+'/chip-apps/'+bundle.sha256+'/index.html',{method:'POST'})).status,405);
 assert.equal((await fetch(base+'/chip-apps/'+bundle.sha256+'/assets/app.js',{method:'OPTIONS',headers:{Origin:'null'}})).status,204);
 const sdk=await fetch(base+'/chip-sdk/v1.js',{headers:{Origin:'null'}});assert.equal(sdk.status,200);assert.equal(await sdk.text(),'window.openTILLChip = {};');assert.equal(sdk.headers.get('access-control-allow-origin'),'*');assert.equal(sdk.headers.get('access-control-allow-credentials'),null);assert.match(sdk.headers.get('content-type'),/javascript/);assert.equal(sdk.headers.get('cache-control'),'no-store');
 assert.equal((await fetch(base+'/chip-sdk/v1.js',{method:'OPTIONS',headers:{Origin:'null'}})).status,204);assert.equal((await fetch(base+'/chip-sdk/v1.js',{method:'POST'})).status,405);assert.equal((await fetch(base+'/chip-sdk/unknown.js')).status,418);
});
test('HTTP package upload accepts only authenticated scoped file submissions',async t=>{
 const storageRoot=await temp(t),db=database(),app=express();
 app.use(createChipPackageRouter({db,storageRoot,auth:(req,res,next)=>{if(req.headers['x-test-auth']!=='yes')return res.status(401).end();req.user=user;next();}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const url='http://127.0.0.1:'+server.address().port+'/api/builder/chip-packages';
 assert.equal((await fetch(url,{method:'POST'})).status,401);
 const form=new FormData();form.append('builder_id','builder-1');form.append('file',new Blob([html],{type:'text/html'}),'index.html');
 const response=await fetch(url,{method:'POST',headers:{'x-test-auth':'yes'},body:form});const body=await response.json();assert.equal(response.status,201,body.error);assert.equal(body.success,true);assert.equal(body.package_id,body.package.id);assert.equal(body.launch_url,chipPackageUrl(body.package.sha256));
});
