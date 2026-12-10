import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {assertChipReviewer} from './chip-review-service.js';
import {getChipDeployment,queueChipDeployment} from './chip-deployment-service.js';

export function createChipDeploymentRouter({db=pool,auth=requireAuth}={}){
 const router=Router();
 for(const scope of ['builder','admin']){
  const path=`/api/${scope}/chip-submissions/:id/deployment`;
  const actor=(req,res,next)=>{res.set('Cache-Control','no-store');try{if(scope==='admin')assertChipReviewer(req);next();}catch(error){res.status(error.status||403).json({success:false,error:error.message});}};
  router.get(path,auth,actor,throttle(60),route(req=>getChipDeployment(db,req,req.params.id)));
  router.post(path,auth,actor,throttle(6),route(req=>{if(req.body&&Object.keys(req.body).length)throw Object.assign(new Error('Deployment uses the submitted repository; no overrides are accepted.'),{status:400});return queueChipDeployment(db,req,req.params.id);}));
 }
 return router;
}
export default createChipDeploymentRouter();
