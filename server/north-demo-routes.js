import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { route, throttle } from './workflow-store.js';
import { createNorthDemoService } from './north-demo-payments.js';
import { loadNorthDemoConfig, requestNorthDemoProvider } from './north-demo-config.js';
import { verifyNorthDemoSandbox } from './north-demo-proof.js';
import {assertHostedCheckoutChannel} from './hosted-checkout-channel.js';

export function northDemoRouter(service = createNorthDemoService({ db: pool, loadConfig: loadNorthDemoConfig,
  requestProvider: requestNorthDemoProvider, verifySandbox: verifyNorthDemoSandbox })) {
  const router = Router();
  router.post('/api/functions/getNorthDemoPaymentStatus', requireAuth, throttle(60), route(async req => ({...await service.status(req), can_test: false,
    reason: 'Hosted sandbox checkout is for online payment testing. POS demos simulate an in-person terminal.'})));
  router.post('/api/functions/createNorthDemoCheckoutSession', requireAuth, throttle(5), route(() => assertHostedCheckoutChannel('order')));
  router.post('/api/functions/confirmNorthDemoOrderPayment', requireAuth, throttle(30), route(req => service.confirm(req)));
  return router;
}

export default northDemoRouter();
