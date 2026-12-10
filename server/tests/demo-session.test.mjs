import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDemoSession, demoOrderRecord, demoSessionMiddleware } from '../demo-session.js';

const request = () => ({ merchantPreview: true, actor: { id: 'admin', role: 'super_admin' },
  merchantContext: { merchant_id: 'demo-merchant', mode: 'full', is_demo: true, session_id: 's1' },
  body: { merchant_id: 'demo-merchant', items: [{ product_id: 'p1', quantity: 1, unit_price: 10 }],
    subtotal: 10, total: 10, status: 'pending', payment_method: 'card', sent_to_kitchen: true } });

test('demo authority requires full impersonation, a trusted superadmin, and database demo flag', () => {
  assert.equal(isDemoSession(request()), true);
  for (const mutate of [req => { req.merchantPreview = false; },
    req => { req.actor.role = 'merchant_admin'; }, req => { req.merchantContext.is_demo = false; },
    req => { req.merchantContext.mode = 'read_only'; }]) {
    const req = request(); mutate(req); assert.equal(isDemoSession(req), false);
  }
});

test('demo payments discard external payment details and preserve kitchen routing', () => {
  const req = request();
  req.body.payment_details = { card_number: 'discard', transaction_id: 'discard' };
  const result = demoOrderRecord(req, null, 'Order', 'order-1');
  assert.equal(result.is_demo, true);
  assert.equal(result.payment_status, 'simulated');
  assert.equal(result.sent_to_kitchen, true);
  assert.equal(result.merchant_id, 'demo-merchant');
  assert.deepEqual(result.payment_details, { simulated: true, gateway: 'demo', no_funds_moved: true });
});

test('demo order writes reject tenant changes, live orders, processor IDs, and invalid amounts', () => {
  for (const mutate of [req => { req.body.merchant_id = 'other'; },
    req => { req.body.stripe_payment_intent_id = 'pi_fake'; },
    req => { req.body.is_demo = true; }, req => { req.body.total = -1; },
    req => { req.body.items[0].quantity = 0; }]) {
    const req = request(); mutate(req);
    assert.throws(() => demoOrderRecord(req, null, 'Order', 'id'));
  }
  assert.throws(() => demoOrderRecord(request(), { merchant_id: 'demo-merchant', is_demo: false }, 'Order', 'id'), { status: 409 });
  assert.throws(() => demoOrderRecord(request(), { merchant_id: 'other', is_demo: true }, 'Order', 'id'), { status: 403 });
});

test('online ordering, acceptance, payment, and kitchen completion retain simulation metadata', () => {
  const req = request(); req.body.payment_method = 'online';
  const online = demoOrderRecord(req, null, 'OnlineOrder', 'web-1');
  req.body = { status: 'confirmed' };
  assert.equal(demoOrderRecord(req, online, 'OnlineOrder', 'web-1').payment_status, 'simulated');
  req.body = { status: 'processing' };
  const kitchen = demoOrderRecord(req, online, 'Order', 'order-1');
  req.body = { status: 'completed' };
  assert.equal(demoOrderRecord(req, kitchen, 'Order', 'order-1').payment_status, 'simulated');
});

test('demo middleware leaves reads and live processor routes to their existing handlers', async () => {
  const middleware = demoSessionMiddleware({ getConnection() { assert.fail('Unexpected database access'); } });
  for (const [path, method] of [['/entities/Order/filter', 'POST'], ['/entities/OnlineOrder/filter', 'POST'],
    ['/entities/Order/o1', 'GET'], ['/functions/createStripePaymentIntent', 'POST']]) {
    let passed = false;
    await middleware({ ...request(), path, method }, {}, () => { passed = true; });
    assert.equal(passed, true);
  }
});

test('revoking the demo flag or failing audit prevents demo order commit', async () => {
  for (const demoFlag of [false, true]) {
    let committed = false, rolledBack = false, released = false, inserted = false;
    const conn = {
      beginTransaction: async () => {},
      query: async sql => {
        if (sql.includes("entity_name='Merchant'")) return [[{ record_json: { is_demo: demoFlag } }]];
        if (sql.startsWith('INSERT INTO entity_records')) { inserted = true; return [{}]; }
        if (sql.startsWith('INSERT INTO audit_logs')) throw new Error('Audit unavailable');
        assert.fail(sql);
      },
      commit: async () => { committed = true; }, rollback: async () => { rolledBack = true; },
      release: () => { released = true; }
    };
    let failure;
    await demoSessionMiddleware({ getConnection: async () => conn })(
      { ...request(), path: '/entities/Order', method: 'POST', ip: 'ip' }, {}, error => { failure = error; });
    assert.ok(failure);
    assert.equal(committed, false);
    assert.equal(rolledBack, true);
    assert.equal(released, true);
    assert.equal(inserted, demoFlag);
  }
});
