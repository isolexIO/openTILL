import {installNorthDemoFixture} from './fixtures/provider-bindings.mjs';
installNorthDemoFixture();
import test from 'node:test';
import assert from 'node:assert/strict';
const { createNorthDemoService } = await import('../north-demo-payments.js');
const { demoAuthority, validateDemoBinding, assertDemoOrder, NORTH_DEMO_CHECKOUT, NORTH_DEMO_PROFILE } = await import('../north-demo-policy.js');
import { demoOrderRecord } from '../demo-session.js';

const binding = () => ({ enabled: true, environment: 'sandbox', merchant_id: 'demo-merchant',
  checkout_id: NORTH_DEMO_CHECKOUT, profile_id: NORTH_DEMO_PROFILE, credential_file: '/private/fixture.json', max_amount_cents: 100000 });
const request = () => ({ user: { id: 'admin', role: 'merchant_admin' }, actor: { id: 'admin', role: 'super_admin' }, merchantPreview: true,
  merchantContext: { merchant_id: 'demo-merchant', mode: 'full', is_demo: true, session_id: 'demo-session' },
  body: { merchant_id: 'demo-merchant', order_id: 'demo-order' }, ip: '127.0.0.1' });
const merchant = () => ({ id: 'demo-merchant', is_demo: true, status: 'active' });
const order = () => ({ id: 'demo-order', merchant_id: 'demo-merchant', is_demo: true, demo_session_id: 'demo-session',
  total: 12.55, status: 'ready_for_payment', payment_status: 'unpaid', payment_method: 'pending',
  items: [{ product_id: 'p1', quantity: 1, unit_price: 12.55 }] });

test('sandbox service accepts only explicitly supported historical or isolated order entities', () => {
  for (const orderEntity of ['Invoice','OnlineOrder','Merchant',undefined]) {
    if(orderEntity===undefined) continue;
    assert.throws(()=>createNorthDemoService({orderEntity}),/Unsupported North sandbox order entity/);
  }
});

test('isolated online sandbox uses server-owned actor/channel records and never touches POS Order', async()=>{
  for(const channel of ['online','invoice']){
    const f=fixture('NorthDemoOnlineOrder');f.order.test_channel=channel;
    const req=request(),created=await f.service.create(req);req.body.session_id=created.session_id;
    f.status='Approved';const result=await f.service.confirm(req);
    assert.equal(result.status,'simulated');assert.equal(f.order.payment_details.no_funds_moved,true);
    assert.equal(f.order.demo_actor_id,'admin');assert.equal(f.order.server_owned,true);
    assert.equal(f.order.test_channel,channel);assert.ok(f.proofCalls>=4);
  }
});

test('isolated North sandbox refuses forged actor, mutable records and in-person targets before provider calls', async()=>{
  for(const change of [o=>{o.demo_actor_id='other';},o=>{delete o.server_owned;},o=>{o.test_channel='in_person';},o=>{delete o.test_channel;}]){
    const f=fixture('NorthDemoOnlineOrder');change(f.order);
    await assert.rejects(f.service.create(request()),{status:403});assert.equal(f.providerCalls,0);
  }
});

function fixture(orderEntity = 'Order') {
  const f = { binding: binding(), merchant: merchant(), order: order(), attempts: new Map(), audit: [], providerCalls: 0,
    status: 'Open', receiptAmount: '12.55', sandbox: true, failAudit: false, failProvider: false, proofCalls: 0 };
  if (orderEntity === 'NorthDemoOnlineOrder') Object.assign(f.order, {server_owned:true,demo_actor_id:'admin',test_channel:'online'});
  const query = async (sql, values) => {
    if (sql.startsWith('SELECT id,record_json')) {
      const record = values[0] === 'Merchant' ? f.merchant : values[0] === orderEntity ? f.order : null;
      assert.ok(['Merchant', orderEntity].includes(values[0]), 'No rewards, payouts, inventory, invoice, POS or recurring access outside selected entity');
      return [[...(record?.id === values[1] ? [{ id: record.id, record_json: structuredClone(record) }] : [])]];
    }
    if (sql.startsWith('INSERT IGNORE INTO north_demo_payment_attempts')) {
      if (!f.attempts.has(values[1])) f.attempts.set(values[1], { id: values[0], order_id: values[1], merchant_id: values[2],
        demo_session_id: values[3], actor_id: values[4], checkout_id: values[5], profile_id: values[6], amount_cents: values[7], state: 'creating' });
      return [{}];
    }
    if (sql.startsWith('SELECT * FROM north_demo_payment_attempts')) {
      const a = f.attempts.get(sql.includes('WHERE id=') ? values[1] : values[0]);
      return [[...(a && (!sql.includes('WHERE id=') || a.id === values[0]) ? [structuredClone(a)] : [])]];
    }
    if (sql.startsWith('UPDATE north_demo_payment_attempts')) {
      const a = [...f.attempts.values()].find(a => a.id === values.at(-1));
      if (sql.includes("state IN ('creating','open','declined','uncertain')") && !['creating','open','declined','uncertain'].includes(a.state)) return [{ affectedRows: 0 }];
      a.state = values[0];
      if (sql.includes('token_cipher')) Object.assign(a, { provider_session_id: values[1], token_cipher: values[2], expires_at: values[3] });
      if (sql.includes('receipt_reference')) a.receipt_reference = values[1];
      return [{}];
    }
    if (sql.startsWith('UPDATE entity_records')) {
      assert.equal(values[1], orderEntity); assert.equal(values[2], 'demo-order');
      f.order = JSON.parse(values[0]); return [{}];
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      if (f.failAudit) throw Error('Audit unavailable');
      f.audit.push(values); return [{}];
    }
    assert.fail('Unexpected database access: ' + sql);
  };
  const db = { query, getConnection: async () => {
    let saved;
    return { query, beginTransaction: async () => { saved = structuredClone({ order: f.order, attempts: f.attempts, audit: f.audit }); },
      commit: async () => {}, rollback: async () => Object.assign(f, saved), release: () => {} };
  } };
  f.service = createNorthDemoService({ db, orderEntity, secret: () => 'only-test-session-secret-at-least-32-characters',
    loadConfig: async () => f.binding,
    verifySandbox: async (_config, data) => {
      f.proofCalls++;
      if (data) assert.equal(data.token, 'fixture-hosted-token');
      if (data && f.rejectTokenProof) throw Object.assign(Error('North sandbox mode could not be verified'), { status: 503 });
      if (!f.sandbox) throw Object.assign(Error('North sandbox mode could not be verified'), { status: 503 });
    },
    requestProvider: async (c, path, options = {}) => {
      f.providerCalls++;
      if (f.failProvider) throw Object.assign(Error('North sandbox response uncertain'), { status: 503 });
      assert.equal(c.environment, 'sandbox');
      if (path === '/api/sessions') {
        assert.equal(options.method, 'POST'); assert.equal(options.body.amount, 12.55);
        assert.equal(options.body.checkoutId, NORTH_DEMO_CHECKOUT); assert.equal(options.body.profileId, NORTH_DEMO_PROFILE);
        assert.equal(options.body.customerChoosesAmount, false);
        assert.equal(options.body.transactionType, 'SALE');
        return { token: 'fixture-hosted-token', session: { id: 'provider-session', checkoutId: c.checkout_id,
          profileId: c.profile_id, amount: 12.55, expiresAt: new Date(Date.now() + 30 * 60000).toISOString() } };
      }
      assert.equal(path, '/api/sessions/status'); assert.equal(options.token, 'fixture-hosted-token');
      const result = { status: f.status, body: { auth_resp: '00', auth_guid: 'sandbox-reference', auth_amount: f.receiptAmount } };
      if (f.afterStatus) await f.afterStatus();
      return result;
    }
  });
  return f;
}

test('only genuine full Super Admin demo sessions authorize sandbox operations', () => {
  assert.equal(demoAuthority(request(), 'demo-merchant').actorId, 'admin');
  for (const change of [r => { delete r.user; }, r => { r.merchantPreview = false; }, r => { r.actor.role = 'merchant_owner'; },
    r => { r.merchantContext.mode = 'read_only'; }, r => { r.merchantContext.is_demo = false; },
    r => { r.merchantContext.session_id = ''; }, r => { r.merchantContext.merchant_id = 'other'; }]) {
    const req = request(); change(req); assert.throws(() => demoAuthority(req, 'demo-merchant'), { status: 403 });
  }
});

test('configuration and order binding reject live profiles, other tenants, sessions, totals and paid orders', () => {
  for (const change of [c => { c.enabled = false; }, c => { c.environment = 'production'; }, c => { c.checkout_id = 'other'; },
    c => { c.profile_id = 'live'; }, c => { c.max_amount_cents = 100001; }]) {
    const c = binding(); change(c); assert.throws(() => validateDemoBinding(c));
  }
  for (const change of [o => { o.is_demo = false; }, o => { o.merchant_id = 'other'; }, o => { o.demo_session_id = 'other'; },
    o => { o.total = 0.49; }, o => { o.total = 12.555; }, o => { o.total = 1001; }, o => { o.transaction_id = 'real'; },
    o => { o.payment_status = 'paid'; }, o => { o.status = 'completed'; }, o => { o.payment_method = 'card'; }]) {
    const o = order(); change(o); assert.throws(() => assertDemoOrder(demoAuthority(request(), 'demo-merchant'), merchant(), o, binding()));
  }
});

test('status is unavailable without authorized demo context or provider sandbox proof', async () => {
  const f = fixture(); assert.equal((await f.service.status(request())).can_test, true);
  const req = request(); req.merchantContext.mode = 'read_only';
  assert.equal((await f.service.status(req)).can_test, false);
  f.sandbox = false; assert.equal((await f.service.status(request())).can_test, false);
  f.sandbox = true; f.merchant.is_demo = false;
  assert.equal((await f.service.status(request())).can_test, false);
  assert.equal(f.providerCalls, 0);
});

test('session retry resumes a single encrypted sandbox attempt and rechecks provider mode', async () => {
  const f = fixture(), req = request();
  const first = await f.service.create(req);
  assert.equal(first.provider, 'north_sandbox'); assert.equal(first.sandbox, true);
  assert.equal(first.north_session.sandbox, true); assert.equal(first.north_session.token, 'fixture-hosted-token');
  assert.ok(!f.attempts.get('demo-order').token_cipher.includes('fixture-hosted-token'));
  assert.equal((await f.service.create(req)).session_id, first.session_id);
  assert.equal(f.providerCalls, 2, 'one session create and one status lookup');
  f.sandbox = false; await assert.rejects(f.service.create(req), /sandbox mode/);
  assert.equal(f.providerCalls, 2);
});

test('uncertain attempts are retained and never retried as new provider sessions', async () => {
  const f = fixture(); f.failProvider = true;
  await assert.rejects(f.service.create(request()), /uncertain/);
  assert.equal(f.attempts.get('demo-order').state, 'uncertain');
  f.failProvider = false; await assert.rejects(f.service.create(request()), /reconciliation/);
  assert.equal(f.providerCalls, 1);
});

test('failed sandbox proof after session creation exposes no token and preserves the attempt for reconciliation', async () => {
  const f = fixture(); f.rejectTokenProof = true;
  await assert.rejects(f.service.create(request()), /sandbox mode/);
  const attempt = f.attempts.get('demo-order');
  assert.equal(attempt.state, 'uncertain'); assert.equal(attempt.token_cipher, undefined);
  assert.equal(f.order.payment_details.pending, true);
  f.rejectTokenProof = false;
  await assert.rejects(f.service.create(request()), /reconciliation/);
  assert.equal(f.providerCalls, 1);
});

test('pending sandbox orders cannot be manually simulated or edited through generic demo writes', async () => {
  const f = fixture(), req = request(); await f.service.create(req);
  assert.equal(f.order.payment_details.pending, true); assert.equal(f.order.payment_status, 'unpaid');
  req.body = { status: 'completed', payment_method: 'card', total: 12.55 };
  assert.throws(() => demoOrderRecord(req, f.order, 'Order', f.order.id), /Finish or reconcile/);
  assert.equal(f.order.payment_status, 'unpaid');
});

test('approval is exact-amount server verified and completes only the matching demo as simulated', async () => {
  const f = fixture(), req = request(), created = await f.service.create(req);
  req.body.session_id = created.session_id;
  assert.equal((await f.service.confirm(req)).status, 'pending');
  f.status = 'Declined'; assert.equal((await f.service.confirm(req)).status, 'declined');
  assert.equal(f.order.payment_status, 'unpaid');
  f.status = 'Approved'; f.receiptAmount = '12.54';
  await assert.rejects(f.service.confirm(req), /exact sandbox amount/);
  assert.equal(f.order.payment_status, 'unpaid');
  f.receiptAmount = '12.55';
  const paid = await f.service.confirm(req);
  assert.equal(paid.status, 'simulated'); assert.equal(paid.provider, 'north_sandbox'); assert.equal(paid.sandbox, true);
  assert.equal(f.order.status, 'completed'); assert.equal(f.order.payment_status, 'simulated');
  assert.equal(f.order.payment_details.no_funds_moved, true); assert.equal(f.order.payment_details.server_verified, true);
  for (const field of ['paid_at', 'transaction_id', 'north_reference', 'payment_intent_id']) assert.equal(f.order[field], undefined);
  const writes = f.audit.length;
  assert.equal((await f.service.confirm(req)).status, 'simulated');
  assert.equal(f.audit.length, writes, 'repeated confirmation is idempotent');
});

test('confirmation rejects different sessions, merchants, amounts and attempts before provider access', async () => {
  for (const change of [f => { f.order.demo_session_id = 'other'; }, f => { f.order.merchant_id = 'other'; },
    f => { f.order.is_demo = false; }, f => { f.merchant.is_demo = false; }, f => { f.order.total = 13; },
    f => { f.attempts.get('demo-order').actor_id = 'other'; }]) {
    const f = fixture(), req = request(); req.body.session_id = (await f.service.create(req)).session_id;
    change(f); await assert.rejects(f.service.confirm(req)); assert.equal(f.providerCalls, 1);
  }
});

test('revocation or an order change during provider verification prevents completion', async () => {
  for (const change of [f => { f.merchant.is_demo = false; }, f => { f.order.total = 13; },
    f => { f.order.demo_session_id = 'new-session'; }, f => { f.order.status = 'cancelled'; }]) {
    const f = fixture(), req = request(); req.body.session_id = (await f.service.create(req)).session_id;
    f.status = 'Approved'; f.afterStatus = () => change(f);
    await assert.rejects(f.service.confirm(req));
    assert.equal(f.order.payment_status, 'unpaid');
    assert.notEqual(f.attempts.get('demo-order').state, 'approved');
  }
});

test('audit failures fail closed before provider creation and roll back simulated completion', async () => {
  const f = fixture(); f.failAudit = true;
  await assert.rejects(f.service.create(request()), /Audit unavailable/);
  assert.equal(f.providerCalls, 0); assert.equal(f.attempts.size, 0);
  f.failAudit = false; const req = request(); req.body.session_id = (await f.service.create(req)).session_id;
  f.failAudit = true; f.status = 'Approved';
  await assert.rejects(f.service.confirm(req), /Audit unavailable/);
  assert.equal(f.order.payment_status, 'unpaid'); assert.equal(f.attempts.get('demo-order').state, 'open');
});

test('a delayed decline cannot overwrite an approval committed by a concurrent confirmation', async () => {
  const f = fixture(), req = request(); req.body.session_id = (await f.service.create(req)).session_id;
  let release, started;
  const paused = new Promise(resolve => { release = resolve; });
  const observed = new Promise(resolve => { started = resolve; });
  f.status = 'Declined'; f.afterStatus = async () => { started(); await paused; };
  const decline = f.service.confirm(req);
  await observed;
  f.afterStatus = null; f.status = 'Approved';
  assert.equal((await f.service.confirm(req)).status, 'simulated');
  release(); await decline;
  assert.equal(f.attempts.get('demo-order').state, 'approved');
  assert.equal(f.order.payment_status, 'simulated');
});

test('reversed or adjusting sandbox attempts cannot resume or complete from their old approved session',async()=>{
 for(const state of ['reversed','reversal_pending','reversal_uncertain','reversal_declined']){
  const f=fixture(),req=request();req.body.session_id=(await f.service.create(req)).session_id;
  f.attempts.get('demo-order').state=state;f.status='Approved';const calls=f.providerCalls;
  await assert.rejects(f.service.create(req),{code:'NORTH_DEMO_ADJUSTMENT_PENDING'});
  await assert.rejects(f.service.confirm(req),{code:'NORTH_DEMO_ADJUSTMENT_PENDING'});
  assert.equal(f.providerCalls,calls);assert.equal(f.order.payment_status,'unpaid');
 }
});
test('a sandbox adjustment during provider verification prevents stale approval and decline writes',async()=>{
 for(const status of ['Approved','Declined']){
  const f=fixture(),req=request();req.body.session_id=(await f.service.create(req)).session_id;
  f.status=status;f.afterStatus=()=>{f.attempts.get('demo-order').state='reversed';};
  if(status==='Approved')await assert.rejects(f.service.confirm(req),{code:'NORTH_DEMO_ADJUSTMENT_PENDING'});else await f.service.confirm(req);
  assert.equal(f.attempts.get('demo-order').state,'reversed');assert.equal(f.order.payment_status,'unpaid');
 }
});
