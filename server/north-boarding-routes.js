import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {createNorthBoardingService} from './north-boarding-service.js';

export function createNorthBoardingRouter(service=createNorthBoardingService()){
  const router=Router();
  for(const [name,method,limit] of [
    ['getNorthBoardingStatus','status',60],['getNorthBoardingAdmin','admin',30],['checkNorthBoardingConnection','checkConnection',5],
    ['saveNorthBoardingSettings','saveSettings',10],['startNorthBoarding','start',5],['syncNorthBoarding','sync',10]
  ])router.post('/api/functions/'+name,requireAuth,throttle(limit),route(req=>service[method](req)));
  return router;
}
export default createNorthBoardingRouter();
