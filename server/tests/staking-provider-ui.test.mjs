import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const fakeComponent = name => Object.assign(() => null, { displayName: name });
const nodes = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(nodes)];
const text = tree => typeof tree === 'object' ? (tree?.children || []).map(text).join(' ') : String(tree || '');
function loadComponent(name, states = [], response = { ok: true, status: 200, body: { success: true, config: {} } }) {
  let position = 0;
  const changes = [], requests = [];
  const react = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }), useState: initial => { const index = position++; return [index in states ? states[index] : typeof initial === 'function' ? initial() : initial, value => changes.push([index, value])]; }, useEffect: () => {} };
  const require = name => name === 'react' ? react : new Proxy({ __esModule: true, default: fakeComponent(name) }, { get: (target, key) => key in target ? target[key] : fakeComponent(key) });
  const module = { exports: {} };
  const code = transformSync(readFileSync(new URL(`../../src/components/superadmin/${name}.jsx`, import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs', define: { 'import.meta.env': '{}' } }).code;
  vm.runInNewContext(code, { require, module, exports: module.exports, React: react, Date, console,
    window: { localStorage: { getItem: key => key === 'opentill_access_token' ? 'test-only-session' : null } },
    fetch: async (url, options) => { requests.push({ url, options }); return { ...response, json: async () => response.body }; },
  });
  return { exports: module.exports, render: () => module.exports.default({}), changes, requests };
}

test('future provider settings are limited to active non-preview root and super administrators', () => {
  const { canConfigureStakingProvider } = loadComponent('ThirdPartyStakingSettings').exports;
  for (const role of ['root_admin', 'super_admin']) assert.equal(canConfigureStakingProvider({ role, status: 'active' }), true);
  for (const role of ['admin', 'merchant_admin', 'ambassador', 'customer']) assert.equal(canConfigureStakingProvider({ role, status: 'active' }), false);
  for (const flag of ['is_impersonating', 'is_demo', 'demo_session', 'demo_session_id']) assert.equal(canConfigureStakingProvider({ role: 'super_admin', status: 'active', [flag]: true }), false);
  assert.equal(canConfigureStakingProvider({ role: 'super_admin', status: 'suspended' }), false);
  assert.equal(canConfigureStakingProvider(null), false);
});

test('saving the draft sends only connection metadata and its version, never activation or native staking fields', async () => {
  const saved = { provider_name: 'Future provider', version: 3, enabled: false };
  const view = loadComponent('ThirdPartyStakingSettings', [{ version: 2 }, { provider_name: 'Future provider', enabled: true, staking_apy: 12, staking_vault_address: 'unused', private_key: 'not-a-real-key' }, false, '', '', false], { ok: true, status: 200, body: { success: true, config: saved } });
  await nodes(view.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(view.requests.length, 1);
  const { url, options } = view.requests[0];
  assert.equal(url, '/api/staking-provider/admin');
  assert.equal(options.method, 'PUT');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.headers.Authorization, 'Bearer test-only-session');
  assert.deepEqual(JSON.parse(options.body), { provider_name: 'Future provider', website_url: '', documentation_url: '', api_base_url: '', credential_reference: '', expected_version: 2 });
  assert.equal(view.changes.some(([index, value]) => index === 4 && /The service remains disabled/.test(value)), true);
});

test('conflicting draft saves report failure and require refresh instead of overwriting another administrator', async () => {
  const view = loadComponent('ThirdPartyStakingSettings', [{ version: 2 }, { provider_name: 'Future provider' }, false, '', '', false], { ok: false, status: 409, body: { error: 'Provider draft changed. Refresh first.' } });
  await nodes(view.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(view.changes.some(([index, value]) => index === 3 && value === 'Provider draft changed. Refresh first.'), true);
  assert.equal(view.changes.some(([index, value]) => index === 5 && value === true), true);
  const stale = loadComponent('ThirdPartyStakingSettings', [{ version: 2 }, { provider_name: 'Future provider' }, false, '', '', true]);
  await nodes(stale.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(stale.requests.length, 0);
});

test('provider draft renders disabled status and offers neither activation nor wallet signing', () => {
  const tree = loadComponent('ThirdPartyStakingSettings', [{ version: 0 }, {}, false, '', '', false]).render();
  assert.match(text(tree), /Draft only · Disabled/);
  assert.match(text(tree), /This optional draft does not affect POS activation/);
  assert.match(text(tree), /not a key or secret/);
  const actions = nodes(tree).filter(node => node.type?.displayName === 'Button').map(text);
  assert.deepEqual(actions, [' Save provider draft', ' Refresh draft']);
  assert.equal(nodes(tree).some(node => ['Switch', 'WalletMultiButton'].includes(node.type?.displayName)), false);
});

test('ordinary admin vault view has no provider tab and no retired native stake inputs', () => {
  const tree = loadComponent('VaultManager', [null, false, false, false, 'general', {}]).render();
  assert.equal(text(tree).includes('External provider draft'), false);
  assert.doesNotMatch(text(tree), /Staking Parameters|Staking APY|Lockup Period|Staking Vault Address/);
  assert.match(text(tree), /Network/);
  assert.match(text(tree), /Save Vault Settings/);
});
