import {Router} from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {throttle} from './workflow-store.js';
import {CHIP_PACKAGE_MAX_UPLOAD_BYTES,assertChipPackageActor,saveChipPackage,readChipPackageAsset,chipPackageHeaders} from './chip-package-service.js';

export function createChipPackageRouter({db=pool,storageRoot,auth=requireAuth}={}){
 const router=Router();
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:CHIP_PACKAGE_MAX_UPLOAD_BYTES,files:1,fields:1,parts:3,fieldSize:200}}).single('file');
 router.post('/api/builder/chip-packages',auth,throttle(6),async(req,res,next)=>{
  try{assertChipPackageActor(req);}catch(error){return res.status(error.status||403).json({success:false,error:error.message});}
  upload(req,res,async error=>{
   if(error)return res.status(error.code==='LIMIT_FILE_SIZE'?413:400).json({success:false,error:error.code==='LIMIT_FILE_SIZE'?'Upload an HTML or ZIP package up to 10 MB':'Upload one package file and its Builder profile ID'});
   try{
    if(Object.keys(req.body||{}).some(key=>key!=='builder_id'))return res.status(400).json({success:false,error:'Only the Builder profile ID may accompany the package'});
    const result=await saveChipPackage(db,req,req.body?.builder_id,req.file,{storageRoot});
    res.status(result.created?201:200).set('Cache-Control','no-store').json({success:true,package:result.package,package_id:result.package.id,launch_url:result.package.launch_url});
   }catch(failure){if(failure.status)return res.status(failure.status).json({success:false,error:failure.message});next(failure);}
  });
 });
 return router;
}
// Mount this assets-only router before global API CORS: sandboxed module requests
// have Origin:null and must never receive authentication cookies or API behavior.
export function createChipPackageAssets({storageRoot,sdkPath=fileURLToPath(new URL('../public/chip-sdk/v1.js',import.meta.url))}={}){
 const router=Router();
 router.all('/chip-sdk/v1.js',async(req,res)=>{
  res.removeHeader('X-Frame-Options');res.removeHeader('Set-Cookie');res.removeHeader('Access-Control-Allow-Credentials');res.set(chipPackageHeaders());
  if(!['GET','HEAD','OPTIONS'].includes(req.method))return res.status(405).type('text/plain').send('Method not allowed');
  if(req.method==='OPTIONS')return res.status(204).set('Access-Control-Allow-Methods','GET, HEAD, OPTIONS').end();
  try{return res.status(200).set('Content-Type','text/javascript; charset=utf-8').send(await fs.readFile(sdkPath));}
  catch{return res.status(503).type('text/plain').send('Chip SDK is temporarily unavailable');}
 });
 router.use('/chip-apps',async(req,res)=>{
  const match=/^\/([a-f0-9]{64})\/(.+)$/.exec(req.path);
  res.removeHeader('X-Frame-Options');res.removeHeader('Set-Cookie');res.removeHeader('Access-Control-Allow-Credentials');res.set(chipPackageHeaders(match?.[1]));
  if(!['GET','HEAD','OPTIONS'].includes(req.method))return res.status(405).type('text/plain').send('Method not allowed');
  if(req.method==='OPTIONS')return res.status(204).set('Access-Control-Allow-Methods','GET, HEAD, OPTIONS').end();
  if(!match||req.originalUrl.includes('?'))return res.status(404).type('text/plain').send('Chip app file not found');
  try{
   const result=await readChipPackageAsset(match[1],match[2],{storageRoot});
   return res.status(200).set('Content-Type',result.content_type).send(result.content);
  }catch(error){return res.status(error.status===404?404:503).type('text/plain').send(error.status===404?'Chip app file not found':'Chip app files are temporarily unavailable');}
 });
 return router;
}
export const chipPackageAssets=createChipPackageAssets();
export default createChipPackageRouter();
