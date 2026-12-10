import {Router} from 'express';
import multer from 'multer';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {getAmbassadorBranding,saveAmbassadorBranding,uploadAmbassadorFavicon,MAX_BRANDING_ICON_BYTES} from './ambassador-branding.js';

export function createAmbassadorBrandingRouter({db=pool,directory}={}) {
  const router=Router();
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_BRANDING_ICON_BYTES,files:1,fields:0},fileFilter:(_req,file,done)=>done(file.mimetype==='image/png'?null:Object.assign(Error('Choose a PNG favicon image'),{status:400}),file.mimetype==='image/png')}).single('file');
  router.use('/api/ambassador-branding',requireAuth,(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
  router.get('/api/ambassador-branding/:id',throttle(120),route(req=>getAmbassadorBranding(req,db)));
  router.patch('/api/ambassador-branding/:id',throttle(30),route(req=>saveAmbassadorBranding(req,db)));
  router.post('/api/ambassador-branding/:id/icon',throttle(20),async(req,res,next)=>{
    try {await getAmbassadorBranding(req,db);next();} catch(error) {if(error.status)return res.status(error.status).json({success:false,error:error.message});next(error);}
  },(req,res,next)=>upload(req,res,error=>{
    if(error)return res.status(400).json({success:false,error:error.code==='LIMIT_FILE_SIZE'?'Choose a PNG image no larger than 2 MB':'Choose one PNG favicon image with no additional form fields'});
    next();
  }),route(req=>uploadAmbassadorFavicon(req,db,directory)));
  return router;
}
export default createAmbassadorBrandingRouter();
