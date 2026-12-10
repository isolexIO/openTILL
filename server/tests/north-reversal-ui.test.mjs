import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

const file = new URL('../../src/components/payment/NorthPaymentReversal.jsx', import.meta.url);
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {let resolve, reject; const promise = new Promise((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};};
const attempt = {id: 'attempt-1', merchant_id: 'merchant-1', target_key: 'onlineorder:order-1', state: 'approved', local_paid: true};
const user = {id: 'owner-1', role: 'merchant_owner', merchant_id: 'merchant-1'};
const result = (status = 'not_requested') => ({success: true, provider: 'north', original_attempt_id: attempt.id, status, amount: 12.34, currency: 'USD', can_retry: false});

function harness({props = {merchantId: 'merchant-1', attempt}, exportName = 'NorthPaymentReversalAction', invoke = async () => ({data: result()})} = {}) {
  let cursor = 0, initial = true, tree;
  const state = [], effects = [], pending = [], module = {exports: {}};
  const react = {
    useState(value) {const i = cursor++; if (initial) state[i] = typeof value === 'function' ? value() : value; return [state[i], next => {state[i] = typeof next === 'function' ? next(state[i]) : next;}];},
    useRef(value) {const i = cursor++; if (initial) state[i] = {current: value}; return state[i];},
    useEffect(effect, deps) {const i = cursor++, old = effects[i]; if (!old || deps.some((value, index) => value !== old.deps[index])) {old?.cleanup?.(); effects[i] = {deps}; pending.push(() => {effects[i].cleanup = effect();});}},
  };
  const createElement = (type, props, ...children) => ({type, props: {...props, children}});
  const context = vm.createContext({module, exports: module.exports, createElement, Fragment: 'Fragment', Intl, require: id => {
    if (id === 'react') return react;
    if (id === '@/api/openTILLClient') return {openTILL: {functions: {invoke}}};
    return new Proxy({}, {get: (_, key) => key === '__esModule' ? true : String(key)});
  }});
  vm.runInContext(transformSync(fs.readFileSync(file, 'utf8'), {loader: 'jsx', format: 'cjs', jsxFactory: 'createElement', jsxFragment: 'Fragment'}).code, context);
  const render = () => {cursor = 0; tree = module.exports[exportName](props); initial = false; while (pending.length) pending.shift()(); return tree;};
  render();
  return {exports: module.exports, state, render, get tree() {return tree;}, setProps(value) {props = value; return render();}, unmount() {for (const effect of effects) effect?.cleanup?.();}};
}
function find(node, match) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {for (const child of node) {const found = find(child, match); if (found) return found;} return null;}
  return match(node) ? node : find(node.props?.children, match);
}
const words = node => Array.isArray(node) ? node.map(words).join(' ') : node && typeof node === 'object' ? words(node.props?.children) : String(node ?? '');
const button = (h, label) => find(h.tree, node => node.type === 'Button' && words(node).replace(/\s+/g, ' ').trim() === label);
async function review(h) {button(h, 'Review payment reversal').props.onClick(); await flush(); h.render();}
function setReason(h, value = 'Customer requested cancellation') {find(h.tree, node => node.props['aria-label'] === 'Reason for reversal').props.onChange({target: {value}}); h.render();}

test('only authorized real merchant sessions can review hosted online reversals', () => {
  const h = harness({exportName: 'default', props: {}}), can = h.exports.canReviewNorthReversal;
  const eligible = {user, merchantId: 'merchant-1', attempt};
  assert.equal(can(eligible), true);
  assert.equal(can({...eligible, user: {...user, merchant_id: undefined, merchantId: 'merchant-1'}}), true);
  for (const role of ['merchant_owner', 'merchant_admin', 'super_admin', 'root_admin']) assert.equal(can({...eligible, user: {...user, role}}), true);
  for (const role of ['admin', 'merchant_manager', 'staff', 'customer', 'ambassador']) assert.equal(can({...eligible, user: {...user, role}}), false);
  for (const change of [{preview: true}, {user: {...user, is_impersonating: true}}, {user: {...user, demo_session: true}}, {user: {...user, merchant_id: 'other'}}, {attempt: {...attempt, merchant_id: 'other'}}, {attempt: {...attempt, target_key: 'order:pos-1'}}, {attempt: {...attempt, is_demo: true}}, {attempt: {...attempt, local_paid: false}}, {attempt: {...attempt, state: 'open'}}]) assert.equal(can({...eligible, ...change}), false);
  for (const state of ['reversed', 'reversal_pending', 'reversal_uncertain', 'reversal_declined']) assert.equal(can({...eligible, attempt: {...attempt, state, local_paid: false}}), true);
  assert.equal(can({...eligible, attempt: {...attempt, target_key: 'invoice:invoice-1'}}), true);
});

test('reversal responses must bind to original payment, amount, provider and currency', () => {
  const check = harness().exports.northReversalResult;
  assert.equal(check(result(), attempt.id, 12.34).amount, 12.34);
  for (const patch of [{success: false}, {provider: 'paypal'}, {original_attempt_id: 'another'}, {currency: 'EUR'}, {amount: '12.34'}, {amount: 0}, {amount: NaN}, {amount: 15}, {status: 'paid'}]) assert.throws(() => check({...result(), ...patch}, attempt.id, 12.34), /could not be matched/);
});

test('review is read-only and confirmation requires a valid reason with an immutable amount', async () => {
  const calls = [], h = harness({invoke: async (name, body) => {calls.push({name, body}); return {data: result()};}});
  assert.equal(calls.length, 0, 'No background reversal or status request');
  await review(h);
  assert.deepEqual(calls.map(call => call.name), ['getNorthReversalStatus']);
  assert.match(words(h.tree), /Full payment amount:.*12\.34/);
  assert.equal(button(h, 'Reverse $12.34').props.disabled, true);
  setReason(h, 'bad'); assert.equal(button(h, 'Reverse $12.34').props.disabled, true);
  setReason(h, 'valid\nreason'); assert.equal(button(h, 'Reverse $12.34').props.disabled, true);
  setReason(h); assert.equal(button(h, 'Reverse $12.34').props.disabled, false);
  assert.equal(find(h.tree, node => node.type === 'Input' && ['number', 'hidden'].includes(node.props.type)), null);
});

test('confirmation sends one exact reversal despite repeated clicks, then cannot resend', async () => {
  const calls = [], pending = deferred();
  const h = harness({invoke: async (name, body) => {calls.push({name, body}); return name === 'getNorthReversalStatus' ? {data: result()} : pending.promise;}});
  await review(h); setReason(h);
  const confirm = button(h, 'Reverse $12.34').props.onClick;
  const first = confirm(); await confirm(); h.render();
  assert.equal(button(h, 'Refresh status').props.disabled, true);
  assert.equal(button(h, 'Close').props.disabled, true);
  assert.equal(button(h, 'Reverse $12.34'), null);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), {name: 'reverseNorthHostedSale', body: {merchant_id: 'merchant-1', attempt_id: 'attempt-1', reason: 'Customer requested cancellation'}});
  pending.resolve({data: result('reversed')}); await first; h.render(); await confirm();
  assert.match(words(h.tree), /Payment reversed in full/);
  assert.equal(calls.length, 2);
  assert.equal(button(h, 'Reverse $12.34'), null);
});

for (const status of ['dispatching', 'uncertain', 'declined', 'needs_attention', 'reversed']) {
  test(`an existing ${status} reversal only offers status checks`, async () => {
    const calls = [], h = harness({invoke: async name => {calls.push(name); return {data: result(status)};}});
    await review(h);
    assert.equal(button(h, 'Reverse $12.34'), null);
    assert.equal(find(h.tree, node => node.props['aria-label'] === 'Reason for reversal'), null);
    await button(h, 'Refresh status').props.onClick(); h.render();
    assert.deepEqual(calls, ['getNorthReversalStatus', 'getNorthReversalStatus']);
  });
}

test('a lost reversal response never enables a resend even when status reports no record', async () => {
  const calls = [], h = harness({invoke: async name => {calls.push(name); if (name === 'reverseNorthHostedSale') throw new Error('Network lost'); return {data: result()};}});
  await review(h); setReason(h); await button(h, 'Reverse $12.34').props.onClick(); h.render();
  assert.match(words(h.tree), /outcome is uncertain/);
  await button(h, 'Refresh status').props.onClick(); h.render();
  assert.equal(button(h, 'Reverse $12.34'), null);
  assert.match(words(h.tree), /will not resend the request/);
  assert.equal(calls.filter(name => name === 'reverseNorthHostedSale').length, 1);
});

test('eligibility errors cannot expose confirmation and a closed instance ignores late results', async () => {
  const denied = harness({invoke: async () => {throw new Error('Recurring agreement is not eligible');}});
  await review(denied); assert.equal(button(denied, 'Reverse $12.34'), null);
  assert.match(words(denied.tree), /Recurring agreement is not eligible/);
  const delayed = deferred(), h = harness({invoke: () => delayed.promise});
  button(h, 'Review payment reversal').props.onClick(); h.unmount(); delayed.resolve({data: result()}); await flush();
  assert.equal(h.state[2], null);
});

test('merchant reports expose the financial control and order views distinguish reversed payments', () => {
  const report = fs.readFileSync(new URL('../../src/components/payment/NorthPaymentReport.jsx', import.meta.url), 'utf8');
  assert.match(report, /auth\.me\(\)/); assert.match(report, /Payment reversal/); assert.match(report, /<NorthPaymentReversal/);
  assert.match(report, /isMerchantPreview/);
  const orders = fs.readFileSync(new URL('../../src/pages/OnlineOrders.jsx', import.meta.url), 'utf8');
  assert.match(orders, /payment_status === 'reversed'/);
  assert.match(orders, /payment_status !== 'reversed'/);
  assert.match(orders, /order status above describes fulfillment separately/);
});
