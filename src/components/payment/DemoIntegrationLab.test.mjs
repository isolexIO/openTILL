import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {assertDemoSimulationResult, assertNorthLabResult, assertNorthLabSession, demoPaymentPageContext, demoReceiptText, rejectedDemoRequest, validDemoAmount, validDemoReceipt} from './demoIntegrationLabModel.mjs';

const receipt = {id: 'test-1', test_id: 'test-1', number: 'DEMO-1', simulated: true, no_funds_moved: true, mode: 'provider_sandbox', status: 'approved', currency: 'USD', amount_usd: '2.16', provider: 'north', channel: 'online', created_at: '2026-12-01T15:00:00.000Z'};
const attempt = {channel: 'online', amount_usd: '2.16'};
const session = {success: true, sandbox: true, provider: 'north_sandbox', session_id: 'session-1', order_id: 'demo-order-1', test_id: 'test-1', north_session: {id: 'session-1', sandbox: true, token: 'test-only-placeholder', amount: '2.16'}};
const result = {success: true, sandbox: true, provider: 'north_sandbox', session_id: 'session-1', order_id: 'demo-order-1', status: 'simulated', receipt};

test('trusted full demo context wins over URL and stale PIN merchant IDs', () => {
  assert.deepEqual(demoPaymentPageContext({demo_session: true, is_impersonating: true, merchant_id: 'demo-a'}, 'live-b', 'live-c'), {merchantId: 'demo-a', demo: true});
  assert.throws(() => demoPaymentPageContext({demo_session: true, is_impersonating: true}, 'live-b', 'live-c'));
});
test('query override remains available to real administrators only', () => {
  assert.deepEqual(demoPaymentPageContext({role: 'super_admin'}, 'selected', 'own'), {merchantId: 'selected', demo: false});
  assert.deepEqual(demoPaymentPageContext({role: 'merchant_admin'}, 'other', 'own'), {merchantId: 'own', demo: false});
  assert.equal(demoPaymentPageContext({demo_session: true}, null, 'own').demo, false);
});
test('client test amounts match server bounds before starting a retained request', () => {
  for (const value of ['0.50', '2.16', '1000.00']) assert.equal(validDemoAmount(value), true);
  for (const value of ['0.49', '1000.01', '001.00', '1e2', '-1', '2.165', '', 'NaN']) assert.equal(validDemoAmount(value), false);
});
test('definite request denial unlocks controls while uncertain attempts keep their retry identity', () => {
  for (const mode of ['north', 'simulator']) {
    for (const status of [400, 401, 403, 404, 422]) assert.equal(rejectedDemoRequest({status}, mode), true);
    for (const status of [429, 500, 503, undefined]) assert.equal(rejectedDemoRequest({status}, mode), false);
  }
  assert.equal(rejectedDemoRequest({status: 409}, 'north'), false);
  assert.equal(rejectedDemoRequest({status: 409}, 'simulator'), true);
});
test('North sessions must be sandbox, match response binding and exact test amount', () => {
  assert.equal(assertNorthLabSession(session, attempt), session);
  for (const invalid of [
    {...session, sandbox: false}, {...session, provider: 'north'}, {...session, session_id: 'other'},
    {...session, order_id: null}, {...session, test_id: null},
    {...session, north_session: {...session.north_session, sandbox: false}},
    {...session, north_session: {...session.north_session, amount: '2.17'}},
    {...session, north_session: {...session.north_session, token: undefined}},
  ]) assert.throws(() => assertNorthLabSession(invalid, attempt));
});
test('simulator receipts must match the requested gateway, channel, amount and outcome', () => {
  const request = {provider: 'paypal', channel: 'invoice', scenario: 'declined', amount_usd: '2.16'};
  const valid = {success: true, simulated: true, no_funds_moved: true, receipt: {...receipt, mode: 'simulator', provider: 'paypal', channel: 'invoice', status: 'declined'}};
  assert.equal(assertDemoSimulationResult(valid, request), valid);
  for (const change of [{provider: 'north'}, {channel: 'online'}, {status: 'approved'}, {amount_usd: '5.00'}, {mode: 'provider_sandbox'}]) {
    assert.throws(() => assertDemoSimulationResult({...valid, receipt: {...valid.receipt, ...change}}, request));
  }
});
test('hosted sandbox cannot be used for the in-person POS', () => {
  assert.throws(() => assertNorthLabSession(session, {...attempt, channel: 'in_person'}));
  assert.doesNotThrow(() => assertNorthLabSession(session, {...attempt, channel: 'invoice'}));
});
test('resume-only North sessions do not require mounting another token', () => {
  assert.doesNotThrow(() => assertNorthLabSession({...session, north_session: {...session.north_session, token: undefined, resume_only: true}}, attempt));
});
test('North confirmation cannot accept real paid status, another order or another session', () => {
  assert.equal(assertNorthLabResult(result, session), result);
  for (const invalid of [
    {...result, status: 'paid'}, {...result, sandbox: false}, {...result, provider: 'north'},
    {...result, order_id: 'other'}, {...result, session_id: 'other'}, {...result, receipt: null},
    {...result, receipt: {...receipt, mode: 'simulator'}},
    {...result, receipt: {...receipt, no_funds_moved: false}},
    {...result, receipt: {...receipt, id: 'other'}},
    {...result, receipt: {...receipt, amount_usd: '5.00'}},
    {...result, receipt: {...receipt, status: 'declined'}},
  ]) assert.throws(() => assertNorthLabResult(invalid, session));
});
test('pending and declined North results do not imply successful payment', () => {
  for (const status of ['pending', 'declined']) assert.doesNotThrow(() => assertNorthLabResult({...result, status, receipt: undefined}, session));
});
test('receipt exports require explicit demo flags and always identify no real payment', () => {
  assert.equal(validDemoReceipt(receipt), true);
  assert.equal(validDemoReceipt({...receipt, status: 'reversed'}), true);
  for (const change of [{simulated: false}, {no_funds_moved: false}, {currency: 'EUR'}, {mode: 'live'}, {status: 'paid'}, {amount_usd: 'NaN'}, {amount_usd: '0'}, {id: undefined}]) {
    const invalid = {...receipt, ...change};
    assert.equal(validDemoReceipt(invalid), false);
    assert.throws(() => demoReceiptText(invalid, 'Demo merchant'));
  }
  const text = demoReceiptText(receipt, 'Demo merchant');
  assert.match(text, /NO FUNDS MOVED/); assert.match(text, /not proof of a real payment/); assert.match(text, /\$2\.16 USD/);
});
test('demo payment page resolves auth before live settings and mounts its own lab', async () => {
  const source = readFileSync(new URL('../../pages/OpenTILLPayments.jsx', import.meta.url), 'utf8');
  assert.match(source, /const viewer=await openTILL\.auth\.me\(\)/);
  assert.ok(source.indexOf('if(loading)return') < source.indexOf('if(demo)return'));
  assert.ok(source.indexOf('if(demo)return') < source.indexOf('<CardTerminalSetup'));
  assert.match(source, /<DemoIntegrationLab key=\{merchantId\} merchantId=\{merchantId\}/);
  const start = source.indexOf('useEffect(()=>{let active=true;'), end = source.indexOf('},[]);', start) + '},[]);'.length;
  assert.ok(start >= 0 && end > start, 'Locate the actual authenticated loading effect');
  for (const mode of ['demo', 'live', 'cancelled']) {
    let resolveAuth, effect;
    const auth = new Promise(resolve => {resolveAuth = resolve;}), calls = [];
    vm.runInNewContext(source.slice(start, end), {
      useEffect: callback => {effect = callback;}, URLSearchParams, window: {location: {search: '?merchant_id=foreign'}},
      openTILL: {auth: {me: () => auth}, entities: {Merchant: {get: async id => {calls.push(['merchant', id]); return {id, country: 'CA'};}}}},
      demoPaymentPageContext, getMerchantId: async () => {calls.push(['context']); return 'own';},
      load: async id => calls.push(['live-settings', id]),
      setMerchantId() {}, setDemo() {}, setMerchant() {}, setLoading() {}, setError: message => assert.fail(message),
    });
    const cleanup = effect();
    assert.deepEqual(calls, [], 'No merchant or gateway read may precede authenticated context');
    if (mode === 'cancelled') cleanup();
    resolveAuth(mode === 'demo' ? {demo_session: true, is_impersonating: true, merchant_id: 'demo-a'} : {role: 'merchant_owner'});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, mode === 'live' ? [['context'], ['merchant', 'own'], ['live-settings', 'own']] : mode === 'cancelled' ? [['context']] : []);
    cleanup();
  }
});
test('lab creates sandbox sessions only from explicit actions and preserves retry identities', () => {
  const source = readFileSync(new URL('./DemoIntegrationLab.jsx', import.meta.url), 'utf8');
  assert.match(source, /simulatorAttempt\.current \|\|= /);
  assert.match(source, /northAttempt\.current \|\|= /);
  assert.match(source, /createNorthDemoOnlineCheckoutSession/);
  assert.doesNotMatch(source, /createNorthDemoCheckoutSession|confirmNorthDemoOrderPayment|saveNorth|savePayPal|saveMoonPay/);
  assert.match(source, /<NorthCheckout key=\{northSession\.session_id\} sandbox/);
  assert.match(source, /onClick=\{openNorth\}/);
});
