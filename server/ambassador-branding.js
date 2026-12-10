import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pool from './db.js';
import {audit, fail, transaction} from './workflow-store.js';

const admins = new Set(['root_admin','super_admin','admin']);
const owners = new Set(['ambassador','dealer_admin']);
const brandingFields = ['logo_url','favicon_url','primary_color','secondary_color'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const localUpload = new RegExp('^/api/uploads/'+uuid+'$','i');
export const MAX_BRANDING_ICON_BYTES = 2 * 1024 * 1024;

function storedObject(value) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!object(parsed)) throw Error('Invalid stored object');
    return parsed;
  } catch {throw fail(503,'The ambassador profile could not be loaded. Please retry.');}
}
function actorAllowed(req, user=req.user) {
  if (!user || typeof user.id !== 'string' || !user.id || user.status !== 'active') throw fail(401,'Sign-in required');
  if (req.merchantPreview || req.actor || req.user?.is_impersonating || user.is_impersonating) throw fail(403,'Exit merchant administration before changing ambassador branding');
  if (!admins.has(user.role) && !owners.has(user.role)) throw fail(403,'Ambassador branding access required');
  return user;
}
export function validateBrandingUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value)) throw fail(400,'Use an HTTP(S) image URL or an uploaded image');
  const clean=value.trim();
  if (!clean) return '';
  if (localUpload.test(clean)) return clean;
  if (!/^https?:\/\//i.test(clean)) throw fail(400,'Use an HTTP(S) image URL or an uploaded image');
  let url;
  try {url=new URL(clean);} catch {throw fail(400,'Enter a valid image URL');}
  if (!['http:','https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw fail(400,'Use an HTTP(S) image URL without credentials');
  return clean;
}
export function validateBrandingPatch(body) {
  if (!object(body) || Object.keys(body).length===0 || Object.keys(body).some(key=>!brandingFields.includes(key))) throw fail(400,'Submit only logo, favicon and brand color settings');
  const patch={};
  for (const key of Object.keys(body)) {
    if (key.endsWith('_url')) patch[key]=validateBrandingUrl(body[key]);
    else {
      if (typeof body[key] !== 'string' || !/^#[a-f0-9]{6}$/i.test(body[key])) throw fail(400,'Brand colors must be six-digit hex colors, such as #7B2FD6');
      patch[key]=body[key];
    }
  }
  return patch;
}
function publicBranding(id, record) {
  return {id,...Object.fromEntries(brandingFields.filter(key=>typeof record[key]==='string').map(key=>[key,record[key]])),...(typeof record.updated_date==='string'?{updated_date:record.updated_date}:{})};
}

async function ownAmbassador(db, user) {
  const profile=user.profile == null ? {} : storedObject(user.profile);
  const link=profile.ambassador_id || profile.dealer_id;
  let rows=[];
  if (typeof link==='string' && link) [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? LIMIT 1",[link]);
  if (!rows.length) [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.user_id'))=? LIMIT 2",[user.id]);
  if (!rows.length && typeof link==='string' && link) [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.legacy_dealer_id'))=? LIMIT 2",[link]);
  if (rows.length!==1) throw fail(403,'Ambassador profile is not uniquely linked to this account');
  const record=storedObject(rows[0].record_json);
  if (record.user_id && String(record.user_id)!==user.id) throw fail(403,'Ambassador profile belongs to another account');
  return {id:rows[0].id,link};
}
async function scopedBranding(req, db, lock=false) {
  actorAllowed(req);
  const id=req.params?.id;
  if (typeof id!=='string' || !id || id.length>100 || /[\u0000-\u001f\u007f]/.test(id)) throw fail(400,'A valid ambassador profile is required');
  const [[current]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?'+(lock?' FOR UPDATE':' LIMIT 1'),[req.user.id]);
  const user=actorAllowed(req,current || null);
  const own=admins.has(user.role)?null:await ownAmbassador(db,user);
  if (own && own.id!==id) throw fail(403,'This ambassador profile belongs to another account');
  const [[row]]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND id=?"+(lock?' FOR UPDATE':' LIMIT 1'),[id]);
  if (!row) throw fail(404,'Ambassador profile not found');
  const record=storedObject(row.record_json);
  if (own && (record.user_id && String(record.user_id)!==user.id
    || !(id===own.link || record.user_id===user.id || record.legacy_dealer_id===own.link))) throw fail(403,'Ambassador profile linkage changed. Reload the dashboard.');
  return {id,record,user};
}
export async function getAmbassadorBranding(req, db=pool) {
  const {id,record}=await scopedBranding(req,db);
  return {success:true,dealer:publicBranding(id,record)};
}
export async function saveAmbassadorBranding(req, db=pool) {
  actorAllowed(req);
  const patch=validateBrandingPatch(req.body);
  return transaction(db,async conn=>{
    const {id,record}=await scopedBranding(req,conn,true);
    const updated={...record,...patch,updated_date:new Date().toISOString()};
    await conn.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name='Ambassador' AND id=?",[JSON.stringify(updated),id]);
    await audit(conn,req,'ambassador.branding.updated','Ambassador',id,{fields:Object.keys(patch)});
    return {success:true,dealer:publicBranding(id,updated)};
  });
}

const crcTable=Array.from({length:256},(_,value)=>{
  let crc=value;
  for(let bit=0;bit<8;bit++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;
  return crc>>>0;
});
function crc32(bytes) {
  let crc=0xffffffff;
  for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);
  return (crc^0xffffffff)>>>0;
}
export function validateFaviconPng(buffer) {
  const invalid=()=>fail(400,'Choose a valid square PNG image, 32–1024 pixels wide');
  if (!Buffer.isBuffer(buffer) || buffer.length>MAX_BRANDING_ICON_BYTES) throw fail(400,'Choose a PNG image no larger than 2 MB');
  if (buffer.length<57 || !buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw invalid();
  let offset=8,width=0,height=0,sawData=false,sawEnd=false,chunks=0;
  while(offset<buffer.length) {
    if (buffer.length-offset<12) throw invalid();
    const length=buffer.readUInt32BE(offset),end=offset+12+length;
    if (end>buffer.length) throw invalid();
    const type=buffer.toString('ascii',offset+4,offset+8);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(buffer.subarray(offset+4,end-4))!==buffer.readUInt32BE(end-4)) throw invalid();
    if(chunks===0 && (type!=='IHDR'||length!==13))throw invalid();
    if(type==='IHDR') {
      if(chunks!==0||length!==13)throw invalid();
      width=buffer.readUInt32BE(offset+8);height=buffer.readUInt32BE(offset+12);
      const depth=buffer[offset+16],color=buffer[offset+17];
      const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(width<32||width>1024||height!==width||!depths[color]?.includes(depth)||buffer[offset+18]!==0||buffer[offset+19]!==0||![0,1].includes(buffer[offset+20]))throw invalid();
    }
    if(type==='IDAT')sawData=true;
    if(type==='IEND') {
      if(length!==0||!sawData||end!==buffer.length)throw invalid();
      sawEnd=true;
    }
    chunks++;offset=end;
  }
  if(!sawEnd)throw invalid();
  return {width,height};
}
export async function uploadAmbassadorFavicon(req, db=pool, directory=process.env.UPLOAD_DIR || fileURLToPath(new URL('../storage/uploads/',import.meta.url))) {
  actorAllowed(req);
  if (!req.file || req.file.mimetype!=='image/png') throw fail(400,'Choose a PNG favicon image');
  const {width,height}=validateFaviconPng(req.file.buffer);
  const uploadId=crypto.randomUUID(),storedName=uploadId+'.png',uploadDir=path.resolve(directory),target=path.join(uploadDir,storedName);
  let created=false;
  try {
    return await transaction(db,async conn=>{
      const {id}=await scopedBranding(req,conn,true);
      await fs.mkdir(uploadDir,{recursive:true,mode:0o700});
      await fs.writeFile(target,req.file.buffer,{flag:'wx',mode:0o644});created=true;
      const original=String(req.file.originalname||'favicon.png').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,255)||'favicon.png';
      await conn.query('INSERT INTO uploads (id,user_id,original_name,stored_name,mime_type,size_bytes,is_private) VALUES (?,?,?,?,?,?,?)',[uploadId,req.user.id,original,storedName,'image/png',req.file.buffer.length,false]);
      await audit(conn,req,'ambassador.branding.icon_uploaded','Ambassador',id,{upload_id:uploadId,width,height});
      return {success:true,url:'/api/uploads/'+uploadId};
    });
  } catch(error) {
    if(created)await fs.unlink(target).catch(()=>{});
    throw error;
  }
}
