import { CHIP_FEATURES } from '../shared/chip-policy.js';
import { demoAuthority } from './north-demo-policy.js';
import { audit, fail, get, parse, put, transaction } from './workflow-store.js';
import { DEMO_PROVIDERS, demoInput, demoNorthInput, demoSimulationInput, demoTestId, northTestReceipt, simulationReceipt } from './demo-integration-policy.js';

export async function initializeDemoIntegrationLab(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS demo_integration_tests (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    merchant_id VARCHAR(100) NOT NULL, actor_id VARCHAR(100) NOT NULL, demo_session_id VARCHAR(100) NOT NULL,
    provider VARCHAR(30) NOT NULL, channel VARCHAR(20) NOT NULL, scenario VARCHAR(20) NOT NULL,
    amount_cents INT UNSIGNED NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX demo_integration_scope(merchant_id,actor_id,demo_session_id,created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// This service has no live provider dependency. Only the separately constructed,
// sandbox-bound North service can contact a payment provider.
export function createDemoIntegrationService({ db, northService, loadDemoMerchant }) {
  async function authority(req, connection = db, lock = false) {
    const a = demoAuthority(req, req.body?.merchant_id);
    if (req.user.id !== a.actorId) throw fail(403, 'The demo actor does not match this session');
    let designated;
    try { designated = await loadDemoMerchant(); } catch { throw fail(503, 'The designated integration demo merchant is not configured'); }
    if (!designated || designated !== a.merchantId) throw fail(403, 'Open the designated Super Admin integration demo merchant');
    const merchant = await get(connection, 'Merchant', a.merchantId, lock);
    if (!merchant || merchant.is_demo !== true || merchant.status !== 'active') throw fail(403, 'An active integration demo merchant is required');
    return { ...a, merchant };
  }
  function ownOrder(order, a) {
    if (!order || order.server_owned !== true || order.is_demo !== true || order.merchant_id !== a.merchantId ||
        order.demo_actor_id !== a.actorId || order.demo_session_id !== a.sessionId || !['online', 'invoice'].includes(order.test_channel)) {
      throw fail(403, 'This online sandbox test belongs to another merchant, actor or demo session');
    }
    return order;
  }
  async function report(a) {
    const [simulations] = await db.query('SELECT id,provider,channel,scenario,amount_cents,created_at FROM demo_integration_tests WHERE merchant_id=? AND actor_id=? AND demo_session_id=? ORDER BY created_at DESC,id DESC LIMIT 50',
      [a.merchantId, a.actorId, a.sessionId]);
    const [north] = await db.query(`SELECT e.id,e.record_json,a.state AS attempt_state FROM entity_records e
      LEFT JOIN north_demo_payment_attempts a ON a.order_id=e.id AND a.merchant_id=? AND a.actor_id=? AND a.demo_session_id=?
      WHERE e.entity_name='NorthDemoOnlineOrder' AND JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.merchant_id'))=?
      AND JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.demo_actor_id'))=? AND JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.demo_session_id'))=?
      ORDER BY e.created_at DESC,e.id DESC LIMIT 50`, [a.merchantId,a.actorId,a.sessionId,a.merchantId,a.actorId,a.sessionId]);
    return [...simulations.map(simulationReceipt), ...north.map(row => northTestReceipt(ownOrder({ ...parse(row.record_json), id: row.id }, a), row.attempt_state))]
      .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at)).slice(0, 100);
  }
  return {
    async status(req) {
      demoInput(req.body, ['merchant_id']);
      const a = await authority(req);
      const [north, tests] = await Promise.all([northService.status(req), report(a)]);
      return { success: true, demo: true, merchant_id: a.merchantId, merchant_name: a.merchant.business_name || a.merchant.display_name || 'Integration demo',
        all_features_enabled: true, features: [...CHIP_FEATURES], providers: DEMO_PROVIDERS.map(provider => ({ ...provider, simulator: true, live_ready: false })),
        north_sandbox: north, tests };
    },
    async simulate(req) {
      const input = demoSimulationInput(req.body);
      return transaction(db, async connection => {
        const a = await authority(req, connection, true), id = demoTestId(a, input.requestId);
        const [[existing]] = await connection.query('SELECT * FROM demo_integration_tests WHERE id=? FOR UPDATE', [id]);
        if (existing) {
          if (existing.merchant_id !== a.merchantId || existing.actor_id !== a.actorId || existing.demo_session_id !== a.sessionId ||
              existing.provider !== input.provider || existing.channel !== input.channel || existing.scenario !== input.scenario || Number(existing.amount_cents) !== input.amount) {
            throw fail(409, 'This request ID already belongs to a different test. Start a new test.');
          }
          return { success: true, simulated: true, no_funds_moved: true, receipt: simulationReceipt(existing) };
        }
        const row = { id, merchant_id: a.merchantId, actor_id: a.actorId, demo_session_id: a.sessionId,
          provider: input.provider, channel: input.channel, scenario: input.scenario, amount_cents: input.amount, created_at: new Date().toISOString() };
        await connection.query('INSERT INTO demo_integration_tests (id,merchant_id,actor_id,demo_session_id,provider,channel,scenario,amount_cents,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          [id,a.merchantId,a.actorId,a.sessionId,input.provider,input.channel,input.scenario,input.amount,new Date(row.created_at)]);
        await audit(connection, req, 'demo.integration.simulated', 'DemoIntegrationTest', id,
          { merchant_id:a.merchantId,demo_session_id:a.sessionId,provider:input.provider,channel:input.channel,scenario:input.scenario,amount_cents:input.amount,simulated:true,no_funds_moved:true });
        return { success: true, simulated: true, no_funds_moved: true, receipt: simulationReceipt(row) };
      });
    },
    async createNorth(req) {
      const input = demoNorthInput(req.body);
      const order = await transaction(db, async connection => {
        const a = await authority(req, connection, true), id = 'north-online-' + demoTestId(a, input.requestId);
        const existing = await get(connection, 'NorthDemoOnlineOrder', id, true);
        if (existing) {
          ownOrder(existing, a);
          if (existing.test_channel !== input.channel || Math.round(Number(existing.total) * 100) !== input.amount) throw fail(409, 'This request ID already belongs to a different North sandbox test');
          return existing;
        }
        const created = await put(connection, 'NorthDemoOnlineOrder', { id, merchant_id:a.merchantId,demo_actor_id:a.actorId,demo_session_id:a.sessionId,
          server_owned:true,is_demo:true,test_channel:input.channel,total:input.amount/100,status:'ready_for_payment',payment_status:'unpaid',payment_method:'pending',
          items:[{name:input.channel==='invoice'?'Sandbox invoice test':'Sandbox online order test',quantity:1,unit_price:input.amount/100}] });
        await audit(connection,req,'demo.integration.north_order_created','NorthDemoOnlineOrder',id,
          {merchant_id:a.merchantId,demo_session_id:a.sessionId,channel:input.channel,amount_cents:input.amount,sandbox:true,no_funds_moved:true});
        return created;
      });
      // Reuses all existing North proof, reservation, exact-amount verification,
      // encryption and uncertain-response handling for this isolated entity.
      const result = await northService.create({ ...req, body:{merchant_id:order.merchant_id,order_id:order.id} });
      return { ...result, order_id:order.id,test_id:order.id,receipt:northTestReceipt(order) };
    },
    async confirmNorth(req) {
      demoInput(req.body, ['merchant_id','order_id','session_id']);
      const a = await authority(req);
      const order = ownOrder(await get(db,'NorthDemoOnlineOrder',req.body.order_id),a);
      const result = await northService.confirm(req);
      return { ...result,test_id:order.id,receipt:northTestReceipt(order,result.status) };
    }
  };
}
