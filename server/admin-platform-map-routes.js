import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {createAdminPlatformMapService} from './admin-platform-map.js';
export function createAdminPlatformMapRouter({db=pool,authenticate=requireAuth}={}) {
  const router=Router(),service=createAdminPlatformMapService({db}),base='/api/admin/platform-map';
  router.use(base,authenticate,(_req,res,next)=>{res.set('Cache-Control','no-store, private');res.set('Referrer-Policy','no-referrer');next();},throttle(30));
  for(const [path,method] of [['snapshot','snapshot'],['accounts','accounts'],['places','places'],['location','saveLocation']])router.post(base+'/'+path,route(req=>service[method](req)));
  return router;
}
export default createAdminPlatformMapRouter();
