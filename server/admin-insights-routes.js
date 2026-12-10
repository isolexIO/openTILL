import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {getSuperAdminInsights} from './admin-insights.js';

export function createAdminInsightsRouter({db=pool,authenticate=requireAuth,now=Date.now}={}){
 const router=Router();
 router.post('/api/functions/getSuperAdminInsights',authenticate,(_req,res,next)=>{res.set('Cache-Control','no-store, private');res.set('Referrer-Policy','no-referrer');next();},throttle(30),route(req=>getSuperAdminInsights(req,{db,now})));
 return router;
}
export default createAdminInsightsRouter();
