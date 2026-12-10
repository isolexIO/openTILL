import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { networkTermsForm, networkTermsRequest, usdcAmount, networkAwardStatus, networkBatchStatus, networkRequest } from '../../src/lib/ambassadorNetworkClient.js';

test('a new network starts with recruitment, compensation and automatic payment disabled', () => {
  assert.deepEqual(networkTermsForm(), { allow_sub_ambassadors: false, enabled: false, commission_percent: '0.00', signup_bonus_usd: '0.00', autopay_enabled: false, agreement_reference: '', expected_version: 0 });
});

test('network saves include the agreement version and keep recruitment independent of compensation', () => {
  const form = { ...networkTermsForm({ version: 3 }), allow_sub_ambassadors: true };
  assert.deepEqual(networkTermsRequest('amb-parent', form), { ambassador_id: 'amb-parent', ...form });
  const payable = { ...form, allow_sub_ambassadors: false, enabled: true, commission_percent: '12.50', agreement_reference: '  contract-v3  ', autopay_enabled: true };
  assert.equal(networkTermsRequest('amb-parent', payable).agreement_reference, 'contract-v3');
  assert.equal(networkTermsRequest('amb-parent', payable).allow_sub_ambassadors, false);
});

test('invalid financial inputs never become a network request', () => {
  const form = { ...networkTermsForm(), enabled: true, commission_percent: '10', agreement_reference: 'contract-1' };
  for (const value of ['-1', '1e2', '0.001', 'NaN', '100.01']) assert.throws(() => networkTermsRequest('amb', { ...form, commission_percent: value }));
  for (const value of [-1, NaN, 0.5]) assert.throws(() => networkTermsRequest('amb', { ...form, expected_version: value }));
  assert.throws(() => networkTermsRequest('amb', { ...form, agreement_reference: '' }), /agreement reference/);
  assert.throws(() => networkTermsRequest('amb', { ...form, enabled: false, autopay_enabled: true }), /Enable the agreed/);
  assert.throws(() => networkTermsRequest('amb', { ...form, allow_sub_ambassadors: 'true' }));
  assert.throws(() => networkTermsRequest('amb', { ...form, commission_percent: '0', signup_bonus_usd: '0' }), /positive/);
});

test('USDC amounts remain exact above JavaScript floating-point range', () => {
  assert.equal(usdcAmount('9007199254740993'), '90,071,992,547,409.93 USDC');
  assert.equal(usdcAmount('101'), '1.01 USDC');
  assert.equal(usdcAmount('oops'), '—');
  assert.equal(networkAwardStatus({ status: 'queued', payout_status: 'usdc_paid' }), 'usdc paid');
});

test('batch status reflects reconciled payments even when its original ledger status remains queued', () => {
  assert.equal(networkBatchStatus({ status: 'queued', awards_count: 2, paid_count: 2, review_count: 0 }), 'Paid · 2/2');
  assert.equal(networkBatchStatus({ status: 'queued', awards_count: 3, paid_count: 1, review_count: 0 }), 'Partly paid · 1/3');
  assert.equal(networkBatchStatus({ status: 'queued', awards_count: 3, paid_count: 1, review_count: 1 }), '1 need review · 1/3 paid');
});

test('API failures preserve conflict status and never look like a successful save', async () => {
  const previousFetch = globalThis.fetch, previousWindow = globalThis.window;
  const requests = [];
  globalThis.window = { localStorage: { getItem: key => key === 'opentill_access_token' ? 'test-user-session' : null } };
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return { ok: false, status: 409, json: async () => ({ error: 'Terms changed. Refresh before saving.' }) }; };
  try {
    await assert.rejects(networkRequest('/api/ambassador-network/terms', { expected_version: 1 }), error => error.status === 409 && /Terms changed/.test(error.message));
    assert.equal(requests[0].options.headers.Authorization, 'Bearer test-user-session');
    assert.equal(requests[0].options.cache, 'no-store');
    assert.equal(requests[0].options.method, 'POST');
  } finally { globalThis.fetch = previousFetch; globalThis.window = previousWindow; }
});

const component = name => Object.assign(() => null, { componentName: name });
function treeNodes(tree) { return !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(treeNodes)]; }
function treeText(tree) { return typeof tree === 'object' ? (tree?.children || []).map(treeText).join(' ') : String(tree || ''); }
function renderer(file, states, api = {}) {
  let position = 0;
  const changes = [], calls = [];
  const react = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }), useState: () => { const i = position++; return [states[i], value => changes.push([i, value])]; }, useCallback: fn => fn, useEffect: () => {} };
  const networkAPI = new Proxy(api, { get: (o, key) => async (...args) => { calls.push([key, ...args]); return o[key] ? o[key](...args) : {}; } });
  const modules = { react, '@/lib/ambassadorNetworkClient': { networkTermsForm, networkTermsRequest, usdcAmount, networkAwardStatus, networkBatchStatus, networkAPI }, '@/components/ui/use-toast': { useToast: () => ({ toast: () => {} }) } };
  const require = name => modules[name] || new Proxy({ __esModule: true, default: component(name.split('/').at(-1)) }, { get: (o, key) => key in o ? o[key] : component(key) });
  const code = transformSync(readFileSync(new URL(file, import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
  const module = { exports: {} };
  vm.runInNewContext(code, { require, module, exports: module.exports, React: react, console, Date, BigInt, setTimeout: () => {} });
  return { render: props => module.exports.default(props), changes, calls };
}

test('disabled recruitment never exposes an old link or code even when the server returns one', () => {
  const view = renderer('../../src/components/dealer/AmbassadorRecruitment.jsx', [{ can_recruit_sub_ambassadors: false, referral_code: 'old-code', share_url: 'https://main.opentill.io/DealerLanding?dealer_id=old-code' }, [], { terms: null, awards: [] }, false, '', '']);
  const tree = view.render({ dealer: { id: 'legacy-id' } });
  assert.match(treeText(tree), /recruitment is not enabled/);
  assert.equal(treeNodes(tree).filter(n => n.props['aria-label'] === 'Your ambassador recruitment link').length, 0);
  assert.equal(treeText(tree).includes('old-code'), false);
  assert.match(treeText(tree), /existing referrals remain attached/);
});

test('enabled recruitment uses the canonical server link and shows actual paid earnings', () => {
  const info = { can_recruit_sub_ambassadors: true, referral_code: 'canonical-id', share_url: 'https://main.opentill.io/DealerLanding?dealer_id=canonical-id' };
  const view = renderer('../../src/components/dealer/AmbassadorRecruitment.jsx', [info, [{ id: 'child', name: 'Sub ambassador', status: 'active' }], { terms: { enabled: true, commission_bps: 1000, signup_bonus_cents: '500', version: 2 }, awards: [{ id: 'award', child_id: 'child', amount_cents: '1234', terms_version: 2, kind: 'sub_ambassador_commission', status: 'queued', payout_status: 'usdc_paid' }] }, false, '', '']);
  const tree = view.render({ dealer: { id: 'legacy-id' } });
  assert.equal(treeNodes(tree).find(n => n.props['aria-label'] === 'Your ambassador recruitment link').props.value, info.share_url);
  assert.match(treeText(tree), /12.34 USDC/);
  assert.match(treeText(tree), /usdc paid/);
  assert.match(treeText(tree), /does not reduce their earnings/);
});

test('saving agreement calls only the dedicated versioned API and refreshes data', async () => {
  const form = { ...networkTermsForm({ version: 2 }), allow_sub_ambassadors: true, enabled: true, commission_percent: '8.25', agreement_reference: 'agreement-3' };
  const data = { ambassadors: [{ id: 'parent', name: 'Parent' }], terms: [], awards: [], batches: [] };
  const view = renderer('../../src/components/rootadmin/SubAmbassadorNetworkSettings.jsx', [data, 'parent', form, false, '', '', false], { admin: async () => data });
  const tree = view.render({});
  await treeNodes(tree).find(n => n.type?.componentName === 'Button' && treeText(n) === 'Save network agreement').props.onClick();
  assert.equal(view.calls[0][0], 'saveTerms');
  assert.equal(view.calls[0][1].ambassador_id, 'parent');
  assert.equal(view.calls[0][1].expected_version, 2);
  assert.equal(view.calls[0][1].commission_percent, '8.25');
  assert.equal(view.calls[1][0], 'admin');
});

test('conflicting agreement saves require refresh and report the server reason', async () => {
  const form = { ...networkTermsForm(), allow_sub_ambassadors: true };
  const view = renderer('../../src/components/rootadmin/SubAmbassadorNetworkSettings.jsx', [{ ambassadors: [{ id: 'parent', name: 'Parent' }], terms: [], awards: [], batches: [] }, 'parent', form, false, '', '', false], { saveTerms: async () => { throw Object.assign(Error('Agreement changed. Refresh first.'), { status: 409 }); } });
  const tree = view.render({});
  await treeNodes(tree).find(n => n.type?.componentName === 'Button' && treeText(n) === 'Save network agreement').props.onClick();
  assert.equal(view.changes.some(([index, value]) => index === 6 && value === true), true);
  assert.equal(view.changes.some(([index, value]) => index === 4 && value === 'Agreement changed. Refresh first.'), true);
});

