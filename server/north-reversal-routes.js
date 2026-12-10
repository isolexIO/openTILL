import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {createNorthFullReversal,getNorthFullReversalStatus} from './north-reversals.js';
export function northReversalRouter(service={create:createNorthFullReversal,status:getNorthFullReversalStatus}){
 const router=Router();
 router.post('/api/functions/reverseNorthHostedSale',requireAuth,throttle(5),route(req=>service.create(req)));
 router.post('/api/functions/getNorthReversalStatus',requireAuth,throttle(30),route(req=>service.status(req)));
 return router;
}
export default northReversalRouter();
