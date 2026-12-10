import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {socialSchedulerMerchantRequest,socialSchedulerPreviewRequest} from './social-scheduler-service.js';

export function createSocialSchedulerRouter({db=pool,auth=requireAuth,options={}}={}){
 const router=Router();
 router.use(['/api/merchant/chip-apps','/api/admin/chip-submissions'],(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
 router.post('/api/merchant/chip-apps/:id/services/social-scheduler',auth,throttle(60),route(req=>socialSchedulerMerchantRequest(db,req,req.params.id,req.body,options)));
 router.post('/api/admin/chip-submissions/:id/services/social-scheduler',auth,throttle(60),route(req=>socialSchedulerPreviewRequest(db,req,req.params.id,req.body,options)));
 return router;
}
export default createSocialSchedulerRouter();
