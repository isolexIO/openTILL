import {installNorthDemoFixture} from './fixtures/provider-bindings.mjs';
installNorthDemoFixture();
import test from 'node:test';
import assert from 'node:assert/strict';
const { verifyNorthDemoFormData, verifyNorthDemoSandbox } = await import('../north-demo-proof.js');
const { NORTH_DEMO_CHECKOUT, NORTH_DEMO_PROFILE } = await import('../north-demo-policy.js');

const config = { enabled: true, environment: 'sandbox', merchant_id: 'demo', checkout_id: NORTH_DEMO_CHECKOUT,
  profile_id: NORTH_DEMO_PROFILE, credential_file: '/private/test.json', max_amount_cents: 100000 };
const form = () => ({ type: 'data', nodes: [null, { type: 'data', data: [
  { themeVars: 1, checkoutConfig: 2 }, {}, { isSandbox: 3, isDesigner: 4, checkoutId: 5, isProduction: 3 },
  true, false, NORTH_DEMO_CHECKOUT
], uses: {} }, { type: 'data', data: [null] }] });
const session = () => ({ token: 'private-fixture-token', session: { id: 'session', checkoutId: NORTH_DEMO_CHECKOUT, profileId: NORTH_DEMO_PROFILE } });

test('provider structured sandbox proof permits North production hosting only when sandbox is true', () => {
  assert.deepEqual(verifyNorthDemoFormData(form(), config), { sandbox: true, checkout_id: NORTH_DEMO_CHECKOUT });
});

test('proof rejects live, designer, wrong checkout, unknown format and ambiguous configuration nodes', () => {
  for (const change of [p => { p.nodes[1].data[3] = false; }, p => { p.nodes[1].data[3] = 'true'; },
    p => { p.nodes[1].data[4] = true; }, p => { p.nodes[1].data[5] = 'other-checkout'; },
    p => { delete p.nodes[1].data[2].isSandbox; }, p => { p.nodes[1].data[2].isSandbox = -1; },
    p => { p.nodes[1].data[2].isSandbox = 1.5; }, p => { p.nodes[1].data[2].isSandbox = 999999; },
    p => { p.nodes[1].data[0].checkoutConfig = -1; }, p => { p.nodes[1].data[0].checkoutConfig = '2'; },
    p => { p.nodes[1].data[0].checkoutConfig = 0; }, p => { p.nodes.push(structuredClone(p.nodes[1])); },
    p => { p.type = 'redirect'; }, p => { p.nodes[1].data[0] = '<script>isSandbox:true</script>'; }]) {
    const p = form(); change(p); assert.throws(() => verifyNorthDemoFormData(p, config), { code: 'NORTH_DEMO_MODE_UNVERIFIED' });
  }
});

test('proof requests only fixed provider data with bound token and never exposes that token in errors', async () => {
  let calls = 0;
  const transport = async (url, options) => {
    calls++;
    const target = new URL(url);
    assert.equal(target.origin, 'https://checkout.north.com'); assert.equal(target.pathname, '/form/__data.json');
    assert.equal(target.searchParams.get('token'), 'private-fixture-token');
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined, 'Do not send the private API key to a hosted form');
    return Response.json(form());
  };
  assert.equal((await verifyNorthDemoSandbox(config, undefined, { transport })).sandbox_verified, false);
  assert.equal(calls, 0, 'readiness does not create a provider session');
  assert.equal((await verifyNorthDemoSandbox(config, session(), { transport })).sandbox, true);
  assert.equal(calls, 1);
  const wrong = session(); wrong.session.profileId = 'live-profile';
  await assert.rejects(verifyNorthDemoSandbox(config, wrong, { transport }), { code: 'NORTH_DEMO_MODE_UNVERIFIED' });
  assert.equal(calls, 1);
  await assert.rejects(verifyNorthDemoSandbox(config, session(), { transport: async () => { throw Error('private-fixture-token'); } }),
    error => error.code === 'NORTH_DEMO_MODE_UNVERIFIED' && !error.message.includes('private-fixture-token'));
});

test('HTML, invalid JSON, oversized bodies and redirects fail closed', async () => {
  for (const response of [new Response('<script>isSandbox:true</script>', { headers: { 'Content-Type': 'text/html' } }),
    new Response('invalid', { headers: { 'Content-Type': 'application/json' } }),
    Response.json(form(), { status: 302 }),
    Response.json(form(), { headers: { 'Content-Length': String(1024 * 1024 + 1) } }),
    new Response(' '.repeat(1024 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } })]) {
    await assert.rejects(verifyNorthDemoSandbox(config, session(), { transport: async () => response }), { code: 'NORTH_DEMO_MODE_UNVERIFIED' });
  }
});
