import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {route, throttle} from './workflow-store.js';
import {createStripePOSPINService} from './stripe-pos-pin.js';
import {staffWorkflowError} from './employee-public.js';
import stationUnlockRoutes from './staff-pin-routes.js';

export function createStripePOSPINRouter(service = createStripePOSPINService({db: pool})) {
  const router = Router(), base = '/api/merchant/stripe/pos/pin';
  const safe = handler => async req => {try {return await handler(req);} catch (error) {throw staffWorkflowError(error);}};
  router.use(base, (_req, res, next) => {res.set('Cache-Control', 'no-store'); next();});
  router.post(base + '/status', requireAuth, throttle(30), route(safe(req => service.status(req))));
  router.post(base + '/setup', requireAuth, throttle(6, 15 * 60 * 1000), route(safe(req => service.setup(req))));
  return router;
}
const posPINRoutes = createStripePOSPINRouter();
posPINRoutes.use(stationUnlockRoutes);
export default posPINRoutes;
