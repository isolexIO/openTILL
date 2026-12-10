import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {createSecurityMonitorService} from './security-monitor.js';

export function createSecurityMonitorRouter(service=createSecurityMonitorService()){
  const router=Router();
  for(const [name,method,limit] of [['getSecurityMonitorDashboard','dashboard',60],['requestSecurityMonitorScan','requestScan',3],['setSecurityMonitorIncident','setIncident',30],['saveSecurityMonitorSettings','settings',10],['saveSecurityAutoRemediationSettings','remediationSettings',10],['acceptSecurityMonitorBaseline','baseline',3]]){
    router.post('/api/functions/'+name,requireAuth,throttle(limit),(req,res,next)=>{res.set('Cache-Control','no-store');next();},route(req=>service[method](req)));
  }
  return router;
}
export default createSecurityMonitorRouter();
