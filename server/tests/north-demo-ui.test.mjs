import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import * as currency from '../../shared/currency.js';
import {posCheckoutQuantity} from '../../src/lib/serialScale.js';

const checkout = 'components/payment/NorthCheckout.jsx', demo = 'components/payment/NorthDemoPayments.jsx';
const deferred = () => {let resolve, reject; const promise = new Promise((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};};
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness(name, props, {exportName = 'default', invoke = async () => {}, sdk, inner = false, mocks = {}} = {}) {
  let cursor = 0, initial = true, tree;
  const state = [], effects = [], pending = [], module = {exports: {}};
  const react = {
    useState(value) {const i = cursor++; if (initial) state[i] = typeof value === 'function' ? value() : value; return [state[i], next => {state[i] = typeof next === 'function' ? next(state[i]) : next;}];},
    useRef(value) {const i = cursor++; if (initial) state[i] = {current: value}; return state[i];},
    useEffect(effect, deps) {const i = cursor++, old = effects[i]; if (!old || deps.some((value, index) => value !== old.deps[index])) {old?.cleanup?.(); effects[i] = {deps}; pending.push(() => {effects[i].cleanup = effect();});}},
  };
  const createElement = (type, props, ...children) => ({type, props: {...props, children}});
  const context = vm.createContext({module, exports: module.exports, createElement, Fragment: 'Fragment', console, crypto: {randomUUID: () => 'random-id'}, window: {checkout: sdk}, require: id => {
    if (id === 'react') return react;
    if (id === '../../../shared/currency.js') return currency;
    if (id === '@/api/openTILLClient') return {openTILL: {functions: {invoke}}};
    if (mocks[id]) return mocks[id];
    return new Proxy({}, {get: (_, key) => key === '__esModule' ? true : String(key)});
  }});
  vm.runInContext(transformSync(fs.readFileSync(new URL('../../src/' + name, import.meta.url), 'utf8'), {loader: 'jsx', format: 'cjs', jsxFactory: 'createElement', jsxFragment: 'Fragment'}).code, context);
  let component = module.exports[exportName];
  if (inner) component = component(props).type;
  const render = () => {cursor = 0; tree = component(props); initial = false; while (pending.length) pending.shift()(); return tree;};
  render();
  return {exports: module.exports, state, render, get tree() {return tree;}, setProps(value) {props = value; return render();}, unmount() {for (const effect of effects) effect?.cleanup?.();}};
}
function find(node, match) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {for (const value of node) {const found = find(value, match); if (found) return found;} return null;}
  return match(node) ? node : find(node.props?.children, match);
}
const words = node => Array.isArray(node) ? node.map(words).join(' ') : node && typeof node === 'object' ? words(node.props?.children) : String(node ?? '');
const button = (h, text) => find(h.tree, node => node.type === 'button' && words(node).includes(text));
const simulated = {status: 'simulated', sandbox: true, provider: 'north_sandbox'};
const session = {id: 'test-session', amount: 1, sandbox: true, resume_only: true};

test('live and sandbox checkout completion results cannot cross environments', () => {
  const h = harness(checkout, {session, sandbox: true});
  const complete = h.exports.northCheckoutComplete;
  assert.equal(complete(simulated, true), true);
  assert.equal(complete(simulated, false), false);
  for (const result of [{status: 'paid'}, {...simulated, status: 'paid'}, {...simulated, sandbox: false}, {...simulated, provider: 'north'}, {...simulated, status: 'pending'}, {...simulated, status: 'declined'}]) assert.equal(complete(result, true), false);
  assert.equal(complete({status: 'paid'}, false), true);
  assert.equal(complete({status: 'paid', sandbox: true}, false), false);
  assert.equal(complete({status: 'paid', provider: 'north_sandbox'}, false), false);
});

test('sandbox SDK callback requires server verification and repeated callbacks share one check', async () => {
  let callback, mounted = 0, paid = 0, checked = 0;
  const verification = deferred();
  const h = harness(checkout, {session: {...session, resume_only: false, token: 'opaque-test-session'}, sandbox: true, confirm: async id => {assert.equal(id, session.id); checked++; return verification.promise;}, onPaid: () => paid++}, {sdk: {mount: async () => {mounted++;}, onPaymentComplete: fn => {callback = fn; return () => {};}}});
  await flush(); callback(); callback();
  assert.equal(mounted, 1); assert.equal(checked, 1); assert.equal(paid, 0);
  verification.resolve(simulated); await flush(); assert.equal(paid, 1);
  assert.match(words(h.render()), /Sandbox — no real payment/);
  assert.match(words(h.tree), /Do not enter a real card/);
  assert.ok(find(h.tree, node => node.type === 'a' && node.props.href === 'https://developer.north.com/products/online/embedded-checkout/form-integration-guide'));
});

test('closed or replaced checkout discards a delayed server confirmation', async () => {
  for (const replace of [false, true]) {
    const result = deferred(); let paid = 0;
    const props = {session, sandbox: true, confirm: () => result.promise, onPaid: () => paid++};
    const h = harness(checkout, props), waiting = button(h, 'Verify sandbox result').props.onClick();
    if (replace) h.setProps({...props, session: {...session, id: 'next-session'}}); else h.unmount();
    result.resolve(simulated); await waiting; assert.equal(paid, 0);
  }
});

test('North subscribes after mounting and does not subscribe to a closed checkout', async () => {
  for (const closed of [false, true]) {
    const mounting = deferred(), calls = [];
    const h = harness(checkout, {session: {...session, resume_only: false, token: 'opaque-test-session'}, sandbox: true}, {sdk: {
      mount: () => {calls.push('mount'); return mounting.promise;},
      onPaymentComplete: () => {calls.push('subscribe'); return () => calls.push('unsubscribe');},
    }});
    await flush(); assert.deepEqual(calls, ['mount']);
    if (closed) h.unmount();
    mounting.resolve(); await flush();
    assert.deepEqual(calls, closed ? ['mount'] : ['mount', 'subscribe']);
    if (!closed) {h.unmount(); assert.deepEqual(calls, ['mount', 'subscribe', 'unsubscribe']);}
  }
});

test('hosted checkout has a definite responsive height instead of a 150px iframe viewport', async () => {
  for (const sandbox of [false, true]) {
    let target;
    const h = harness(checkout, {session: {...session, sandbox, resume_only: false, token: 'opaque-test-session'}, sandbox}, {sdk: {
      mount: async (_token, id) => {target = id;}, onPaymentComplete: () => () => {},
    }});
    await flush();
    const host = find(h.tree, node => node.props.id === target);
    assert.ok(host, 'SDK must mount into the sized element');
    assert.equal(host.props.style.width, '100%', 'Form must fit the available mobile width');
    const dimensions = /^clamp\((\d+)px, (\d+)vh, (\d+)px\)$/.exec(host.props.style.height);
    assert.ok(dimensions, 'A definite height must resolve the SDK iframe height:100%');
    const [, minimum, percentage, maximum] = dimensions.map(Number);
    for (const viewport of [568, 844, 1080]) {
      const height = Math.max(minimum, Math.min(viewport * percentage / 100, maximum));
      assert.ok(height >= 620 && height <= 900, `Checkout must remain usable at viewport height ${viewport}`);
    }
    assert.ok(find(h.tree, node => node.props.className?.includes('max-h-[95vh]') && node.props.className.includes('overflow-auto')), 'The outer dialog must scroll when the form is taller than the mobile viewport');
    h.unmount();
  }
});

test('checkout initialization diagnostics distinguish phases without exposing provider text', async () => {
  const secret = 'sensitive-session-token';
  const h = harness(checkout, {session, sandbox: true});
  const classify = h.exports.northCheckoutLoadError;
  for (const phase of ['script', 'mount', 'listener']) {
    const message = classify({name: secret, message: 'https://provider.invalid/?token=' + secret}, phase);
    assert.doesNotMatch(message, /sensitive-session-token|provider\.invalid/);
    assert.match(message, phase === 'script' ? /NORTH_SCRIPT/ : phase === 'listener' ? /NORTH_LISTENER/ : /NORTH_MOUNT_Error/);
  }
  assert.match(classify(new Error('Invalid session token.'), 'mount'), /NORTH_SESSION_TOKEN/);
  assert.match(classify(new Error('Element with ID "' + secret + '" not found.'), 'mount'), /NORTH_CONTAINER/);
  assert.doesNotMatch(classify(new Error('Element with ID "' + secret + '" not found.'), 'mount'), /sensitive-session-token/);
  for (const [phase, sdk, code] of [
    ['mount', {mount: async () => {throw new SyntaxError(secret);}}, 'NORTH_MOUNT_SyntaxError'],
    ['listener', {mount: async () => {}, onPaymentComplete: () => {throw new Error(secret);}}, 'NORTH_LISTENER'],
  ]) {
    const failed = harness(checkout, {session: {...session, resume_only: false, token: 'opaque-test-session'}, sandbox: true}, {sdk});
    await flush(); failed.render(); assert.ok(words(failed.tree).includes(code), phase); assert.doesNotMatch(words(failed.tree), /sensitive-session-token/);
  }
});

test('mismatched checkout session cannot load the provider or check a result', async () => {
  let calls = 0;
  const h = harness(checkout, {session: {...session, sandbox: false}, sandbox: true, confirm: () => calls++}, {sdk: {mount: () => calls++, onPaymentComplete: () => calls++}});
  h.render(); assert.equal(button(h, 'Verify sandbox result').props.disabled, true);
  await button(h, 'Verify sandbox result').props.onClick(); assert.equal(calls, 0);
  assert.match(words(h.tree), /environment does not match/);
});

test('sandbox decline stays open and displays the recoverable no-payment message', async () => {
  let completed = 0;
  const h = harness(checkout, {session, sandbox: true, confirm: async () => ({...simulated, status: 'declined'}), onPaid: () => completed++});
  await button(h, 'Verify sandbox result').props.onClick(); h.render();
  assert.equal(completed, 0); assert.match(words(h.tree), /declined this sandbox test.*No real payment/);
  assert.equal(button(h, 'Verify sandbox result').props.disabled, false);
});

const created = () => ({success: true, sandbox: true, provider: 'north_sandbox', session_id: session.id, north_session: session});
const props = () => ({merchantId: 'demo-merchant', orderId: 'demo-order', onComplete: () => {}, onClose: () => {}});
test('demo checkout creates and verifies only the mounted merchant/order through sandbox APIs', async () => {
  const calls = []; let completed = 0;
  const h = harness(demo, {...props(), onComplete: () => completed++}, {exportName: 'NorthDemoCheckout', inner: true, invoke: async (name, body) => {
    calls.push({name, body});
    return {data: name === 'createNorthDemoCheckoutSession' ? created() : {...simulated, order_id: 'demo-order', session_id: session.id}};
  }});
  await flush(); h.render(); assert.equal(h.tree.props.sandbox, true);
  const result = await h.tree.props.confirm(session.id); h.tree.props.onPaid(result);
  assert.equal(completed, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {name: 'createNorthDemoCheckoutSession', body: {merchant_id: 'demo-merchant', order_id: 'demo-order'}},
    {name: 'confirmNorthDemoOrderPayment', body: {merchant_id: 'demo-merchant', order_id: 'demo-order', session_id: session.id}},
  ]);
});

test('sandbox wrapper rejects live or wrong-order results and never invokes completion for paid', async () => {
  let completed = 0;
  const h = harness(demo, {...props(), onComplete: () => completed++}, {exportName: 'NorthDemoCheckout', inner: true, invoke: async name => ({data: name === 'createNorthDemoCheckoutSession' ? created() : {...simulated, order_id: 'another-order', session_id: session.id}})});
  await flush(); h.render(); await assert.rejects(h.tree.props.confirm(session.id), /did not match/);
  h.tree.props.onPaid({status: 'paid'}); assert.equal(completed, 0);
});

test('sandbox wrapper discards stale session creation and rejects unverified session environments', async () => {
  const result = deferred();
  const h = harness(demo, props(), {exportName: 'NorthDemoCheckout', inner: true, invoke: () => result.promise});
  h.unmount(); result.resolve({data: created()}); await flush(); assert.equal(h.state[0], null);
  const invalid = harness(demo, props(), {exportName: 'NorthDemoCheckout', inner: true, invoke: async () => ({data: {...created(), sandbox: false}})});
  await flush(); invalid.render(); assert.match(words(invalid.tree), /did not return a verified sandbox session/);
  assert.ok(button(invalid, 'Retry sandbox checkout'));
});

test('checkout identity changes with merchant or order', () => {
  const h = harness(demo, props(), {exportName: 'NorthDemoCheckout'}), first = h.tree.props.key;
  h.setProps({...props(), orderId: 'other-order'}); assert.notEqual(h.tree.props.key, first);
  h.setProps({...props(), merchantId: 'other-merchant'}); assert.notEqual(h.tree.props.key, first);
});

test('demo option stays disabled unless server verifies sandbox eligibility and an order exists', async () => {
  for (const [data, orderId] of [[{success: true, sandbox: true, can_test: false}, 'order'], [{success: true, sandbox: false, can_test: true}, 'order'], [{success: true, sandbox: true, can_test: true}, null]]) {
    let selected = 0;
    const h = harness(demo, {merchantId: 'demo-merchant', orderId, onSelect: () => selected++}, {exportName: 'NorthDemoPaymentOption', invoke: async () => ({data})});
    await flush(); h.render(); const action = button(h, 'Open North sandbox');
    assert.equal(action.props.disabled, true); action.props.onClick(); assert.equal(selected, 0);
  }
});

test('late sandbox status from a previous merchant cannot enable the next merchant', async () => {
  const stale = deferred(); let calls = 0;
  const p = {merchantId: 'first', orderId: 'order', onSelect: () => {}};
  const h = harness(demo, p, {exportName: 'NorthDemoPaymentOption', invoke: () => ++calls === 1 ? stale.promise : Promise.resolve({data: {success: true, sandbox: true, can_test: false, reason: 'Unavailable'}})});
  h.setProps({...p, merchantId: 'second'}); await flush(); stale.resolve({data: {success: true, sandbox: true, can_test: true}}); await flush(); h.render();
  assert.equal(button(h, 'Open North sandbox').props.disabled, true); assert.match(words(h.tree), /Unavailable/);
});

test('customer display cannot mock-approve or open an existing online checkout', () => {
  const h = harness('components/customer-display/CardPaymentStatusScreen.jsx', {order: {is_demo: true, payment_details: {provider: 'north_sandbox'}}, onSimulatePayment: () => {}}, {mocks: {'framer-motion': {motion: {div: 'div'}}}});
  assert.equal(button(h, 'Approve demo card payment'), null); assert.match(words(h.tree), /No real payment.*online sandbox/);
  assert.doesNotMatch(words(h.tree), /finish.*POS|Follow the prompts on the payment terminal/);
  for (const payment_method of ['paypal', 'moonpay_commerce']) {
    h.setProps({order: {payment_method}, onSimulatePayment: () => {}});
    assert.equal(button(h, 'Approve demo card payment'), null);
    assert.match(words(h.tree), /existing online payment attempt/);
    assert.doesNotMatch(words(h.tree), /Follow the prompts on the payment terminal/);
  }
});

test('POS payment choices never expose hosted sandbox and retain simulated terminal payments', () => {
  const mocks = {
    '@/hooks/useMerchantPayments': {__esModule: true, default: () => ({cardsAvailable: false, ebtAvailable: false})},
    '@/lib/i18n/useLanguage': {useLanguage: () => ({t: value => value})},
  };
  for (const settings of [{merchant_id: 'live'}, {merchant_id: 'demo', demo_session: true}, {merchant_id: 'demo-merchant', demo_session: true}]) {
    const h = harness('components/pos/PaymentModal.jsx', {isOpen: true, totals: {cashTotal: '1.00', cardTotal: '1.00'}, settings, northDemoOrderId: 'order', onNorthDemoSelected: () => {}}, {mocks});
    const option = find(h.tree, node => node.type === 'NorthDemoPaymentOption');
    assert.equal(option, null);
    if (settings.demo_session) assert.match(words(h.tree), /Simulated in-person payment.*no card entry/);
  }
});

test('online sandbox setup never sends merchants to POS for hosted checkout', async () => {
  const h = harness(demo, {merchantId: 'demo-merchant'}, {exportName: 'NorthDemoSetup', invoke: async () => ({data: {success: true, sandbox: true, can_test: true}})});
  await flush(); h.render();
  assert.match(words(h.tree), /Embedded Checkout is for online orders, invoices and payment links/);
  assert.match(words(h.tree), /POS card payments require a supported, configured card terminal/);
  assert.equal(find(h.tree, node => node.type === 'a' && node.props.href === '/POS'), null);
  assert.doesNotMatch(words(h.tree), /Open demo POS|Choose Credit \/ Debit Card, then Open North sandbox/);
});

test('desktop POS and customer display do not import or render hosted card checkouts', () => {
  for (const path of ['pages/POS.jsx', 'pages/CustomerDisplay.jsx']) {
    const source = fs.readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /import\s+.*(?:NorthCheckout|NorthDemoCheckout|PayPalCheckout|MoonPayCommerceCheckout)/);
    assert.doesNotMatch(source, /<(?:NorthCheckout|NorthDemoCheckout|PayPalCheckout|MoonPayCommerceCheckout)\b/);
    assert.doesNotMatch(source, /create(?:PayPal|MoonPayCommerce)POSOrder/);
  }
  const pos = fs.readFileSync(new URL('../../src/pages/POS.jsx', import.meta.url), 'utf8');
  assert.match(pos, /invoke\('startNorthTerminalPayment'/);
  assert.match(pos, /invoke\('createSolanaPOSOrder'/);
});

test('desktop card action only dispatches a ready physical terminal and completes verified approvals', async () => {
  const source = fs.readFileSync(new URL('../../src/pages/POS.jsx', import.meta.url), 'utf8');
  const start = source.indexOf('  const handleCardPayment='), end = source.indexOf('\n  useEffect(()=>{', start);
  assert.ok(start >= 0 && end > start);
  for (const scenario of ['paid', 'declined', 'pending', 'unavailable', 'demo']) {
    const requests = [], alerts = [], completed = [], dialogs = [];
    const context = vm.createContext({
      cardsAvailable: scenario !== 'unavailable', isDemoSession: scenario === 'demo',
      cardProvider: 'north',
      hasPendingPayment: () => false, stripePending:false, storedPaymentPending:()=>false, setStripeOrderScope(){},
      requireStaff: () => true, terminalBusy: {current: false}, currentOrderId: 'order-1', isDemo: false,
      settings: {merchant_id: 'merchant-1'}, order: {status: 'ready_for_payment'},
      openTILL: {functions: {invoke: async (name, body) => {requests.push({name, body}); return {data: {status: scenario}};}}, entities: {Order: {update: () => assert.fail('Already-ready order should not be rewritten')}}},
      alert: message => alerts.push(message),
      setLastReceipt: id => completed.push(id), setShowPayment: value => dialogs.push(value),
      setShowPaymentChoice() {}, setWaitingForCustomer() {}, setCurrentOrderId() {}, setOrder() {},
      setCart() {}, setDiscountPercent() {}, setSelectedCustomer() {}, setTableNumber() {},
    });
    vm.runInContext(source.slice(start, end) + '\nglobalThis.action=handleCardPayment;', context);
    await context.action(false);
    if (['demo', 'unavailable'].includes(scenario)) {
      assert.equal(requests.length, 0); assert.equal(completed.length, 0);
      if (scenario === 'demo') assert.deepEqual(dialogs, [true]);
      else assert.equal(alerts.length, 1);
    } else {
      assert.deepEqual(JSON.parse(JSON.stringify(requests)), [{name: 'startNorthTerminalPayment', body: {merchant_id: 'merchant-1', order_id: 'order-1', from_display: false}}]);
      assert.deepEqual(completed, scenario === 'paid' ? ['order-1'] : []);
      assert.equal(alerts.length, scenario === 'paid' ? 0 : 1);
    }
    assert.equal(context.terminalBusy.current, false);
  }
});

test('desktop Stripe card action requires current cashier authorization and only opens the physical-reader workflow', async () => {
  const source = fs.readFileSync(new URL('../../src/pages/POS.jsx', import.meta.url), 'utf8');
  const start = source.indexOf('  const handleCardPayment='), end = source.indexOf('\n  useEffect(()=>{', start);
  assert.ok(start >= 0 && end > start);
  for (const scenario of ['ready', 'resume', 'no-proof', 'no-station', 'no-cart', 'staff-denied', 'gateway-disabled', 'demo']) {
    const opened = [], drafts = [], alerts = []; let locks = 0;
    const currentDraft = scenario === 'resume' ? {items: [{product_id: 'existing'}]} : null;
    const context = vm.createContext({
      cardsAvailable: scenario !== 'gateway-disabled', isDemoSession: scenario === 'demo', cardProvider: 'stripe',
      hasPendingPayment: () => false, stripePending:false, storedPaymentPending:()=>false, setStripeOrderScope(){},
      requireStaff: () => scenario !== 'staff-denied', terminalBusy: {current: false}, isDemo: false,
      staffProof: scenario === 'no-proof' ? null : 'fixture-authorization', lock: () => locks++,
      stationId: scenario === 'no-station' ? null : 'station-1',
      cart: scenario === 'no-cart' ? [] : [{id: 'product-1', quantity: 2, price: 4}],
      settings:{merchant_id:'merchant-1'},stripeOrderData: currentDraft, posCheckoutQuantity,
      calculateTotals: () => ({discountAmount: '0.00', cashTotal: '8.00'}), order: null,
      selectedCustomer: null, tableNumber: '', ageVerificationData: null,
      setStripeOrderData: value => drafts.push(value), setStripePaymentOpen: value => opened.push(value),
      setShowPaymentChoice() {}, setShowPayment() {}, alert: value => alerts.push(value),
      openTILL: {functions: {invoke: () => assert.fail('Stripe must not invoke a North or hosted payment route')}, entities: {Order: {update: () => assert.fail('Stripe preparation must happen through its server-priced workflow')}}},
    });
    vm.runInContext(source.slice(start, end) + '\nglobalThis.action=handleCardPayment;', context);
    await context.action(false);
    assert.deepEqual(opened, ['ready', 'resume'].includes(scenario) ? [true] : []);
    assert.equal(locks, scenario === 'no-proof' ? 1 : 0);
    assert.equal(drafts.length, scenario === 'ready' ? 1 : 0);
    if (drafts.length) {
      assert.equal(drafts[0].items[0].quantity, 2);
      assert.equal(drafts[0].total, 8);
      assert.equal(drafts[0].surcharge_amount, 0);
    }
    assert.equal(alerts.length, ['no-station', 'no-cart', 'gateway-disabled'].includes(scenario) ? 1 : 0);
    assert.equal(context.terminalBusy.current, false);
  }
});

test('demo success screens say simulated and keep live receipt wording unchanged', () => {
  const name = 'components/customer-display/TransactionStatusScreen.jsx', mocks = {'framer-motion': {motion: {div: 'div'}}};
  const h = harness(name, {success: true, settings: {}, order: {is_demo: true, total: 1, payment_details: {provider: 'north_sandbox'}}}, {mocks});
  assert.match(words(h.tree), /North sandbox verified — no real payment was made/);
  h.setProps({success: true, settings: {}, order: {total: 1}}); assert.match(words(h.tree), /Payment Successful!/); assert.doesNotMatch(words(h.tree), /sandbox/);
});
