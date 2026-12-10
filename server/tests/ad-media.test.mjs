import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {PassThrough} from 'node:stream';
import {validateAdMedia,storeAdMedia,MAX_AD_MEDIA_BYTES} from '../ad-media.js';
import {createAdMediaRouter} from '../ad-media-routes.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNfoAAAAASUVORK5CYII=','base64');
const file=(buffer=png,mimetype='image/png')=>({buffer,mimetype,originalname:'../../evil.svg'});
const actor={kind:'user',id:'11111111-1111-4111-8111-111111111111',ownerKey:'user:11111111-1111-4111-8111-111111111111'};
function database({failInsert=false}={}){
  const calls=[],state={committed:false,rolledBack:false};
  const conn={beginTransaction:async()=>{},commit:async()=>{state.committed=true;},rollback:async()=>{state.rolledBack=true;},release:()=>{},query:async(sql,args)=>{calls.push({sql,args});if(failInsert&&sql.startsWith('INSERT INTO uploads'))throw Error('storage failure');return [{affectedRows:1}];}};
  return {calls,state,getConnection:async()=>conn};
}
test('media bytes determine accepted format; spoofed MIME, SVG, HTML and oversized files reject',()=>{
  assert.deepEqual(validateAdMedia(file()),{type:'image',extension:'.png',content_type:'image/png',size:png.length,sha256:'5fee50840578c3aa2bc2d45cca3398533ddf689f049a98c5eb98118c9d4cf196'});
  for(const candidate of [file(png,'image/jpeg'),file(Buffer.from('<svg onload="alert(1)"/>'),'image/png'),file(Buffer.from('<html>ad</html>'),'image/png'),file(png,'image/svg+xml'),file(Buffer.alloc(0)),file(Buffer.alloc(MAX_AD_MEDIA_BYTES+1))])assert.throws(()=>validateAdMedia(candidate),error=>[400,413,415].includes(error.status));
});
test('truncated media and forged PNG dimensions cannot be stored',()=>{
  assert.throws(()=>validateAdMedia(file(png.subarray(0,30))),error=>error.status===400);
  const huge=Buffer.from(png);huge.writeUInt32BE(100000,16);assert.throws(()=>validateAdMedia(file(huge)),error=>error.status===400);
});
test('upload storage uses canonical generated filename and records trusted owner separately from client filename',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-ad-media-'));
  try{
    const db=database(),result=await storeAdMedia({actor,file:file(),db,directory,req:{user:{id:actor.id}}});
    assert.equal(result.success,true);assert.match(result.url,/^\/api\/uploads\/[a-f0-9-]{36}$/);
    assert.deepEqual(await fs.readdir(directory),[result.id+'.png']);
    const uploaded=db.calls.find(call=>call.sql.startsWith('INSERT INTO uploads'));
    assert.equal(uploaded.args[1],actor.id);assert.equal(uploaded.args[2],'evil.svg');assert.equal(uploaded.args[3],result.id+'.png');assert.equal(uploaded.args[4],'image/png');
    const media=db.calls.find(call=>call.sql.startsWith('INSERT INTO entity_records'));const record=JSON.parse(media.args[2]);
    assert.equal(media.args[0],'AdMedia');assert.equal(record.owner_key,actor.ownerKey);assert.equal(record.url,result.url);assert.equal(db.state.committed,true);
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
test('PIN customers retain customer ownership and do not claim a platform user ID',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-ad-media-'));
  try{
    const db=database(),customer={kind:'customer',id:'customer-a',ownerKey:'customer:customer-a'};
    await storeAdMedia({actor:customer,file:file(),db,directory});
    assert.equal(db.calls.find(call=>call.sql.startsWith('INSERT INTO uploads')).args[1],null);
    assert.equal(JSON.parse(db.calls.find(call=>call.sql.startsWith('INSERT INTO entity_records')).args[2]).owner_key,customer.ownerKey);
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
test('database failure rolls back upload metadata and removes the new media file',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-ad-media-'));
  try{const db=database({failInsert:true});await assert.rejects(storeAdMedia({actor,file:file(),db,directory}),/storage failure/);assert.equal(db.state.rolledBack,true);assert.deepEqual(await fs.readdir(directory),[]);}finally{await fs.rm(directory,{recursive:true,force:true});}
});
test('missing or mismatched trusted actor cannot create files or acquire database connection',async()=>{
  for(const bad of [null,{...actor,ownerKey:'user:other'},{...actor,kind:'admin'}])await assert.rejects(storeAdMedia({actor:bad,file:file(),db:{getConnection:async()=>{throw Error('must not run');}}}),error=>error.status===401);
});
test('media endpoint rejects unauthorized requests before file parsing and rejects extra form fields',async()=>{
  const router=createAdMediaRouter({authorize:()=>{throw Object.assign(Error('denied'),{status:403});},db:{getConnection:async()=>{throw Error('must not run');}}});
  const route=router.stack.find(layer=>layer.route?.path==='/api/ads/media').route;
  let code,body,parsed=false;const response={set(){return this;},status(value){code=value;return this;},json(value){body=value;return this;}};
  await route.stack[1].handle({},response,()=>{parsed=true;});assert.equal(code,403);assert.equal(body.error,'denied');assert.equal(parsed,false);
  const boundary='ad-test-boundary',payload=Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="owner_key"\r\n\r\nuser:other\r\n--${boundary}--\r\n`),req=new PassThrough();
  req.method='POST';req.headers={'content-type':`multipart/form-data; boundary=${boundary}`,'content-length':String(payload.length)};
  await new Promise((resolve,reject)=>{route.stack[2].handle(req,{status(value){code=value;return this;},json(value){body=value;resolve();}},()=>reject(Error('Unexpected upload authorization')));req.end(payload);});
  assert.equal(code,400);assert.match(body.error,/without additional form fields/);
});
test('multipart handler accepts one real PNG file and forwards its bytes without requiring legacy file_url',async()=>{
  const router=createAdMediaRouter(),handler=router.stack.find(layer=>layer.route?.path==='/api/ads/media').route.stack[2].handle;
  const boundary='ad-image-boundary',payload=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ad.png"\r\nContent-Type: image/png\r\n\r\n`),png,Buffer.from(`\r\n--${boundary}--\r\n`)]),req=new PassThrough();
  req.method='POST';req.headers={'content-type':`multipart/form-data; boundary=${boundary}`,'content-length':String(payload.length)};
  await new Promise((resolve,reject)=>{handler(req,{status(value){return {json:body=>reject(Error(`Upload returned ${value}: ${body.error}`))};}},resolve);req.end(payload);});
  assert.deepEqual(req.file.buffer,png);assert.equal(req.file.mimetype,'image/png');assert.equal(validateAdMedia(req.file).type,'image');
});
