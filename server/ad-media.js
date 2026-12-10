import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {audit,fail,put,transaction} from './workflow-store.js';

export const MAX_AD_MEDIA_BYTES=10*1024*1024;
const MIME={
  'image/png':{type:'image',extension:'.png'},
  'image/jpeg':{type:'image',extension:'.jpg'},
  'image/gif':{type:'image',extension:'.gif'},
  'image/webp':{type:'image',extension:'.webp'},
  'video/mp4':{type:'video',extension:'.mp4'},
  'video/webm':{type:'video',extension:'.webm'},
  'video/ogg':{type:'video',extension:'.ogv'},
};
export const AD_MEDIA_TYPES=Object.freeze(Object.keys(MIME));
const validDimensions=(w,h)=>w>0&&h>0&&w<=16384&&h<=16384&&w*h<=64_000_000;
const png=b=>{
  if(b.length<45||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return false;
  let offset=8,data=false,first=true;
  while(offset+12<=b.length){
    const size=b.readUInt32BE(offset),end=offset+size+12,name=b.toString('ascii',offset+4,offset+8);
    if(end>b.length||! /^[A-Za-z]{4}$/.test(name))return false;
    if(first&&(name!=='IHDR'||size!==13||!validDimensions(b.readUInt32BE(offset+8),b.readUInt32BE(offset+12))))return false;
    if(name==='IDAT'&&size>0)data=true;
    if(name==='IEND')return size===0&&data&&end===b.length;
    first=false;offset=end;
  }
  return false;
};
const mp4=b=>{
  if(b.length<32||b.toString('ascii',4,8)!=='ftyp')return false;
  let offset=0,movie=false,media=false;
  while(offset+8<=b.length){
    let size=b.readUInt32BE(offset);const name=b.toString('ascii',offset+4,offset+8);
    if(size===0)size=b.length-offset;
    if(size<8||offset+size>b.length)return false;
    if(offset===0){if(size<16||!/(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)/.test(b.toString('ascii',8,Math.min(size,128))))return false;}
    if(name==='moov'&&size>8)movie=true;
    if(name==='mdat'&&size>8)media=true;
    offset+=size;
  }
  return offset===b.length&&movie&&media;
};

export function validateAdMedia(file){
  const b=file?.buffer,mime=String(file?.mimetype||'').toLowerCase();
  if(!Buffer.isBuffer(b)||b.length===0)throw fail(400,'Choose one image or video to upload.');
  if(b.length>MAX_AD_MEDIA_BYTES)throw fail(413,'Ad media must be 10 MB or smaller.');
  if(!MIME[mime])throw fail(415,'Use PNG, JPEG, GIF, WebP, MP4, WebM or OGG media. HTML and SVG uploads are not supported.');
  let valid=false;
  if(mime==='image/png')valid=png(b);
  if(mime==='image/jpeg')valid=b.length>4&&b[0]===255&&b[1]===216&&b[2]===255&&b[b.length-2]===255&&b[b.length-1]===217;
  if(mime==='image/gif')valid=b.length>=14&&/^GIF8[79]a$/.test(b.toString('ascii',0,6))&&validDimensions(b.readUInt16LE(6),b.readUInt16LE(8))&&b[b.length-1]===0x3b;
  if(mime==='image/webp')valid=b.length>=20&&b.toString('ascii',0,4)==='RIFF'&&b.readUInt32LE(4)+8===b.length&&b.toString('ascii',8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(b.toString('ascii',12,16));
  if(mime==='video/mp4')valid=mp4(b);
  if(mime==='video/webm')valid=b.length>20&&b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))&&b.subarray(4,Math.min(b.length,512)).includes(Buffer.from('webm'))&&b.includes(Buffer.from([0x18,0x53,0x80,0x67]));
  if(mime==='video/ogg')valid=b.length>28&&b.toString('ascii',0,4)==='OggS'&&b[4]===0&&b.subarray(0,Math.min(b.length,65536)).includes(Buffer.from('theora'));
  if(!valid)throw fail(400,'The file contents do not match the selected media format. Export a fresh image or video and try again.');
  return {...MIME[mime],content_type:mime,size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')};
}

export async function storeAdMedia({actor,file,req={},db,directory=process.env.UPLOAD_DIR||fileURLToPath(new URL('../storage/uploads/',import.meta.url))}){
  if(!actor||!['user','customer'].includes(actor.kind)||typeof actor.id!=='string'||!actor.id||actor.ownerKey!==`${actor.kind}:${actor.id}`)throw fail(401,'Sign in before uploading ad media.');
  const media=validateAdMedia(file),id=crypto.randomUUID(),storedName=id+media.extension;
  const target=path.join(path.resolve(directory),storedName),url='/api/uploads/'+id;
  let created=false;
  try{
    return await transaction(db,async conn=>{
      await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});
      await fs.writeFile(target,file.buffer,{flag:'wx',mode:0o644});created=true;
      const original=path.basename(String(file.originalname||'advertisement'+media.extension).replace(/\\/g,'/')).replace(/[\u0000-\u001f\u007f]/g,'').slice(0,255)||'advertisement'+media.extension;
      await conn.query('INSERT INTO uploads (id,user_id,original_name,stored_name,mime_type,size_bytes,is_private) VALUES (?,?,?,?,?,?,?)',[id,actor.kind==='user'?actor.id:null,original,storedName,media.content_type,media.size,false]);
      await put(conn,'AdMedia',{id,owner_key:actor.ownerKey,url,type:media.type,content_type:media.content_type,size:media.size,sha256:media.sha256});
      await audit(conn,req,'advertising.media_uploaded','AdMedia',id,{owner_key:actor.ownerKey,type:media.type,size:media.size});
      return {success:true,id,url,type:media.type,content_type:media.content_type,size:media.size};
    });
  }catch(error){if(created)await fs.unlink(target).catch(()=>{});throw error;}
}
