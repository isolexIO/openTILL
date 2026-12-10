import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { paymentGatewaySettingsGuard } from '../payment-gateway-settings.js';

// Exercise the actual merchant-session middleware without starting the API/DB.
const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const start = source.indexOf('const merchantSessionWritableEntities =');
const end = source.indexOf("app.use('/api/signup-terms'", start);
function guard() {
  let middleware;
  const audits = [];
  vm.runInNewContext(source.slice(start, end), {
    northSessionMiddleware: () => () => {},
    paymentGatewaySettingsGuard,
    // Capture the merchant-session policy, not a later functions-only guard.
    app: { use: (path, handler) => { if (path === '/api') middleware = handler; } },
    pool: { query: async (...args) => { audits.push(args); } }, console,
  });
  return { middleware, audits };
}

async function request(path, mode = 'read_only', method = 'POST') {
  const { middleware, audits } = guard();
  let passed = false;
  let status;
  await middleware({ path, method, merchantPreview: true,
    merchantContext: { mode, merchant_id: 'merchant-1', session_id: 'session-1' },
    actor: { id: 'admin-1' }, ip: '127.0.0.1',
  }, { status(code) { status = code; return this; }, json() {}, once() {} },
  error => { assert.ifError(error); passed = true; });
  return { passed, status, audits };
}

test('display POST reads reach their existing authorization handlers in either session mode', async () => {
  for (const mode of ['read_only', 'full']) {
    for (const name of ['getPublicMerchant', 'getDisplayOrders']) {
      assert.equal((await request(`/functions/${name}`, mode)).passed, true);
    }
  }
});

test('device session lifecycle requires full mode and preflight audit', async () => {
  for (const name of ['registerDeviceSession', 'updateDeviceHeartbeat', 'disconnectDeviceSession']) {
    assert.equal((await request(`/functions/${name}`)).status, 403);
    const result = await request(`/functions/${name}`, 'full');
    assert.equal(result.passed, true);
    assert.equal(result.audits.length, 1);
    assert.equal(result.audits[0][1][1], 'merchant_session_operation_attempt');
  }
});

test('unreviewed workflows and non-POST display mutations remain denied', async () => {
  for (const name of ['executePayment', 'getPublicMerchantExtra', 'getDisplayOrdersExtra']) {
    assert.equal((await request(`/functions/${name}`, 'full')).status, 403);
  }
  assert.equal((await request('/functions/getPublicMerchant', 'full', 'DELETE')).status, 403);
});
