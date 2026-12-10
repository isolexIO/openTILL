import {Router} from 'express';
import multer from 'multer';
import pool from './db.js';
import {authorizeAdActor} from './ad-commerce-auth.js';
import {throttle,route} from './workflow-store.js';
import {AD_MEDIA_TYPES,MAX_AD_MEDIA_BYTES,storeAdMedia} from './ad-media.js';

export function createAdMediaRouter({db=pool,directory,authorize=authorizeAdActor}={}){
  const router=Router();
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_AD_MEDIA_BYTES,files:1,fields:0,parts:2},fileFilter:(_req,file,done)=>{const allowed=AD_MEDIA_TYPES.includes(String(file.mimetype||'').toLowerCase());done(allowed?null:Object.assign(Error('Choose a supported image or video file.'),{status:415}),allowed);}}).single('file');
  router.post('/api/ads/media',throttle(12),async(req,res,next)=>{
    res.set('Cache-Control','no-store');
    try{req.adMediaActor=await authorize(req);next();}catch(error){res.status(error.status||401).json({success:false,error:error.status?error.message:'Sign in before uploading ad media.'});}
  },(req,res,next)=>upload(req,res,error=>{
    if(error)return res.status(error.code==='LIMIT_FILE_SIZE'?413:error.status||400).json({success:false,error:error.code==='LIMIT_FILE_SIZE'?'Ad media must be 10 MB or smaller.':error.status?error.message:'Upload one image or video file, without additional form fields.'});
    next();
  }),route(req=>storeAdMedia({actor:req.adMediaActor,file:req.file,req,db,directory})));
  return router;
}
export default createAdMediaRouter();
