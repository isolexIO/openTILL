import {Router} from 'express';
import multer from 'multer';
import {readFile} from 'node:fs/promises';
import {PDFDocument,PDFDict,PDFName} from 'pdf-lib';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {validateAdMedia} from './ad-media.js';
import {assertSecurityAdminClaims} from './security-monitor-core.js';
import {audit,fail,route,throttle,transaction} from './workflow-store.js';
import {hasPaymentCardData} from '../shared/payment-card-policy.js';
import * as kubo from './public-kubo.js';

const limit=10*1024*1024,quota=512*1024*1024;
const types={'image/png':'png','image/webp':'webp','image/jpeg':'jpg','application/pdf':'pdf','text/plain':'txt','text/markdown':'md'};
const guide=()=>readFile(new URL('../public/opentill-user-guide.md',import.meta.url));
const sensitive=/(?:receipt|invoice|passport|government.?id|gov.?id|void.?check|driver.?licen[cs]e|pay.?stub|tax.?return|bank.?statement|customer.?list|identity|payroll|private.?key|keypair|wallet.?backup|seed.?phrase|recovery.?phrase|w-?9\b|1099|\.env\b)/i;
const sha=kubo.digest;
const reject=()=>fail(400,'Only reviewed public artwork, brochures or guides are allowed. Exclude receipts, personal and financial records, and secrets.');
export async function validatePublication(file,policy){
 if(!policy.enabled)throw fail(409,'New IPFS publications are paused.');
 const bytes=file?.buffer,name=String(file?.originalname||'').normalize('NFKC');
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>limit||!name||name.length>140||
    /[\x00-\x1f\\/<>\u202a-\u202e\u2066-\u2069]/.test(name)||sensitive.test(name)||hasPaymentCardData(name,{text:true}))throw reject();
 const ext=name.split('.').pop().toLowerCase().replace(/^jpeg$/,'jpg');
 const mime=ext==='md'&&['text/plain','application/octet-stream','text/x-markdown'].includes(file.mimetype)?'text/markdown':file.mimetype;
 if(!Object.hasOwn(types,mime)||ext!==types[mime]||!name.includes('.'))throw reject();
 const image=mime.startsWith('image/');
 if(!(image?policy.images:policy.documents))throw fail(409,'Publishing is paused for this file category.');
 if(image){
  validateAdMedia(file);
  if(bytes.includes(Buffer.from('Exif\x00\x00','latin1'))||bytes.includes('eXIf')||bytes.includes('GPSLatitude'))
    throw fail(400,'Export a fresh public image without EXIF or location metadata.');
 }else if(mime==='application/pdf'){
  if(bytes.subarray(0,5).toString()!=='%PDF-'||!bytes.subarray(-1024).includes('%%EOF'))throw reject();
  let pdf;
  try{pdf=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});}catch{throw reject();}
  if(pdf.isEncrypted||!pdf.getPageCount()||pdf.getPageCount()>200||sensitive.test(pdf.getTitle()||''))throw reject();
  for(const [,o] of pdf.context.enumerateIndirectObjects()){
    const d=o instanceof PDFDict?o:o.dict;
    if(d&&['AA','OpenAction','JavaScript','JS','Launch','EmbeddedFiles','EmbeddedFile','EF','XFA','AcroForm','RichMediaContent'].some(k=>d.has(PDFName.of(k))))throw reject();
  }
 }else{
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw reject();}
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f]|<\s*(script|html|iframe|svg)\b|-----BEGIN .*?PRIVATE KEY|(?:password|private key|api.?key|recovery phrase|authorization)\s*[:=]\s*\S+|(?:receipt|invoice|order)\s*(?:id|#|number)\s*(?:[:=]\s*\S+|\w*\d+)|(?:sk|rk)_(?:live|test)_\w+/i.test(text)||hasPaymentCardData(text,{text:true}))throw reject();
 }
 return {name,mime,size:bytes.length,hash:sha(bytes),bytes};
}
export function configOf(row){
 return {enabled:!!Number(row.enabled),images:!!Number(row.images),documents:!!Number(row.documents),network:!!Number(row.network),version:Number(row.version)};
}
export function checkPolicy(b,previous){
 for(const k of ['enabled','images','documents','network'])if(typeof b[k]!=='boolean')throw fail(400,'Choose the storage controls.');
 if(b.network&&!previous.network&&b.shareConfirmed!==true)throw fail(400,'Confirm public sharing of all pins first.');
}
let schema;
export function ensureFiles(){
 return schema||=(async()=>{
  await pool.query("CREATE TABLE IF NOT EXISTS public_ipfs_settings (id TINYINT PRIMARY KEY, enabled TINYINT NOT NULL DEFAULT 1, images TINYINT NOT NULL DEFAULT 1, documents TINYINT NOT NULL DEFAULT 1, network TINYINT NOT NULL DEFAULT 0, version INT NOT NULL DEFAULT 1) ENGINE=InnoDB");
  await pool.query("INSERT IGNORE INTO public_ipfs_settings (id) VALUES (1)");
  await pool.query("CREATE TABLE IF NOT EXISTS public_ipfs_files (cid VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, display_name VARCHAR(150) NOT NULL, mime VARCHAR(80) NOT NULL, size_bytes INT UNSIGNED NOT NULL, sha256 CHAR(64) NOT NULL UNIQUE, origin VARCHAR(24) NOT NULL, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX(created_at)) ENGINE=InnoDB");
 })().catch(err=>{schema=null;throw err;});
}
async function settings(db,lock=false){
 const [[r]]=lock?await db.query('SELECT * FROM public_ipfs_settings WHERE id=1 FOR UPDATE'):await db.query('SELECT * FROM public_ipfs_settings WHERE id=1');
 return configOf(r);
}
export async function admin(req,db=pool){
 const user=assertSecurityAdminClaims(req);
 const [[live]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=? LIMIT 1',[user.id]);
 if(!live||live.role!==user.role)throw fail(403,'Sign in again with a current Super Admin account.');
 assertSecurityAdminClaims({...req,user:live});
}
const view=r=>({cid:r.cid,name:r.display_name,mime:r.mime,size:r.size_bytes,created:r.created_at,source:r.origin,url:'/api/public/ipfs/'+r.cid});
export async function overview(){
 await ensureFiles();
 const [rows]=await pool.query('SELECT * FROM public_ipfs_files ORDER BY created_at DESC LIMIT 251');
 const current=sha(await guide());
 return {success:true,settings:await settings(pool),kubo:await kubo.kuboStatus(),quota,used:rows.reduce((n,r)=>n+Number(r.size_bytes),0),
  files:rows.map(r=>({...view(r),current:r.origin==='guide'&&r.sha256===current}))};
}
export async function publish(db,req,policy,file,origin,store=kubo){
 const f=await validatePublication(file,policy);
 const [[old]]=await db.query('SELECT * FROM public_ipfs_files WHERE sha256=?',[f.hash]);
 if(old)return view(old);
 const [[stats]]=await db.query('SELECT COUNT(*) n,COALESCE(SUM(size_bytes),0) used FROM public_ipfs_files');
 if(Number(stats.n)>=250||Number(stats.used)+f.size>quota)throw fail(409,'The public file library is full. Remove unused pins first.');
 const cid=await store.pin(f.bytes);
 if(!kubo.validCID(cid))throw fail(503,'Kubo returned an invalid identifier.');
 await db.query('INSERT INTO public_ipfs_files (cid,display_name,mime,size_bytes,sha256,origin) VALUES (?,?,?,?,?,?)',[cid,f.name,f.mime,f.size,f.hash,origin]);
 await audit(db,req,'ipfs.publish','PublicFile',cid,{size:f.size,mime:f.mime,origin});
 return {cid,url:'/api/public/ipfs/'+cid};
}
export const publicGuideFile=async()=>({buffer:await guide(),originalname:'opentill-user-guide.md',mimetype:'text/markdown'});
const cache=new Map(),inflight=new Map();
function loadOnce(key,fn){
 if(inflight.has(key))return inflight.get(key);
 if(inflight.size>=8)throw fail(503,'Public files are busy. Please try again.');
 const p=Promise.resolve().then(fn).finally(()=>inflight.delete(key));
 inflight.set(key,p);return p;
}
function remember(key,bytes){
 if(cache.has(key))return;
 while(cacheSize+bytes.length>32*1024*1024&&cache.size)evict(cache.keys().next().value);
 cache.set(key,bytes);cacheSize+=bytes.length;
}
async function archive(row){
 await content(row);
 const key='car:'+row.cid;
 return cache.get(key)||loadOnce(key,async()=>{
  const bytes=await kubo.readPin(row.cid,true);
  remember(key,bytes);return bytes;
 });
}
let cacheSize=0;
function evict(cid){cacheSize-=cache.get(cid)?.length||0;cache.delete(cid);}
export async function content(row,store=kubo){
 if(!kubo.validCID(row?.cid)||!Object.hasOwn(types,row.mime))throw fail(404,'Unknown publication.');
 const bytes=cache.get(row.cid)||await loadOnce(row.cid,()=>store.readPin(row.cid));
 if(bytes.length!==Number(row.size_bytes)||sha(bytes)!==row.sha256)throw fail(503,'File verification failed.');
 remember(row.cid,bytes);
 return bytes;
}
async function change(req){
 const b=req.body||{};
 if(b.action==='read')return overview();
 await ensureFiles();
 const result=await transaction(pool,async db=>{
  const p=await settings(db,true);
  await admin(req,db);
  if(Number(b.version)!==p.version)throw fail(409,'Storage has changed. Refresh first.');
  if(b.action==='settings'){
   checkPolicy(b,p);
   await db.query('UPDATE public_ipfs_settings SET enabled=?,images=?,documents=?,network=?,version=version+1 WHERE id=1',[b.enabled,b.images,b.documents,b.network]);
   await audit(db,req,'ipfs.settings','PublicStorage','1',{enabled:b.enabled,images:b.images,documents:b.documents,network:b.network});
   return {network:b.network};
  }
  let uploaded;
  if(b.action==='publish'||b.action==='guide'){
   if(b.reviewed!=='public-reviewed'||!['artwork','brochure','guide'].includes(b.purpose))throw reject();
   if(b.action==='guide'?(b.purpose!=='guide'||!!req.file):(!req.file||b.purpose==='guide'||(b.purpose==='artwork')!==req.file.mimetype.startsWith('image/')))throw reject();
   uploaded=await publish(db,req,p,b.action==='guide'?await publicGuideFile():req.file,b.purpose);
  }else if(b.action==='remove'&&kubo.validCID(b.cid)){
   const [[row]]=await db.query('SELECT cid FROM public_ipfs_files WHERE cid=? FOR UPDATE',[b.cid]);
   if(!row)throw fail(404,'File is no longer published.');
   await db.query('DELETE FROM public_ipfs_files WHERE cid=?',[b.cid]);
   await audit(db,req,'ipfs.remove','PublicFile',b.cid);
  }else throw fail(400,'Invalid public file operation.');
  await db.query('UPDATE public_ipfs_settings SET version=version+1 WHERE id=1');
  return {uploaded};
 });
 if(result.network!==undefined)await resumeSharing();
 if(b.action==='remove'){
  evict(b.cid);evict('car:'+b.cid);
  await transaction(pool,async db=>{
    await settings(db,true);
    const [[newer]]=await db.query('SELECT cid FROM public_ipfs_files WHERE cid=?',[b.cid]);
    if(!newer)await kubo.unpin(b.cid);
  });
 }
 return {...await overview(),uploaded:result.uploaded};
}
export async function resumeSharing(){
 await ensureFiles();
 await transaction(pool,async db=>{
  if(!(await settings(db,true)).network)return kubo.stopSharing();
  const [registered]=await db.query('SELECT cid FROM public_ipfs_files');
  await kubo.startSharing(registered.map(f=>f.cid));
 });
}
export {stopSharing} from './public-kubo.js';
const router=Router();
const receive=multer({storage:multer.memoryStorage(),limits:{fileSize:limit,files:1,fields:6,fieldSize:256}}).single('file');
router.post('/api/admin/platform-files',requireAuth,throttle(30),async(req,res,next)=>{
 try{
  const host=(req.get('X-Forwarded-Host')||req.get('Host')||'').split(',').at(-1).trim().toLowerCase();
  if(req.get('Origin')!=='https://main.opentill.io'||!/^main\.opentill\.io(?::443)?$/.test(host))throw fail(403,'Manage public files on main.opentill.io.');
  await admin(req);
  receive(req,res,e=>e?next(fail(400,'Choose a single public file up to 10 MB.')):next());
 }catch(e){next(e);}
},route(change));
router.get('/api/public/ipfs/:cid',throttle(180),async(req,res,next)=>{
 try{
  const cid=req.params.cid;
  if(!kubo.validCID(cid))return res.sendStatus(404);
  await ensureFiles();
  const [[r]]=await pool.query('SELECT * FROM public_ipfs_files WHERE cid=?',[cid]);
  if(!r)return res.sendStatus(404);
  const car=req.query.format==='car';
  const bytes=car?await archive(r):await content(r);
  const mime=car?'application/vnd.ipld.car':r.mime;
  res.set({'Content-Type':mime,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",
    'Content-Disposition':(mime.startsWith('image/')?'inline':'attachment')+'; filename="'+cid+'.'+(car?'car':types[mime])+'"',
    'X-Ipfs-Path':'/ipfs/'+cid,'Referrer-Policy':'no-referrer','Cache-Control':'no-store'});
  res.send(bytes);
 }catch(e){next(e);}
});
export default router;

