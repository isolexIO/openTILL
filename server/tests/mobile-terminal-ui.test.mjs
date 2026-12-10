import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

const flush = () => new Promise(resolve => setImmediate(resolve));
const words = node => Array.isArray(node) ? node.map(words).join(' ') : node && typeof node === 'object' ? words(node.props?.children) : String(node ?? '');
function find(node, match) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {for (const child of node) {const found = find(child, match); if (found) return found;} return null;}
  return match(node) ? node : find(node.props?.children, match);
}
function harness({demo = false, ready = true, outcome = 'paid', storage = new Map(), request, checkedStatus = 'pending', statusRequest} = {}) {
  let cursor = 0, initial = true, tree, changed = false;
  const state = [], effects = [], pending = [], calls = [], alerts = [], routing = [], module = {exports:{}};
  const order = {id:'mobile-order', order_number:'MOBILE-TEST', total:10.8, payment_method:'card', is_demo:demo};
  const invoke = async (name, body) => {
    calls.push({name, body});
    if (name === 'createMobileOrder') return {data:{success:true, order}};
    if (name === 'completeMobileOrder' && demo) return {data:{success:true, order:{...order, payment_status:'demo'}}};
    if (name === 'startMobileNorthTerminalPayment') {
      if (request) return request();
      if (outcome === 'error') throw Error('Connection interrupted');
      return {data:{success:true, status:outcome, order:outcome === 'paid' ? order : undefined}};
    }
    if (name === 'getMobileTerminalPaymentStatus') {
      if (statusRequest) return statusRequest();
      return {data:{success:true, status:checkedStatus, order:checkedStatus === 'paid' ? order : undefined}};
    }
    throw Error('Unexpected API call: ' + name);
  };
  const react = {
    useState(value) {const i = cursor++; if (initial) state[i] = typeof value === 'function' ? value() : value; return [state[i], next => {const value = typeof next === 'function' ? next(state[i]) : next; if (value !== state[i]) changed = true; state[i] = value;}];},
    useRef(value) {const i = cursor++; if (initial) state[i] = {current:value}; return state[i];},
    useMemo(fn) {return fn();},
    useEffect(effect, deps) {const i = cursor++, old = effects[i]; if (!old || deps.some((value, index) => value !== old.deps[index])) {old?.cleanup?.(); effects[i] = {deps}; pending.push(() => {effects[i].cleanup = effect();});}},
  };
  const createElement = (type, props, ...children) => ({type, props:{...props, children}});
  const context = vm.createContext({module, exports:module.exports, createElement, Fragment:'Fragment', console:{error(){}},
    setTimeout: fn => {fn();}, clearInterval(){}, navigator:{}, alert:value => alerts.push(value),
    sessionStorage:{getItem:key => storage.get(key) || null, setItem:(key,value) => storage.set(key,value), removeItem:key => storage.delete(key)},
    document:{createElement:() => ({remove(){}}), head:{appendChild(){}}, querySelector:() => null, addEventListener(){}, removeEventListener(){}},
    require:id => {
      if (id === 'react') return react;
      if (id === 'react-router-dom') return {useParams:() => ({token:'station-link'})};
      if (id === '@/api/openTILLClient') return {openTILL:{functions:{invoke}}};
      if (id === '@/hooks/useMerchantPayments') return {__esModule:true, default:(...args) => {routing.push(args); return {cardsAvailable:ready, ebtAvailable:false};}};
      return new Proxy({}, {get:(_, key) => key === '__esModule' ? true : String(key)});
    },
  });
  vm.runInContext(transformSync(fs.readFileSync(new URL('../../src/components/mobile/MobilePOS.jsx', import.meta.url),'utf8'), {loader:'jsx',format:'cjs',jsxFactory:'createElement',jsxFragment:'Fragment'}).code, context);
  const props = {merchant:{id:'merchant-1', is_demo:demo, settings:{solana_pay:{enabled:true,wallet_address:'public-test-wallet'}}}, station:{name:'Test station'}, initialProducts:[{id:'product-1',name:'Test item',price:10}], initialDepartments:[], initialCustomers:[]};
  const render = () => {for (let i = 0; i < 10; i++) {changed = false; cursor = 0; tree = module.exports.default(props); initial = false; while (pending.length) pending.shift()(); if (!changed) return tree;} throw Error('Render did not settle');};
  render();
  const button = text => find(tree, node => ['button','Button'].includes(node.type) && words(node).includes(text));
  const checkout = () => {
    find(tree, node => node.type === 'Card' && words(node).includes('Test item')).props.onClick(); render();
    button('View Cart').props.onClick(); render(); button('Checkout').props.onClick(); render();
  };
  return {render, checkout, button, calls, alerts, routing, storage, get tree(){return tree;}};
}

test('mobile POS requires an in-person card route and offers no hosted checkout fallback', () => {
  const h = harness({ready:false}); h.checkout();
  assert.equal(h.routing.at(-1)[1].inPerson, true);
  assert.equal(h.button('Credit / Debit Card').props.disabled, true);
  assert.match(words(h.tree), /compatible payment terminal must be configured/);
  assert.equal(h.calls.length, 0);
});

test('mobile card sale dispatches once and only a verified terminal approval completes it', async () => {
  let finish; const waiting = new Promise(resolve => {finish = resolve;});
  const h = harness({request:() => waiting}); h.checkout();
  const pay = h.button('Credit / Debit Card').props.onClick;
  const first = pay(); pay(); await flush(); h.render();
  assert.equal(h.calls.filter(c => c.name === 'startMobileNorthTerminalPayment').length, 1);
  assert.equal(h.calls.find(c => c.name === 'startMobileNorthTerminalPayment').body.order_id, 'mobile-order');
  assert.match(words(h.tree), /Complete payment on the card reader/);
  assert.doesNotMatch(words(h.tree), /Order Complete/);
  finish({data:{success:true,status:'paid',order:{id:'mobile-order',order_number:'MOBILE-TEST',total:10.8}}}); await first; h.render();
  assert.match(words(h.tree), /Order Complete/);
  assert.deepEqual(h.calls.map(c => c.name), ['createMobileOrder','startMobileNorthTerminalPayment']);
});

test('pending or interrupted terminal payments block duplicate and alternate collection, including refresh', async () => {
  for (const outcome of ['pending','error']) {
    const h = harness({outcome}); h.checkout(); await h.button('Credit / Debit Card').props.onClick(); h.render();
    assert.doesNotMatch(words(h.tree), /Order Complete/);
    assert.match(words(h.tree), /Check this order in North/);
    for (const label of ['Credit / Debit Card','Cash','Crypto (Solana Pay)']) assert.equal(h.button(label).props.disabled, true);
    await h.button('Credit / Debit Card').props.onClick(); assert.equal(h.calls.filter(c => c.name === 'startMobileNorthTerminalPayment').length, 1);
    const refreshed = harness({storage:h.storage});
    assert.match(words(refreshed.tree), /Terminal payment needs verification/);
    assert.equal(refreshed.button('Credit / Debit Card').props.disabled, true);
    assert.equal(refreshed.calls.length, 0);
  }
});

test('a declined mobile terminal payment never completes the order', async () => {
  const h = harness({outcome:'declined'}); h.checkout(); await h.button('Credit / Debit Card').props.onClick(); h.render();
  assert.doesNotMatch(words(h.tree), /Order Complete/);
  assert.match(h.alerts.join(' '), /terminal declined/);
  assert.equal(h.button('Cash').props.disabled, false);
});

test('demo mobile card payments simulate a terminal without calling a card provider', async () => {
  const h = harness({demo:true,ready:false}); h.checkout(); await h.button('Simulate terminal payment').props.onClick(); h.render();
  assert.deepEqual(h.calls.map(c => c.name), ['createMobileOrder','completeMobileOrder']);
  assert.equal(h.calls[1].body.payment_details.demo, true);
  assert.match(words(h.tree), /Demo payment · no real charge/);
});

test('terminal status recovery only completes verified payment and never dispatches another charge', async () => {
  for (const checkedStatus of ['paid','declined','not_started','pending']) {
    const h = harness({outcome:'error', checkedStatus}); h.checkout();
    await h.button('Credit / Debit Card').props.onClick(); h.render();
    await h.button('Check terminal status').props.onClick(); h.render();
    assert.deepEqual(h.calls.map(c => c.name), ['createMobileOrder','startMobileNorthTerminalPayment','getMobileTerminalPaymentStatus']);
    assert.equal(h.calls.at(-1).body.order_id, 'mobile-order');
    if (checkedStatus === 'paid') assert.match(words(h.tree), /Order Complete/);
    else {
      assert.doesNotMatch(words(h.tree), /Order Complete/);
      assert.equal(h.button('Cash').props.disabled, checkedStatus === 'pending');
      assert.equal(h.button('Credit / Debit Card').props.disabled, checkedStatus === 'pending');
    }
  }
});

test('status lookup failures preserve the uncertain-payment lock and concurrent checks share one request', async () => {
  let fail; const waiting = new Promise((_resolve, reject) => {fail = reject;});
  const h = harness({outcome:'pending', statusRequest:() => waiting}); h.checkout();
  await h.button('Credit / Debit Card').props.onClick(); h.render();
  const check = h.button('Check terminal status').props.onClick;
  const first = check(); check(); h.render();
  assert.equal(h.button('Checking terminal status').props.disabled, true);
  assert.equal(h.calls.filter(c => c.name === 'getMobileTerminalPaymentStatus').length, 1);
  fail(Error('Unlock this station again')); await first; h.render();
  assert.equal(h.button('Cash').props.disabled, true);
  assert.equal(h.button('Credit / Debit Card').props.disabled, true);
  assert.doesNotMatch(words(h.tree), /Order Complete/);
});
