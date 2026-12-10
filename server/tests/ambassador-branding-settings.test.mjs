// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import pool from '../db.js';
import {getAmbassadorBranding,saveAmbassadorBranding,uploadAmbassadorFavicon,validateBrandingPatch,validateBrandingUrl,validateFaviconPng,MAX_BRANDING_ICON_BYTES} from '../ambassador-branding.js';
import {createAmbassadorBrandingRouter} from '../ambassador-branding-routes.js';
after(()=>pool.end());

const alice={id:'alice',status:'active',role:'ambassador',profile:{ambassador_id:'amb-a'}};
const bob={id:'bob',status:'active',role:'dealer_admin',profile:{dealer_id:'legacy-b'}};
const admin={id:'admin',status:'active',role:'super_admin',profile:{}};
const request=(user=alice,id='amb-a',body={favicon_url:'/api/uploads/11111111-2222-3333-4444-555555555555'})=>({user,params:{id},body,ip:'127.0.0.1'});
function store({users=[alice,bob,admin],records={
  'amb-a':{id:'amb-a',user_id:'alice',favicon_url:'https://example.com/old.png',logo_url:'https://example.com/logo.png',primary_color:'#123456',secondary_color:'#abcdef',commission_percent:60,north_appsubmit:{source:'424242.1'},private_key:'never expose'},
  'amb-b':{id:'amb-b',legacy_dealer_id:'legacy-b',user_id:'bob',favicon_url:''},
},failAudit=false,failUpload=false,onLock}={}) {
 const state={records:structuredClone(records),users:structuredClone(users),uploads:[],audits:[],writes:0};
 let lock=Promise.resolve();
 const query=async(sql,values)=>{
   if(sql.startsWith('SELECT id,role,status,profile FROM users'))return [[state.users.find(user=>user.id===values[0])].filter(Boolean)];
   if(sql.startsWith('SELECT id,record_json FROM entity_records')) {
     let entries=Object.entries(state.records);
     if(sql.includes("'$.user_id'"))entries=entries.filter(([,record])=>record.user_id===values[0]);
     else if(sql.includes("'$.legacy_dealer_id'"))entries=entries.filter(([,record])=>record.legacy_dealer_id===values[0]);
     else entries=entries.filter(([id])=>id===values[0]);
     return [entries.slice(0,sql.includes('LIMIT 2')?2:1).map(([id,record])=>({id,record_json:JSON.stringify(record)}))];
   }
   if(sql.startsWith('UPDATE entity_records')){state.records[values[1]]=JSON.parse(values[0]);state.writes++;return [{}];}
   if(sql.startsWith('INSERT INTO uploads')){if(failUpload)throw Error('Upload DB unavailable');state.uploads.push(values);return [{}];}
   if(sql.startsWith('INSERT INTO audit_logs')){if(failAudit)throw Error('Audit unavailable');state.audits.push(values);return [{}];}
   throw Error('Unexpected test query: '+sql);
 };
 return {state,query,getConnection:async()=>{
   let unlock,before;
   return {beginTransaction:async()=>{},query:async(sql,values)=>{
     if(sql.startsWith('SELECT id,role,status,profile FROM users')){
       assert.match(sql,/FOR UPDATE$/);const preceding=lock;lock=new Promise(resolve=>{unlock=resolve;});await preceding;
       if(onLock)onLock(state);before=structuredClone({records:state.records,uploads:state.uploads,audits:state.audits,writes:state.writes});
     }
     if(sql.startsWith('UPDATE'))assert.ok(unlock,'Write must follow account and profile locks');
     return query(sql,values);
   },commit:async()=>{},rollback:async()=>{if(before)Object.assign(state,before);},release:()=>unlock?.()};
 }};
}
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;}return (crc^0xffffffff)>>>0;}
function chunk(type,data){const name=Buffer.from(type),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([length,name,data,crc]);}
function png(width=32,height=width){const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(Buffer.alloc((width*4+1)*height))),chunk('IEND',Buffer.alloc(0))]);}

test('own canonical, actual owner and unambiguous legacy profiles can read branding only',async()=>{
 const db=store();
 for(const [user,id] of [[alice,'amb-a'],[bob,'amb-b'],[{...alice,profile:{}},'amb-a']]){
   const useDb=user.profile.ambassador_id===undefined&&user.id==='alice'?store({users:[user]}):db;
   const result=await getAmbassadorBranding(request(user,id),useDb);
   assert.equal(result.dealer.id,id);assert.equal(result.success,true);
   assert.equal(result.dealer.user_id,undefined);assert.equal(result.dealer.commission_percent,undefined);assert.equal(result.dealer.private_key,undefined);
 }
});
test('foreign profiles, incompatible roles, suspended users and preview contexts are denied',async()=>{
 const db=store();
 await assert.rejects(getAmbassadorBranding(request(alice,'amb-b'),db),error=>error.status===403);
 for(const role of ['customer','merchant_owner','dealer_staff'])await assert.rejects(getAmbassadorBranding(request({...alice,role}),db),error=>error.status===403);
 for(const extra of [{merchantPreview:true},{actor:{id:'root'}},{user:{...alice,is_impersonating:true}}]){
   await assert.rejects(getAmbassadorBranding({...request(),...extra},db),error=>error.status===403);
   await assert.rejects(saveAmbassadorBranding({...request(),...extra},db),error=>error.status===403);
 }
 await assert.rejects(saveAmbassadorBranding(request({...alice,status:'suspended'}),db),error=>error.status===401);
 await assert.rejects(saveAmbassadorBranding(request(),store({users:[]})),error=>error.status===401);
});
test('all platform admin roles can explicitly target a profile without widening owner access',async()=>{
 for(const role of ['root_admin','super_admin','admin']){
   const user={...admin,role};const db=store({users:[user]});
   assert.equal((await saveAmbassadorBranding(request(user,'amb-b'),db)).dealer.id,'amb-b');
 }
 const db=store({records:{'amb-a':{id:'amb-a',user_id:'bob'}}});
 await assert.rejects(saveAmbassadorBranding(request(),db),error=>error.status===403);
});
test('legacy aliases must resolve uniquely and cannot grant another owner access',async()=>{
 const user={...bob,profile:{dealer_id:'legacy-b'}};
 const records={'amb-b':{legacy_dealer_id:'legacy-b'},'amb-c':{legacy_dealer_id:'legacy-b'}};
 await assert.rejects(getAmbassadorBranding(request(user,'amb-b'),store({users:[user],records})),error=>error.status===403);
 const one=store({users:[user],records:{'amb-b':records['amb-b']}});
 assert.equal((await getAmbassadorBranding(request(user,'amb-b'),one)).dealer.id,'amb-b');
 const stolen=store({users:[user],records:{'amb-b':{legacy_dealer_id:'legacy-b',user_id:'alice'}}});
 await assert.rejects(getAmbassadorBranding(request(user,'amb-b'),stolen),error=>error.status===403);
});
test('branding patches reject identity, payout, status and unexpected fields',()=>{
 for(const key of ['id','user_id','wallet_address','commission_percent','north_appsubmit','status','name'])assert.throws(()=>validateBrandingPatch({[key]:'forged'}),error=>error.status===400);
 for(const body of [null,[],{},true,{primary_color:'red'},{primary_color:'#123'},{secondary_color:'#12345g'},{favicon_url:1}])assert.throws(()=>validateBrandingPatch(body),error=>error.status===400);
 assert.deepEqual(validateBrandingPatch({favicon_url:'',primary_color:'#Aabb09'}),{favicon_url:'',primary_color:'#Aabb09'});
});
test('image URLs accept HTTP(S) or UUID upload paths and reject unsafe schemes and credentials',()=>{
 for(const value of ['https://example.com/icon.png?version=2','http://example.com/icon.png','/api/uploads/11111111-2222-3333-4444-555555555555',''])assert.equal(validateBrandingUrl(value),value);
 for(const value of ['data:image/png;base64,a','javascript:alert(1)','file:///tmp/icon.png','C:\\Desktop\\icon.png','//example.com/icon.png','/other/icon.png','/api/uploads/../secret','https://name:password@example.com/icon.png','https://example.com/\\icon.png','https://example.com/\nicon.png','https://example.com/'+'a'.repeat(2048)])assert.throws(()=>validateBrandingUrl(value),error=>error.status===400,value);
});
test('save merges only branding into the latest locked profile and audits it',async()=>{
 const db=store({onLock:state=>{state.records['amb-a'].commission_percent=73;state.records['amb-a'].north_appsubmit={source:'424242.7'};}});
 const result=await saveAmbassadorBranding(request(),db);
 assert.equal(result.dealer.favicon_url,request().body.favicon_url);
 assert.equal(db.state.records['amb-a'].commission_percent,73);
 assert.deepEqual(db.state.records['amb-a'].north_appsubmit,{source:'424242.7'});
 assert.deepEqual(JSON.parse(db.state.audits[0][5]),{fields:['favicon_url']});
 assert.equal(result.dealer.commission_percent,undefined);
});
test('concurrent branding patches preserve each other and audit failure rolls back',async()=>{
 const db=store();await Promise.all([saveAmbassadorBranding(request(alice,'amb-a',{favicon_url:'https://example.com/new.png'}),db),saveAmbassadorBranding(request(alice,'amb-a',{primary_color:'#112233'}),db)]);
 assert.equal(db.state.records['amb-a'].favicon_url,'https://example.com/new.png');assert.equal(db.state.records['amb-a'].primary_color,'#112233');
 const failing=store({failAudit:true});await assert.rejects(saveAmbassadorBranding(request(),failing),/Audit unavailable/);
 assert.equal(failing.state.records['amb-a'].favicon_url,'https://example.com/old.png');assert.equal(failing.state.writes,0);
});
test('PNG validation enforces signature, complete chunks, dimensions and file size',()=>{
 assert.deepEqual(validateFaviconPng(png(150)),{width:150,height:150});
 for(const buffer of [Buffer.from('<svg/>'),png(31),png(32,33),png(1025),png().subarray(0,40),Buffer.concat([png(),Buffer.from('trailing')]),Buffer.alloc(MAX_BRANDING_ICON_BYTES+1)])assert.throws(()=>validateFaviconPng(buffer),error=>error.status===400);
 const damaged=png();damaged[50]^=1;assert.throws(()=>validateFaviconPng(damaged),error=>error.status===400);
});
test('PNG upload creates only an owned public file and leaves profile saving explicit',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-icon-test-'));
 try {
   const db=store();const req={...request(),file:{mimetype:'image/png',originalname:'favicon.png',buffer:png(150)}};
   const result=await uploadAmbassadorFavicon(req,db,directory);assert.match(result.url,/^\/api\/uploads\/[a-f0-9-]{36}$/);
   const files=await fs.readdir(directory);assert.equal(files.length,1);assert.deepEqual(await fs.readFile(path.join(directory,files[0])),req.file.buffer);
   assert.equal(db.state.uploads[0][1],'alice');assert.equal(db.state.uploads[0][4],'image/png');assert.equal(db.state.uploads[0][6],false);
   assert.equal(db.state.records['amb-a'].favicon_url,'https://example.com/old.png');
 } finally {await fs.rm(directory,{recursive:true,force:true});}
});
test('failed uploads clean up only their newly created file and leave prior files intact',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-icon-failure-'));await fs.writeFile(path.join(directory,'existing.png'),'keep');
 try {
   const req={...request(),file:{mimetype:'image/png',originalname:'favicon.png',buffer:png()}};
   for(const db of [store({failUpload:true}),store({failAudit:true})])await assert.rejects(uploadAmbassadorFavicon(req,db,directory));
   assert.deepEqual(await fs.readdir(directory),['existing.png']);
   await assert.rejects(uploadAmbassadorFavicon({...req,params:{id:'amb-b'}},store(),directory),error=>error.status===403);
   assert.deepEqual(await fs.readdir(directory),['existing.png']);
 } finally {await fs.rm(directory,{recursive:true,force:true});}
});
test('routes require sign-in, enforce ownership before upload and return structured errors',async()=>{
 const db=store(),directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-icon-route-'));
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-user']==='alice')req.user=alice;next();});app.use(createAmbassadorBrandingRouter({db,directory}));app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/api/ambassador-branding/';
 try {
   assert.equal((await fetch(url+'amb-a')).status,401);
   const foreign=await fetch(url+'amb-b/icon',{method:'POST',headers:{'x-test-user':'alice','Content-Type':'application/octet-stream'},body:'not-an-image'});assert.equal(foreign.status,403);
   const form=new FormData();form.append('file',new Blob([png(150)],{type:'image/png'}),'icon.png');
   const uploaded=await fetch(url+'amb-a/icon',{method:'POST',headers:{'x-test-user':'alice'},body:form});assert.equal(uploaded.status,200);assert.ok((await uploaded.json()).url);
   const saved=await fetch(url+'amb-a',{method:'PATCH',headers:{'x-test-user':'alice','Content-Type':'application/json'},body:JSON.stringify({favicon_url:'https://example.com/new.png'})});assert.equal(saved.status,200);
   const read=await fetch(url+'amb-a',{headers:{'x-test-user':'alice'}});assert.equal(read.headers.get('cache-control'),'no-store');assert.equal((await read.json()).dealer.favicon_url,'https://example.com/new.png');
 } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});}
});
