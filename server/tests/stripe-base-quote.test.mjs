import test from 'node:test';
import assert from 'node:assert/strict';
import {assertNoClientSurcharge, assertReaderIntent, assertStripeBase} from '../stripe-base-quote.js';
import {pricePayPalOnline, pricePayPalPOS} from '../paypal-pricing.js';

const product = {id:'p1', merchant_id:'m1', name:'Bulk', price:10, pricing_type:'weight', tax_rate:0.1,
  modifiers:[{id:'remove', name:'No packaging', price_adjustment:-0.50}]};
const lines = [{product_id:'p1', quantity:2, modifiers:[{id:'remove'}]}];
const settings = {merchant_id:'m1', online_ordering:{delivery_fee:2.50}};
const pos = {...pricePayPalPOS({merchant_id:'m1', items:lines, discount_amount:1, tip_amount:3, total:22.80},
  [product], settings, true), stripe_pricing_verified:true};
const web = {...pricePayPalOnline(lines, [product], settings, 'delivery'), fulfillment_type:'delivery', stripe_pricing_verified:true};
const blocked = fn => assert.throws(fn, {status:409});

test('raw POS and web requests accept omitted adjustments or explicit zero without a label', () => {
  for (const amount of [0, '0', '0.0', '0.00']) {
    assertNoClientSurcharge({order_data:{items:lines, surcharge_amount:amount, surcharge_label:''}});
  }
  assertNoClientSurcharge({invoice_id:'inv', token:'opaque'});
  assertNoClientSurcharge({payment_details:{}, delivery_fee:2.50});
});

test('invalid or forged fees and labels cannot hide in nested fields, modifiers or alternate spellings', () => {
  for (const amount of [null, false, [], {}, -1, 0.001, 1, '0.0001', ' 0', '', '0e1', NaN, Infinity]) {
    blocked(() => assertNoClientSurcharge({order_data:{surcharge_amount:amount}}));
  }
  for (const extra of [{surcharge_label:'Credit surcharge'}, {surchargeAmount:1}, {card_fee:2},
    {payment_details:{processingFeeCents:10}}, {items:[{modifiers:[{surcharge:0.05}]}]},
    {stripe_surcharge:{verified:true}}, {surcharge_rate:0.03}]) blocked(() => assertNoClientSurcharge(extra));
});

test('base POS cents reflect a server-priced discount, signed modifier, tax, tip and weighted lines', () => {
  assert.equal(assertStripeBase('order', pos), 2280);
  const weighed = pricePayPalPOS({merchant_id:'m1', items:[{product_id:'p1', quantity:0.5}], total:5.50}, [product], settings);
  assert.equal(assertStripeBase('order', {...weighed, stripe_pricing_verified:true}), 550);
});

test('stored POS changes cannot turn a verified base sale into a larger reader charge', () => {
  for (const patch of [{stripe_pricing_verified:false}, {subtotal:20, total:23.80}, {tax_amount:1.81, total:22.81},
    {total:22.81}, {total:22.801}, {surcharge_amount:0.01}, {surcharge_label:'Processing fee'}, {discount_amount:20},
    {discount_amount:0}, {tip_amount:4}, {delivery_fee:1, total:23.8}, {items:[]},
    {items:[{...pos.items[0], unit_price:11}]}, {items:[{...pos.items[0], tax_rate:-0.1}]}]) {
    blocked(() => assertStripeBase('order', {...pos, ...patch}));
  }
});

test('online orders allow delivery, exclude POS adjustments and require the server quote', () => {
  assert.equal(assertStripeBase('online_order', web), 2340);
  for (const patch of [{stripe_pricing_verified:undefined}, {fulfillment_type:'pickup'}, {delivery_fee:3},
    {tax_amount:2, total:23.5}, {surcharge_amount:0.01}, {tip_amount:5, total:28.4},
    {discount_amount:1, total:22.4}]) blocked(() => assertStripeBase('online_order', {...web, ...patch}));
});

test('hosted invoice checkout keeps the exact invoice amount and rejects stale or ambiguous totals', () => {
  assert.equal(assertStripeBase('invoice', {amount:'20.01', currency:'GBP'}), 2001);
  for (const amount of [0, -1, 0.001, 1000000, '1e3', '1.0 ', true, null, [5]]) blocked(() => assertStripeBase('invoice', {amount}));
  blocked(() => assertStripeBase('invoice', {amount:10, total:10.30}));
  blocked(() => assertStripeBase('invoice', {amount:10, surcharge_amount:0.30}));
  blocked(() => assertStripeBase('unknown', pos));
});

const attempt = {id:'a'.repeat(64), merchant_id:'m1', account_id:'acct_One', target_type:'order', target_id:'o1',
  environment:'live', amount_cents:'2280', currency:'gbp', payment_intent_id:'pi_Payment'};
const intent = {id:'pi_Payment', amount:2280, currency:'gbp', livemode:true, payment_method_types:['card_present'],
  metadata:{opentill_payment_id:attempt.id, merchant_id:'m1', target_id:'o1'}};

test('reader accepts both the first Stripe create response and a matching retry', () => {
  assertReaderIntent(intent, {...attempt, amount_cents:2280, payment_intent_id:null});
  assertReaderIntent(intent, attempt);
  assertReaderIntent({...intent, livemode:false}, {...attempt, environment:'test'});
});

test('reader rejects amount, account, mode, currency, tender and reference changes before dispatch', () => {
  for (const patch of [{id:'pi_Other'}, {amount:2281}, {amount:'2280'}, {currency:'usd'}, {livemode:false},
    {account:'acct_Other'}, {payment_method_types:['card']}, {metadata:null}]) blocked(() => assertReaderIntent({...intent, ...patch}, attempt));
  for (const key of Object.keys(intent.metadata)) {
    blocked(() => assertReaderIntent({...intent, metadata:{...intent.metadata, [key]:'other'}}, attempt));
  }
  blocked(() => assertReaderIntent({...intent, id:'invalid'}, {...attempt, payment_intent_id:null}));
  blocked(() => assertReaderIntent({...intent, livemode:false}, {...attempt, environment:'unknown'}));
  blocked(() => assertReaderIntent(intent, {...attempt, target_type:'invoice'}));
});
