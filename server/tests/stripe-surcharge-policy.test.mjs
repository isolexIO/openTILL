import test from 'node:test';
import assert from 'node:assert/strict';
import {
  payReview, surchargePreference, saveSurchargePreference, surchargeCents,
  readerQuote, assertConfirmedSurcharge, cardFingerprint,
} from '../stripe-surcharge.js';

const now = Date.parse('2026-12-14T12:00:00Z');
const date = offset => new Date(now + offset).toISOString();
const merchant = {id:'m1', country:'US', currency:'USD', status:'active'};
const account = {id:'acct_Merchant', type:'express', country:'US', default_currency:'usd',
  payouts_enabled:true, charges_enabled:true, details_submitted:true, capabilities:{card_payments:'active'}};
const policy = {
  review_id:'review-1', merchant_id:merchant.id, account_id:account.id, mode:'live',
  country:'US', currency:'usd', location_id:'tml_Location', reader_ids:['tmr_Reader'], brands:['visa'],
  approved:true, terminal_preview_verified:true, disclosures_verified:true, refund_process_verified:true,
  guaranteed_minimum:true, minimum_cost_bps:200, minimum_flat_cents:0,
  legal_bps:300, acquirer_bps:300, network_bps:300, effective_at:date(-60000), expires_at:date(60000),
};
const source = JSON.stringify([policy]);
const reviewed = (patch = {}) => payReview(merchant, account, policy.location_id, 'live',
  JSON.stringify([{...policy, ...patch}]), now);
const pref = {enabled:true, cap_bps:300, version:1};
const reader = {id:'tmr_Reader', location:'tml_Location', status:'online', device_type:'stripe_s700'};
const method = {id:'pm_Credit', created:now/1000, type:'card_present',
  card_present:{funding:'credit', country:'US', brand:'visa'}};
const details = {status:'available', enforce_validation:'enabled', maximum_amount:10000};
const fee = (patch = {}) => surchargeCents({basis:10000, review:reviewed(), pref, reader, method, details, ...patch});

test('review evidence must be unique, current and specific to the live US Express merchant and location', () => {
  const validate = (data, m=merchant, a=account, location=reader.location, mode='live') =>
    payReview(m, a, location, mode, data, now);
  assert.match(validate(source).fingerprint, /^[a-f0-9]{64}$/);
  for (const bad of ['', 'false', '{}', 'malformed', '[]', JSON.stringify([policy, policy])]) assert.equal(validate(bad), null);
  assert.equal(validate(source, {...merchant, id:'another'}), null);
  assert.equal(validate(source, {...merchant, currency:'CAD'}), null);
  assert.equal(validate(source, {...merchant, country:'CA'}), null);
  for (const patch of [{id:'acct_Other'}, {country:'CA'}, {type:'standard'}, {default_currency:'eur'}, {payouts_enabled:false}]) {
    assert.equal(validate(source, merchant, {...account, ...patch}), null);
  }
  assert.equal(validate(source, merchant, account, 'tml_Another'), null);
  assert.equal(validate(source, merchant, account, reader.location, 'test'), null);
  for (const patch of [{review_id:'   '}, {mode:'test'}, {currency:'cad'}, {country:'CA'}, {reader_ids:[]}, {brands:[]},
    {reader_ids:['tmr_Reader','wrong']}, {brands:['visa',null]}, {brands:['unknown']},
    {effective_at:date(1)}, {expires_at:date(-1)}, {expires_at:date(30000)}, {effective_at:'invalid'}, {expires_at:'invalid'}]) {
    assert.equal(reviewed(patch), null);
  }
  assert.ok(reviewed({effective_at:date(0), expires_at:date(30001)}));
});

test('no missing sign-off, invalid cap, historical estimate or unverified merchant cost can enable a fee', () => {
  for (const key of ['approved', 'terminal_preview_verified', 'disclosures_verified', 'refund_process_verified', 'guaranteed_minimum']) {
    for (const value of [undefined, false, 'true']) assert.equal(reviewed({[key]:value}), null);
  }
  for (const key of ['legal_bps', 'acquirer_bps', 'network_bps']) {
    for (const value of [0, -1, undefined, 301, 100.5, '200']) assert.equal(reviewed({[key]:value}), null);
  }
  for (const value of [undefined, null, '100', 0.5, -1, 10001]) assert.equal(reviewed({minimum_cost_bps:value}), null);
  for (const value of [undefined, null, '30', 0.5, -1, 100000000]) assert.equal(reviewed({minimum_flat_cents:value}), null);
  assert.equal(reviewed({minimum_cost_bps:0, minimum_flat_cents:0, platform_fee_percent:0.8}), null);
  assert.ok(reviewed({minimum_cost_bps:0, minimum_flat_cents:1}));
  assert.ok(reviewed({minimum_cost_bps:10000}));
});

test('only an approved US credit card at a named reader can yield a positive surcharge', () => {
  assert.equal(fee(), 200);
  for (const funding of [undefined, 'unknown', 'debit', 'prepaid', 'regulated_debit', 'gift', 'ebt', 'CREDIT']) {
    assert.equal(fee({method:{...method, card_present:{...method.card_present, funding}}}), 0);
  }
  for (const card of [{country:'CA'}, {brand:'amex'}, {brand:null}, {country:null}]) {
    assert.equal(fee({method:{...method, card_present:{...method.card_present, ...card}}}), 0);
  }
  for (const patch of [{review:null}, {pref:null}, {pref:{...pref, enabled:false}}, {pref:{...pref, enabled:'true'}},
    {method:null}, {reader:null},
    {method:{...method, type:'card'}}, {reader:{...reader, id:'tmr_Other'}}, {reader:{...reader, location:'tml_Other'}}]) {
    assert.equal(fee(patch), 0);
  }
  for (const cap_bps of [0, 301, '100', 3.5, undefined]) assert.equal(fee({pref:{...pref, cap_bps}}), 0);
});

test('each limit independently reduces the fee, rounding down with no gross-up', () => {
  const basis = 1099;
  assert.equal(fee({basis}), 21);
  assert.equal(fee({basis, review:reviewed({minimum_cost_bps:0, minimum_flat_cents:15})}), 15);
  assert.equal(fee({basis, review:reviewed({minimum_cost_bps:100, minimum_flat_cents:8})}), 18);
  assert.equal(fee({basis, review:reviewed({minimum_cost_bps:10000})}), 32);
  for (const key of ['network_bps', 'legal_bps', 'acquirer_bps']) {
    assert.equal(fee({basis, review:reviewed({[key]:125})}), 13);
  }
  assert.equal(fee({basis, pref:{...pref, cap_bps:125}}), 13);
  assert.equal(fee({basis, details:{...details, maximum_amount:12}}), 12);
  assert.equal(fee({basis:33, review:reviewed({minimum_flat_cents:80})}), 0);
  assert.equal(fee({basis:34, review:reviewed({minimum_flat_cents:80})}), 1);
  for (const amount of [0, -1, 1.5, '500', NaN, Infinity, 100000000]) assert.equal(fee({basis:amount}), 0);
});

test('all transaction sizes stay within the certified cost, merchant, Stripe and network limits', () => {
  const review = reviewed({minimum_cost_bps:117, minimum_flat_cents:3, legal_bps:250, acquirer_bps:195, network_bps:218});
  for (const basis of [1, 17, 55, 99, 101, 203, 354, 1234, 10999, 785002, 99999999]) {
    const result = fee({basis, review, pref:{...pref, cap_bps:189}, details:{...details, maximum_amount:500}});
    assert.equal(result, Math.min(Number(BigInt(basis)*117n/10000n)+3, Number(BigInt(basis)*189n/10000n), 500));
  }
});

test('malformed Stripe eligibility responses never authorize a fee', () => {
  assert.equal(fee({details:null}), 0);
  assert.equal(fee({details:{}}), 0);
  for (const data of [{status:'unavailable'}, {status:'unknown'}, {enforce_validation:'disabled'},
    {amount:1}, {amount:-1}, {amount:'0'}, {amount:false},
    {enforce_validation:true}, {maximum_amount:0}, {maximum_amount:null}, {maximum_amount:undefined},
    {maximum_amount:'35'}, {maximum_amount:-1}, {maximum_amount:1.5}, {maximum_amount:100000000}]) {
    assert.equal(fee({details:{...details, ...data}}), 0);
  }
});

function quoteInput() {
  const review = reviewed();
  const attempt = {id:'a'.repeat(64), target_id:'order1', target_type:'order', merchant_id:merchant.id,
    account_id:account.id, environment:'live', reader_id:reader.id, currency:'usd', amount_cents:10900, payment_intent_id:'pi_Sale'};
  const order = {id:attempt.target_id, merchant_id:merchant.id, stripe_merchant_payment_id:attempt.id, currency:'USD',
    status:'ready_for_payment', payment_status:'unpaid', stripe_pricing_verified:true,
    items:[{product_id:'p1', quantity:1, unit_price:100, item_total:100, tax_rate:0.1, modifiers:[]}],
    subtotal:100, tax_amount:9, discount_amount:10, tip_amount:10, surcharge_amount:0, total:109};
  const payment = {id:attempt.payment_intent_id, status:'requires_confirmation', amount:10900, currency:'usd', livemode:true,
    payment_method_types:['card_present'], payment_method:method, amount_details:{surcharge:details},
    metadata:{opentill_payment_id:attempt.id, merchant_id:merchant.id, target_id:order.id}};
  const action = {type:'collect_payment_method', status:'succeeded',
    collect_payment_method:{payment_intent:payment.id, payment_method:method.id}};
  const plan = {id:attempt.id, merchant_id:merchant.id, account_id:account.id, reader_id:reader.id,
    location_id:reader.location, review:review.fingerprint, version:pref.version};
  return structuredClone({order, attempt, reader:{...reader, action}, payment, plan, review, pref, now});
}

test('quote excludes tax and tips, deducts discounts, and binds approvals to a specific policy version', () => {
  const q = quoteInput(), quote = readerQuote(q);
  assert.equal(quote.base_cents, 10900);
  assert.equal(quote.fee_cents, 180);
  assert.equal(quote.total_cents, 11080);
  assert.equal(quote.expires_at, now+25000);
  assert.equal(readerQuote(q).id, quote.id);
  for (const patch of [{review:null}, {review:reviewed({minimum_cost_bps:99})}, {pref:{...pref, version:2}}]) {
    const next = readerQuote({...q, ...patch});
    assert.equal(next.fee_cents, 0);
    assert.notEqual(next.id, quote.id);
  }
});

test('expired, mismatched and pre-surcharged reader quotes must restart without dispatch', () => {
  const mutations = [
    q=>q.now+=25000, q=>q.payment.payment_method.created+=3, q=>q.payment.payment_method.created='invalid',
    q=>q.plan.account_id='acct_Other', q=>q.plan.merchant_id='other', q=>q.order.merchant_id='other',
    q=>q.plan.reader_id='tmr_Other', q=>q.reader.location='tml_Other', q=>q.reader.status='offline',
    q=>q.reader.action.status='failed', q=>q.payment.payment_method.type='card',
    q=>q.reader.action.type='process_payment_intent', q=>q.reader.action.collect_payment_method.payment_method='pm_Other',
    q=>q.reader.action.collect_payment_method.payment_intent='pi_Other', q=>q.payment.amount_details.surcharge.amount=1,
    q=>q.payment.status='succeeded', q=>q.payment.amount++, q=>q.order.total++, q=>q.order.payment_status='paid',
  ];
  for (const mutate of mutations) {
    const q = quoteInput();
    mutate(q);
    assert.throws(() => readerQuote(q), {status:409});
  }
});

test('confirmation requires the accepted exact amount and same card, with validation still active', () => {
  const q = quoteInput(), quote = readerQuote(q);
  const accepted = {...quote, accepted:true, method:cardFingerprint(method)};
  const paid = {...q.payment, amount:quote.total_cents, status:'succeeded',
    amount_details:{surcharge:{...details, amount:quote.fee_cents}}};
  assertConfirmedSurcharge(paid, accepted);
  assertConfirmedSurcharge({...paid, payment_method:method.id}, accepted);
  for (const override of [{amount:181}, {maximum_amount:179}, {status:'unavailable'}, {enforce_validation:'disabled'}]) {
    const changed = {...paid, amount_details:{surcharge:{...paid.amount_details.surcharge, ...override}}};
    assert.throws(() => assertConfirmedSurcharge(changed, accepted), {status:409});
  }
  assert.throws(() => assertConfirmedSurcharge({...paid, payment_method:'pm_Other'}, accepted), {status:409});
  assert.throws(() => assertConfirmedSurcharge({...paid, amount:11081}, accepted), {status:409});
  assert.throws(() => assertConfirmedSurcharge(paid, {...accepted, accepted:false}), {status:409});
});

test('stored preference cannot supply its own approval or survive a different merchant or changed evidence', async () => {
  const review = reviewed();
  const current = {merchant_id:merchant.id, mode:'live', review:review.fingerprint, ...pref};
  const fake = row => ({query:async sql => {
    assert.match(sql, /^SELECT/);
    return [[{id:'preference', record_json:row}]];
  }});
  const get = row => surchargePreference(fake(row), merchant, 'live', review);
  assert.equal((await get(current)).enabled, true);
  for (const patch of [{review:'old'}, {merchant_id:'unknown'}, {mode:'test'}, {cap_bps:500}, {enabled:'true'}]) {
    assert.equal((await get({...current, ...patch})).enabled, false);
  }
  const save = (body, proof) => saveSurchargePreference(fake(current), {body}, merchant, 'live', proof);
  await assert.rejects(save(pref, null), {status:409});
  await assert.rejects(save({...pref, version:0}, review), {status:409});
  await assert.rejects(save({...pref, minimum_cost_bps:300}, review), {status:400});
});
