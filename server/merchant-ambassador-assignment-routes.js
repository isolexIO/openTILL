import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route, throttle} from './workflow-store.js';
import {createMerchantAmbassadorAssignment} from './merchant-ambassador-assignment.js';

const router = Router(), service = createMerchantAmbassadorAssignment();
router.post('/api/functions/getMerchantAmbassadorAssignment', requireAuth, route(service.read));
router.post('/api/functions/assignMerchantAmbassador', requireAuth, throttle(20), route(service.assign));
export default router;
