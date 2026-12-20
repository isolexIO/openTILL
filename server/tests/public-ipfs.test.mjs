import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PDFDocument} from 'pdf-lib';
import {validatePublication,admin,checkPolicy,content,publish,publicGuideFile,configOf} from '../public-ipfs.js';
import {validCID,digest} from '../public-kubo.js';
import {openTILL} from '../../src/api/openTILLClient.js';

const policy={enabled:true,images:true,documents:true,network:false,version:1};
const make=(originalname,mimetype,value)=>({originalname,mimetype,buffer:Buffer.from(value)});
const cid='bafkrei'+'a'.repeat(52);
const req={user:{id:'staff',role:'super_admin',status:'active'}};
const dbWith=user=>({query:async()=>[[user]]});
test('IPFS management requires an active matching administrator, never preview or demo',async()=>{
 await admin(req,dbWith(req.user));
 await assert.rejects(admin({},{}),{status:401});
 for(const user of [{...req.user,role:'merchant_admin'},{...req.user,role:'admin'},{...req.user,status:'disabled'},{...req.user,profile:{is_demo:'1'}}]){
  await assert.rejects(admin(req,dbWith(user)),{status:403});
  await assert.rejects(admin({user},dbWith(user)),{status:403});
 }
 for(const key of ['actor','merchantPreview','demoSession','merchantContext','is_impersonating'])await assert.rejects(admin({...req,[key]:true},dbWith(req.user)),{status:403});
});
test('network sharing needs explicit confirmation on activation',()=>{
 assert.deepEqual(configOf({enabled:1,images:1,documents:1,network:0,version:1}),policy);
 for(const invalid of [{...policy,network:'1'},{...policy,network:true},{...policy,network:true,shareConfirmed:1}])assert.throws(()=>checkPolicy(invalid,policy),{status:400});
 checkPolicy({...policy,network:true,shareConfirmed:true},policy);
 checkPolicy(policy,{...policy,network:true});
});
test('snapshot is the public guide, separate from restricted operations',async()=>{
 const file=await validatePublication(await publicGuideFile(),policy);
 assert.deepEqual(file.bytes,await readFile(new URL('../../docs/opentill-user-guide.md',import.meta.url)));
 assert.match(file.bytes.toString(),/IPFS/);
 assert.doesNotMatch(file.bytes.toString(),/Manage public IPFS files|Share all pins/);
 assert.equal((await validatePublication(make('Guide.md','text/plain','Sample instructions'),policy)).mime,'text/markdown');
 for(const key of ['enabled','documents'])await assert.rejects(validatePublication(await publicGuideFile(),{...policy,[key]:false}),{status:409});
});
test('public file validation excludes sensitive and unsupported content',async()=>{
 for(const file of [make('receipt.pdf','application/pdf','hi'),make('wallet-backup.txt','text/plain','a'),make('art.png','image/png','text'),
  make('contact.txt','text/plain','Invoice number 8837'),make('contact.txt','text/plain','Receipt #123'),
  make('document.pdf','application/pdf','%PDF-xyz%%EOF'),make('bad.md','text/markdown','<script>'),
  make('bad.svg','image/svg+xml','<svg/>'),make('../notes.txt','text/plain','ok'),make('x.txt','text/plain','a'.repeat(10485761)),
  make('tax-return.txt','text/plain','x'),make('a.txt','text/plain','password=example')])await assert.rejects(validatePublication(file,policy));
});
test('validates artwork and flat PDFs, rejects active PDF documents',async()=>{
 const img=make('art.png','image/png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9uoAAAAASUVORK5CYII=','base64'));
 assert.equal((await validatePublication(img,policy)).mime,'image/png');
 await assert.rejects(validatePublication(img,{...policy,images:false}),{status:409});
 const pdf=await PDFDocument.create();pdf.addPage();
 const file=async()=>make('info.pdf','application/pdf',await pdf.save());
 assert.equal((await validatePublication(await file(),policy)).mime,'application/pdf');
 pdf.addJavaScript('sample','');
 await assert.rejects(validatePublication(await file(),policy),{status:400});
});
test('published bytes must match the registered hash even for cache hits',async()=>{
 const bytes=Buffer.from('safe');
 const row={cid,size_bytes:4,sha256:digest(bytes),mime:'text/plain'};
 let calls=0;
 const store={readPin:async()=>{calls++;return bytes;}};
 for(const value of ['x',cid+'/etc',cid+' ',undefined,'--help',cid.toUpperCase()]){
  assert.equal(validCID(value),false);
  await assert.rejects(content({...row,cid:value},store),{status:404});
 }
 assert.equal(calls,0);
 await Promise.all([content(row,store),content(row,store)]);
 assert.equal(calls,1);
 await assert.rejects(content({...row,sha256:'invalid'},store),{status:503});
});
test('deduplicate before pinning, stop at quota and record publication',async()=>{
 const calls=[];
 const store={pin:async()=>{calls.push('pin');return cid;}};
 const file=make('public.txt','text/plain','news');
 const db={query:async sql=>{calls.push(sql);return [sql.includes('COUNT')?[{n:0,used:0}]:[]];}};
 assert.equal((await publish(db,req,policy,file,'brochure',store)).cid,cid);
 assert.equal(calls.filter(x=>x==='pin').length,1);
 assert.match(calls.at(-1),/audit_logs/);
 assert.equal((await publish(dbWith({cid}),req,policy,file,'brochure',store)).cid,cid);
 await assert.rejects(publish({query:async sql=>[sql.includes('COUNT')?[{n:250,used:0}]:[]]},req,policy,file,'brochure',store),{status:409});
 assert.equal(calls.filter(x=>x==='pin').length,1);
});
test('expired session checks stop reusing a rejected token without clearing a fresh login or preview',async t=>{
 const memory=new Map();
 const localStorage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 const key='opentill_access_token',original=globalThis.window;
 globalThis.window={localStorage,sessionStorage:localStorage};
 t.after(()=>{if(original===undefined)delete globalThis.window;else globalThis.window=original;});
 let fresh=false;
 t.mock.method(globalThis,'fetch',async()=>{if(fresh)memory.set(key,'fresh');return new Response(JSON.stringify({error:'Sign-in required'}),{status:401,headers:{'content-type':'application/json'}});});
 memory.set(key,'expired');
 await assert.rejects(openTILL.auth.me(),{status:401});assert(!memory.has(key));
 memory.set(key,'preview');memory.set('opentill_preview_original_token','original');
 await assert.rejects(openTILL.auth.me(),{status:401});assert.equal(memory.get(key),'preview');
 memory.delete('opentill_preview_original_token');fresh=true;memory.set('pinSessionToken','current');
 await assert.rejects(openTILL.auth.me(),{status:401});assert.equal(memory.get(key),'fresh');assert.equal(memory.get('pinSessionToken'),'current');
});

