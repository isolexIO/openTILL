import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route, throttle} from './workflow-store.js';
import pool from './db.js';
import {authorizeDucOnrampAdmin, getDucOnrampStatus, checkDucOnrampCatalog, prepareDucOnramp,prepareMoonPaySandbox,getDucOnrampWallet,onrampIpDiagnostic} from './duc-onramp.js';

const router = Router();
const privateResponse=(_req,res,next)=>{res.set('Cache-Control','no-store, private');res.set('Referrer-Policy','no-referrer');next();};
router.post('/api/functions/getDUCOnrampStatus', throttle(60), route(() => getDucOnrampStatus()));
router.post('/api/functions/getDUCOnrampConfiguration', requireAuth, privateResponse, route(req => {
  authorizeDucOnrampAdmin(req);
  return getDucOnrampStatus({administrative:true,clientIp:onrampIpDiagnostic(req)});
}));
router.post('/api/functions/checkDUCOnrampCatalog', requireAuth, privateResponse, throttle(3), route(req => checkDucOnrampCatalog(req)));
router.post('/api/functions/getDUCOnrampWallet', requireAuth, privateResponse, throttle(30), route(req => getDucOnrampWallet(req,{db:pool})));
router.post('/api/functions/prepareDUCOnramp', requireAuth, privateResponse, throttle(6), route(req => prepareDucOnramp(req,{db:pool})));
router.post('/api/functions/prepareMoonPaySandbox', requireAuth, privateResponse, throttle(3), route(req => prepareMoonPaySandbox(req,{db:pool})));
export default router;
