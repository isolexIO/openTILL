import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { declaredRoutes } from './routes.mjs';

test('follows mounted imports and prefixes without counting strings or orphan modules', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opentill-routes-'));
  try {
    fs.writeFileSync(path.join(root, 'index.js'), `
      import mounted from './mounted.js';
      import orphan from './orphan.js';
      app.use('/api/functions', mounted);
      app.post('/api/functions/direct', handler);
      // app.post('/api/functions/comment', handler);
      const text = "app.post('/api/functions/string', handler)";
      app.post('/api/functions/:name', fallback);
      if (enabled) {
        const { default: optional } = await import('./optional.js');
        app.use(optional);
      }
    `);
    fs.writeFileSync(path.join(root, 'mounted.js'), `
      import nested from './nested.js';
      router.post('/dealerAuth', handler);
      router.use('/nested', nested);
    `);
    fs.writeFileSync(path.join(root, 'nested.js'), "router.post('/action', handler);");
    fs.writeFileSync(path.join(root, 'orphan.js'), "router.post('/api/functions/orphan', handler);");
    fs.writeFileSync(path.join(root, 'optional.js'), "router.post('/api/functions/optional', handler);");
    const routes = declaredRoutes(path.join(root, 'index.js'));
    assert.deepEqual(routes.map(route => route.path).sort(), [
      '/api/functions/:name', '/api/functions/dealerAuth', '/api/functions/direct',
      '/api/functions/nested/action', '/api/functions/optional'
    ]);
    assert.ok(routes.every(route => route.method === 'POST' && route.line > 0));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('current application exposes mounted workflows including factory routers', () => {
  const routes = declaredRoutes('server/index.js');
  for (const workflow of ['dealerAuth', 'customerAuth', 'manageCustomerPortal', 'updateDisplayOrder', 'manageLead']) {
    assert.ok(routes.some(route => route.path === `/api/functions/${workflow}` && route.method === 'POST'), workflow);
  }
  // The old Stripe setup module still exists for history, but is not mounted.
  // Do not report it as a live route. Current merchant Stripe routes use a
  // separate router with generated paths outside this literal-only scanner.
  assert.equal(routes.some(route => route.path === '/api/functions/createMerchantStripeConnect'), false);
});
