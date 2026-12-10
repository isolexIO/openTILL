import test from 'node:test';
import assert from 'node:assert/strict';
import {initialDemoState, demoReducer, demoTotals, parseDemoCash, demoReceiptMarkup, MAX_QUANTITY} from './posDemoModel.mjs';

const add = (state, id) => demoReducer(state, {type:'add', id});

test('sample totals use catalog prices and integer cents with discount before tax', () => {
  const result = demoTotals([{id:'cappuccino', quantity:2}, {id:'croissant', quantity:1}], 10);
  assert.equal(result.subtotalCents, 1275);
  assert.equal(result.discountCents, 128);
  assert.equal(result.taxCents, 86);
  assert.equal(result.totalCents, 1233);
  assert.equal(result.itemCount, 3);
  assert.equal(demoTotals([{id:'cookie', quantity:1, priceCents:1}], 0).subtotalCents, 300);
});

test('cart rejects foreign products, duplicate lines and unsafe quantities', () => {
  for (const cart of [[{id:'merchant-real-product', quantity:1}], [{id:'cookie', quantity:-1}], [{id:'cookie', quantity:0.5}], [{id:'cookie', quantity:MAX_QUANTITY + 1}], [{id:'cookie', quantity:1}, {id:'cookie', quantity:1}]]) assert.throws(() => demoTotals(cart));
  assert.throws(() => demoTotals([], 101));
  const empty = initialDemoState();
  assert.equal(add(empty, 'foreign-product'), empty);
});

test('cart changes are immutable, bounded, and quantity zero removes the item', () => {
  const empty = initialDemoState(), one = add(empty, 'cookie');
  assert.deepEqual(empty.cart, []);
  assert.equal(one.cart[0].quantity, 1);
  const max = demoReducer(one, {type:'quantity', id:'cookie', value:MAX_QUANTITY});
  assert.equal(add(max, 'cookie'), max);
  assert.equal(demoReducer(max, {type:'quantity', id:'cookie', value:Infinity}), max);
  assert.deepEqual(demoReducer(max, {type:'quantity', id:'cookie', value:0}).cart, []);
});

test('cash input rejects incomplete, exponential, negative and fractional-cent amounts', () => {
  for (const value of ['', '1.', '-1', '1.001', '1e3', '$20', 'NaN', null]) assert.equal(parseDemoCash(value), null);
  assert.equal(parseDemoCash('20'), 2000);
  assert.equal(parseDemoCash(' 20.5 '), 2050);
  assert.equal(parseDemoCash('0.01'), 1);
});

test('simulated checkout requires an order, known method and sufficient cash', () => {
  const empty = initialDemoState();
  assert.equal(demoReducer(empty, {type:'complete', method:'card'}), empty);
  const order = add(empty, 'cookie');
  for (const action of [{type:'complete', method:'live'}, {type:'complete', method:'cash', cashReceived:'3.00'}, {type:'complete', method:'cash', cashReceived:'bad'}]) assert.equal(demoReducer(order, action), order);
  const paid = demoReducer(order, {type:'complete', method:'cash', cashReceived:'5.00'});
  assert.equal(paid.receipt.totalCents, 323);
  assert.equal(paid.receipt.changeCents, 177);
  assert.deepEqual(paid.cart, []);
  assert.equal(paid.completedSales, 1);
  assert.equal(paid.receipt.number, 'DEMO-0001');
});

test('card and Solana simulations only create local receipt state; reset restores a fresh session', () => {
  for (const method of ['card', 'solana']) {
    const order = add(initialDemoState(), 'cheese-pizza');
    const paid = demoReducer(order, {type:'complete', method});
    assert.equal(paid.receipt.method, method);
    assert.equal(paid.receipt.cashCents, null);
    assert.equal(paid.receipt.changeCents, 0);
    assert.deepEqual(demoReducer(paid, {type:'reset'}), initialDemoState());
    const second = demoReducer(add(paid, 'cookie'), {type:'complete', method});
    assert.equal(second.receipt.number, 'DEMO-0002');
    assert.equal(paid.receipt.items[0].id, 'cheese-pizza');
  }
});

test('receipt is clearly simulated and cannot embed uncontrolled HTML', () => {
  const receipt = demoReducer(add(initialDemoState(), 'cookie'), {type:'complete', method:'card'}).receipt;
  const html = demoReceiptMarkup({...receipt, number:'<script>bad</script>', method:'<script>bad</script>', items:[{...receipt.items[0], name:'<img src=x onerror=bad()>'}]});
  assert.match(html, /DEMO RECEIPT/);
  assert.match(html, /NO REAL PAYMENT/);
  assert.match(html, /Sample tax \(7.5%\)/);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img src=x'), false);
  assert.equal(html.includes('https://'), false);
  assert.equal(html.includes('<form'), false);
});
