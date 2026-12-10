import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {createPayPalReaderSetupService} from './paypal-reader-setup.js';

export function createPayPalReaderRouter(service=createPayPalReaderSetupService()){
  const router=Router();
  for(const [name,method,limit] of [['getPayPalReaderSetup','status',60],['savePayPalReaderSetup','save',10],['verifyPayPalReaderSetup','verify',5],['listPayPalReaders','readers',20],['pairPayPalReader','pair',5],['linkPayPalReaderStation','linkStation',10]]){
    router.post('/api/functions/'+name,requireAuth,throttle(limit),(req,res,next)=>{res.set('Cache-Control','no-store');next();},route(req=>service[method](req)));
  }
  return router;
}
export default createPayPalReaderRouter();
