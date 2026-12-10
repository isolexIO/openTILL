import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {createCardPointeService} from './cardpointe-service.js';
export function createCardPointeRouter(service=createCardPointeService()){
  const router=Router();
  for(const [name,method,limit] of [['getCardPointeStatus','status',90],['getCardPointeAdmin','admin',30],['saveCardPointeBinding','saveBinding',10],['checkCardPointeMerchantConnection','checkConnection',5],['syncCardPointeBoarding','syncBoarding',10]]){
    router.post('/api/functions/'+name,requireAuth,throttle(limit),(req,res,next)=>{res.set('Cache-Control','no-store');next();},route(req=>service[method](req)));
  }
  return router;
}
export default createCardPointeRouter();
