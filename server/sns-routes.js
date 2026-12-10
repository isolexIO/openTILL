import {Router} from 'express';
import {requireAuth} from './auth.js';
import {parse,route,throttle} from './workflow-store.js';
import {createSNSService,initializeSNS,startSNSReconciliation,requireSNSRoot} from './sns-service.js';
export {initializeSNS,startSNSReconciliation};

export function createSNSRouter(options={}) {
  const router=Router(),service=createSNSService(options);
  router.use('/api/sns',requireAuth,(req,res,next)=>{
    if(req.merchantPreview||req.merchantContext||req.demoSession||req.actor||req.user?.is_impersonating||req.user?.demo_session||parse(req.user.profile).is_demo)
      return res.status(403).json({error:'Exit preview and demo sessions before registering names'});
    next();
  },throttle(40));
  for(const action of ['status','request','prepare','submit','check'])
    router.post('/api/sns/'+action,route(req=>service[action](req)));
  router.post('/api/sns/admin',route(req=>{requireSNSRoot(req);return service.admin(req);}));
  for(const [action,method] of [['automation-status','automationStatus'],['automation-prepare','automationPrepare'],['automation-submit','automationSubmit'],['automation-check','automationCheck']])
    router.post('/api/sns/'+action,route(req=>{requireSNSRoot(req);return service[method](req);}));
  return router;
}
export default createSNSRouter();
