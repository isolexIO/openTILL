import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import pool from '../db.js';
import displayRoutes from '../display-order-routes.js';
import { demoSessionMiddleware } from '../demo-session.js';

const updateDisplay = displayRoutes.stack.find(layer => layer.route?.path === '/api/functions/updateDisplayOrder').route.stack[0].handle;
const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
let getDisplay;
vm.runInNewContext(source.slice(source.indexOf("app.post('/api/functions/getDisplayOrders'"), source.indexOf('app.use(merchantPaymentReportRoutes)')), {
  app: { post: (_path, _limit, handler) => { getDisplay = handler; } },
  rateLimit: () => {}, parseJson: value => typeof value === 'string' ? JSON.parse(value) : value || {},
  adminRoles: new Set(['super_admin']), recordsFor: async () => [...orders.values()],
});
let orders;
const identity = () => ({
  merchantPreview: true, merchantContext: { merchant_id: 'demo-m', mode: 'full', is_demo: true, session_id: 's1' },
  actor: { id: 'admin', role: 'super_admin' }, user: { id: 'admin', role: 'merchant_admin', merchant_id: 'demo-m' },
  ip: '127.0.0.1', get: () => '',
});
async function invoke(handler, body, extra = {}) {
  let status = 200, result, failure;
  await handler({ ...identity(), body, ...extra }, {
    status(code) { status = code; return this; }, json(data) { result = data; return this; }
  }, error => { failure = error || new Error('Unexpected fallthrough'); });
  if (failure) throw failure;
  return { status, data: result };
}

test('actual handlers run preview → approval → tip → card simulation → kitchen start/complete', async () => {
  orders = new Map();
  const original = pool.getConnection;
  let transaction;
  const conn = {
    beginTransaction: async () => { transaction = new Map(structuredClone([...orders])); },
    query: async (sql, args = []) => {
      if (sql.includes("entity_name='Merchant'")) return [[{ record_json: { is_demo: true } }]];
      if (sql.startsWith('SELECT') && args[0] === 'Station') return [[]];
      if (sql.startsWith('SELECT')) {
        const id = args.length === 1 ? args[0] : args[1];
        return [transaction.has(id) ? [{ record_json: JSON.stringify(transaction.get(id)) }] : []];
      }
      if (sql.startsWith('INSERT INTO entity_records')) transaction.set(args[1], JSON.parse(args[2]));
      else if (sql.startsWith('UPDATE entity_records')) transaction.set(args.length === 2 ? args[1] : args[2], JSON.parse(args[0]));
      else if (!sql.startsWith('INSERT INTO audit_logs')) assert.fail(sql);
      return [{}];
    },
    commit: async () => { orders = transaction; }, rollback: async () => {}, release() {},
  };
  pool.getConnection = async () => conn;
  try {
    const create = await invoke(demoSessionMiddleware(pool), {
      merchant_id: 'demo-m', station_id: 'station-1', order_number: 'PREVIEW-1',
      items: [{ product_id: 'p1', product_name: 'Burger', quantity: 1, unit_price: 10 }],
      subtotal: 10, total: 10, status: 'preview', payment_method: 'pending',
      sent_to_kitchen: false, sent_to_customer_display: false
    }, { path: '/entities/Order', method: 'POST' });
    assert.equal(create.status, 201);
    const id = create.data.id;
    let display = await invoke(getDisplay, { merchant_id: 'demo-m', station_id: 'station-1', mode: 'customer' });
    assert.equal(display.data.pendingOrder.id, id);
    let kitchen = await invoke(getDisplay, { merchant_id: 'demo-m', mode: 'kitchen' });
    assert.equal(kitchen.data.orders.length, 0);
    const act = async (action, extra = {}) => {
      const response = await invoke(updateDisplay, { order_id: id, merchant_id: 'demo-m', action, ...extra });
      assert.equal(response.status, 200, JSON.stringify(response.data));
      return response.data.order;
    };
    await act('mark_sent');
    assert.equal((await act('approve')).status, 'tip_selection');
    assert.equal((await act('set_tip', { tip_amount: 2 })).total, 12);
    assert.equal((await act('set_payment_method', { payment_method: 'card' })).status, 'payment_in_progress');
    const paid = await act('complete');
    assert.equal(paid.payment_status, 'simulated');
    assert.equal(paid.sent_to_kitchen, true);
    assert.equal(paid.payment_details.no_funds_moved, true);
    display = await invoke(getDisplay, { merchant_id: 'demo-m', station_id: 'station-1', mode: 'customer', current_order_id: id });
    assert.equal(display.data.currentOrder.payment_status, 'simulated');
    kitchen = await invoke(getDisplay, { merchant_id: 'demo-m', mode: 'kitchen' });
    assert.equal(kitchen.data.orders[0].id, id);
    assert.equal((await act('kitchen_start')).status, 'processing');
    assert.equal((await act('kitchen_complete')).status, 'completed');
    kitchen = await invoke(getDisplay, { merchant_id: 'demo-m', mode: 'kitchen' });
    assert.equal(kitchen.data.orders.length, 0);

    // The POS Send to Kitchen action updates an unpaid preview directly.
    orders.set('unpaid', { ...create.data, id: 'unpaid' });
    const send = await invoke(demoSessionMiddleware(pool), { status: 'pending', sent_to_kitchen: true },
      { path: '/entities/Order/unpaid', method: 'PATCH' });
    assert.equal(send.status, 200);
    assert.equal(send.data.payment_status, 'unpaid');
    kitchen = await invoke(getDisplay, { merchant_id: 'demo-m', mode: 'kitchen' });
    assert.equal(kitchen.data.orders[0].id, 'unpaid');
  } finally { pool.getConnection = original; }
});

test('customer display payment completion remains forbidden for live merchants', async () => {
  const result = await invoke(updateDisplay, { merchant_id: 'demo-m', order_id: 'order', action: 'complete' },
    { merchantContext: { merchant_id: 'demo-m', mode: 'full', is_demo: false } });
  assert.equal(result.status, 409);
});
