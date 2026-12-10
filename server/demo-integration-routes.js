import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { route, throttle } from './workflow-store.js';
import { createNorthDemoService } from './north-demo-payments.js';
import { validateDemoBinding } from './north-demo-policy.js';
import { loadNorthDemoConfig, readNorthDemoPrivateJson, requestNorthDemoProvider } from './north-demo-config.js';
import { verifyNorthDemoSandbox } from './north-demo-proof.js';
import { createDemoIntegrationService } from './demo-integration-service.js';

export function demoIntegrationRouter(service = createDemoIntegrationService({ db:pool,
  loadDemoMerchant:async()=>validateDemoBinding(await readNorthDemoPrivateJson(process.env.NORTH_DEMO_CONFIG_FILE)).merchant_id,
  northService:createNorthDemoService({ db:pool,loadConfig:loadNorthDemoConfig,requestProvider:requestNorthDemoProvider,
    verifySandbox:verifyNorthDemoSandbox,orderEntity:'NorthDemoOnlineOrder' }) })) {
  const router = Router();
  for (const [name, operation, limit] of [
    ['getDemoIntegrationLab','status',60], ['createDemoIntegrationTest','simulate',20],
    ['createNorthDemoOnlineCheckoutSession','createNorth',5], ['confirmNorthDemoOnlinePayment','confirmNorth',30],
  ]) router.post('/api/functions/'+name,requireAuth,throttle(limit),route(req=>service[operation](req)));
  return router;
}

export default demoIntegrationRouter();
