import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {getChipAppRuntime,getChipAppStorage,setChipAppStorage,previewChipApp} from './chip-app-service.js';
import {decorateSocialSchedulerRuntime} from './social-scheduler-binding.js';

const router=Router();
router.use(['/api/merchant/chip-apps','/api/admin/chip-submissions'],(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.get('/api/merchant/chip-apps/:chipId/runtime',requireAuth,throttle(60),route(async req=>decorateSocialSchedulerRuntime(await getChipAppRuntime(pool,req,req.params.chipId))));
router.get('/api/merchant/chip-apps/:chipId/storage',requireAuth,throttle(120),route(req=>getChipAppStorage(pool,req,req.params.chipId)));
router.put('/api/merchant/chip-apps/:chipId/storage',requireAuth,throttle(60),route(req=>setChipAppStorage(pool,req,req.params.chipId,req.body)));
router.get('/api/admin/chip-submissions/:id/app-preview',requireAuth,throttle(30),route(async req=>decorateSocialSchedulerRuntime(await previewChipApp(pool,req,req.params.id))));
router.post('/api/admin/chip-submissions/:id/app-preview',requireAuth,throttle(30),route(async req=>decorateSocialSchedulerRuntime(await previewChipApp(pool,req,req.params.id,req.body))));
export default router;
