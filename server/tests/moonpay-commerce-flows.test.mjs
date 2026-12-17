import test from 'node:test';
import {createCommerceWebhook} from '../moonpay-commerce-routes.js';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {commerceCredentials} from '../moonpay-commerce-api.js';
import {authorizeCommerceConfiguration, validateCommerceConfiguration, commerceReadiness} from '../moonpay-commerce-config.js';
import {createMoonPayCommerceCheckout, getMoonPayCommerceCheckout, reconcileCommerceAttempt, authorizeCommerceTarget} from '../moonpay-commerce-payments.js';
import {sampleAttempt, now, paylink, charge, chainTx, currency} from './moonpay-commerce-api.test.mjs';

process.env.JWT_SECRET = 'commerce-unit-test-only-secret-32-characters';
const env = {MOONPAY_COMMERCE_API_KEY: 'fixture-public-key', MOONPAY_COMMERCE_API_SECRET: 'fixture-private-secret', MOONPAY_COMMERCE_PLATFORM_APPROVED: 'true', MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED: 'true', MOONPAY_COMMERCE_ENABLED: 'true'};
const merchant = {id: 'merchant-1', status: 'active', is_demo: false};
const owner = {id: 'owner-1', role: 'merchant_owner', merchant_id: merchant.id};
const config = {...commerceCredentials(env), merchantId: merchant.id, companyId: sampleAttempt.company_id, walletId: sampleAttempt.wallet_id, currencyId: currency.id, settlementWallet: sampleAttempt.settlement_wallet, currency: 'USDC'};
function fixture() {
  const records = new Map([['Merchant:' + merchant.id, structuredClone(merchant)], ['MoonPayCommerceOnlineAccess:'+crypto.createHash('sha256').update('b'.repeat(64)).digest('hex'),{id:crypto.createHash('sha256').update('b'.repeat(64)).digest('hex'),merchant_id:merchant.id,order_id:'order-1'}],['OnlineOrder:order-1', {id: 'order-1', merchant_id: merchant.id, status: 'ready_for_payment', payment_status: 'unpaid', total: 12.34}]]);
  const attempts = new Map(), calls = [];
  let snapshot, time = now, enabled = true, providerPaid = false, providerTimeout = false, north = false, paypal = false, recurrence = false;
  const conn = {
    async beginTransaction() {snapshot = {records: structuredClone(records), attempts: structuredClone(attempts)};}, async commit() {snapshot = null;},
    async rollback() {if (snapshot) {records.clear(); attempts.clear(); for (const [k, v] of snapshot.records) records.set(k, v); for (const [k, v] of snapshot.attempts) attempts.set(k, v); snapshot = null;}}, release() {},
    async query(sql, args = []) {
      if (sql.startsWith('SELECT id,record_json FROM entity_records')) {const row = records.get(args[0] + ':' + args[1]); return [row ? [{id: row.id, record_json: structuredClone(row)}] : []];}
      if (sql.startsWith('INSERT INTO entity_records')) {const [entity, id, json] = args, key = entity + ':' + id; if (records.has(key)) throw Error('duplicate'); records.set(key, JSON.parse(json)); return [{affectedRows: 1}];}
      if (sql.startsWith('UPDATE entity_records')) {records.set(args[1] + ':' + args[2], JSON.parse(args[0])); return [{affectedRows: 1}];}
      if (sql.startsWith('SELECT record_json FROM moonpay_commerce_attempts WHERE paylink_id=?')) {
        const a = [...attempts.values()].find(a => a.paylink_id === args[0] && a.charge_id && a.state !== 'paid');
        return [a ? [{record_json: structuredClone(a)}] : []];
      }
      if (sql.startsWith('SELECT record_json FROM moonpay_commerce_attempts WHERE target_key=')) {const a = [...attempts.values()].find(a => a.target_key === args[0]); return [a ? [{record_json: structuredClone(a)}] : []];}
      if (sql.startsWith('SELECT record_json FROM moonpay_commerce_attempts WHERE id=')) {const a = attempts.get(args[0]); return [a ? [{record_json: structuredClone(a)}] : []];}
      if (sql.startsWith('INSERT INTO moonpay_commerce_attempts')) {const a = JSON.parse(args[4]); assert.equal([...attempts.values()].some(old => old.target_key === a.target_key), false); attempts.set(a.id, a); return [{affectedRows: 1}];}
      if (sql.startsWith('UPDATE moonpay_commerce_attempts')) {attempts.set(args[6], JSON.parse(args[5])); return [{affectedRows: 1}];}
      if (sql.includes('FROM paypal_payment_attempts')) return [paypal ? [{id: 'paypal', merchant_id: merchant.id}] : []];
      if (sql.includes('FROM north_payment_attempts')) {if (north) assert.ok(sql.includes("'declined'")); return [north ? [{id: 'north'}] : []];}
      if (sql.includes('FROM north_recurring_agreements')) return [recurrence ? [{invoice_id: args[0]}] : []];
      if (sql.startsWith('INSERT INTO audit_logs')) return [{affectedRows: 1}];
      throw Error('Unexpected query: ' + sql);
    }
  };
  const db = {query: conn.query, getConnection: async () => conn};
  const deps = {db, now: () => time, feeContractVerified: true, configFor: async (id, options) => {assert.equal(id, merchant.id); if (!enabled && !options.existing) throw Object.assign(Error('disabled'), {status: 409}); return config;}, api: async (c, path, options = {}) => {
    assert.equal(c.companyId, config.companyId); calls.push({path, method: options.method || 'GET'});
    const a = [...attempts.values()][0];
    if (options.method === 'POST' && providerTimeout) throw Error('Response lost after provider may have created it');
    if (path === '/paylink/create/api-key') return paylink({...a, paylink_id: sampleAttempt.paylink_id});
    if (path === '/charge/api-key') return {id: sampleAttempt.charge_id, pageUrl: 'https://app.hel.io/charge/' + sampleAttempt.charge_token};
    assert.equal(path, '/charge/api-key/' + sampleAttempt.charge_token); return charge(a, providerPaid);
  }, rpc: () => ({getParsedTransaction: async (signature, options) => {assert.equal(options.commitment, 'finalized'); assert.equal(signature, '3'.repeat(87)); return chainTx([...attempts.values()][0]);}})};
  const req = {user: owner, ip: '127.0.0.1', body: {target_type: 'online_order', order_id: 'order-1',checkout_token:'b'.repeat(64)}};
  return {db, deps, req, records, attempts, calls, set: options => {time = options.time ?? time; enabled = options.enabled ?? enabled; providerPaid = options.providerPaid ?? providerPaid; providerTimeout = options.providerTimeout ?? providerTimeout; north = options.north ?? north; paypal = options.paypal ?? paypal; recurrence = options.recurrence ?? recurrence;}};
}

test('configuration is owner-scoped, admin-bound, and fee/card/API approvals remain separate', () => {
  const row = {company_id: config.companyId, settlement_wallet: config.settlementWallet, wallet_id: config.walletId, currency_id: config.currencyId, credential_id: config.credentialId, enabled: true, version: 3, verified_at: '2026-01-01', card_payments_approved: true};
  assert.equal(commerceReadiness(merchant, row, env).ready, true);
  assert.equal(commerceReadiness(merchant, row, {...env, MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED: ''}).reason, 'settlement_contract_confirmation_required');
  assert.equal(commerceReadiness(merchant, {...row, card_payments_approved: false}, env).ready, false);
  assert.throws(() => authorizeCommerceConfiguration({user: {...owner, merchant_id: 'other'}, body: {merchant_id: merchant.id}}), {status: 403});
  assert.throws(() => authorizeCommerceConfiguration({user: {...owner, role: 'merchant_manager'}, body: {merchant_id: merchant.id}}), {status: 403});
  const body = {merchant_id: merchant.id, version: 3, enabled: false, preferred_card_provider: 'moonpay_commerce'};
  assert.throws(() => validateCommerceConfiguration({...body, company_id: '9'.repeat(24)}, row, false), {status: 400});
  assert.equal(validateCommerceConfiguration({...body, company_id: '9'.repeat(24)}, row, true).approved, false);
  assert.equal(validateCommerceConfiguration({...body, company_id: '9'.repeat(24), card_payments_approved: true}, row, true).approved, false);
  assert.throws(() => validateCommerceConfiguration({...body, version: 1}, row, true), {status: 409});
});
test('checkout uses authoritative order price and bound merchant, and repeated creation makes no duplicate external writes', async () => {
  const f = fixture(); f.req.body.amount = 0.01; f.req.body.wallet_address = 'attacker';
  const first = await createMoonPayCommerceCheckout(f.req, f.deps), second = await createMoonPayCommerceCheckout(f.req, f.deps);
  assert.equal(first.status, 'open'); assert.equal(first.amount, 12.34); assert.equal(second.checkout_id, first.checkout_id); assert.equal(second.checkout_token, first.checkout_token);
  assert.equal(f.calls.filter(c => c.method === 'POST').length, 2);
  assert.equal([...f.attempts.values()][0].settlement_wallet, sampleAttempt.settlement_wallet);
  assert.equal(f.records.get('OnlineOrder:order-1').payment_status, 'unpaid');
});
test('a lost provider create response remains uncertain and never automatically repeats the write', async () => {
  const f = fixture(); f.set({providerTimeout: true});
  const first = await createMoonPayCommerceCheckout(f.req, f.deps), next = await createMoonPayCommerceCheckout(f.req, f.deps);
  assert.equal(first.status, 'uncertain'); assert.equal(next.checkout_url, null); assert.equal(f.calls.length, 1); assert.equal(f.records.get('OnlineOrder:order-1').payment_status, 'unpaid');
});
test('wrong online capability and demo requests cannot create provider charges', async () => {
  for (const patch of [{body:{target_type:'online_order',order_id:'order-1'}}, {body:{target_type:'online_order',order_id:'order-1',checkout_token:'c'.repeat(64)}}, {merchantPreview: {}}, {user: {...owner, demo_session: true}}]) {
    const f = fixture(); await assert.rejects(createMoonPayCommerceCheckout({...f.req, ...patch}, f.deps)); assert.equal(f.calls.length, 0); assert.equal(f.attempts.size, 0);
  }
});
test('PayPal, reusable declined North and expired pending Solana checkouts block Commerce', async () => {
  for (const provider of ['paypal', 'north', 'solana']) {
    const f = fixture(); if (provider === 'solana') {f.records.get('OnlineOrder:order-1').solana_payment_reference = 'reference'; f.records.set('SolanaPaymentRequest:reference', {id: 'reference', merchant_id: merchant.id, order_id: 'order-1', target_type: 'online_order', status: 'pending', expires_at: new Date(now - 1).toISOString()});} else f.set({[provider]: true});
    await assert.rejects(createMoonPayCommerceCheckout(f.req, f.deps), {status: 409}); assert.equal(f.calls.length, 0);
  }
});
test('cancelled target or disabled connection cannot reissue a live checkout URL', async () => {
  for (const cancelled of [true, false]) {
    const f = fixture(), first = await createMoonPayCommerceCheckout(f.req, f.deps);
    if (cancelled) f.records.get('OnlineOrder:order-1').status = 'cancelled'; else f.set({enabled: false});
    await assert.rejects(createMoonPayCommerceCheckout(f.req, f.deps), {status: 409});
    const status = await getMoonPayCommerceCheckout({body: {checkout_id: first.checkout_id, checkout_token: first.checkout_token}}, f.deps);
    assert.equal(status.checkout_url, null); assert.equal(f.records.get('OnlineOrder:order-1').payment_status, 'unpaid');
  }
});
test('forged return flags do not settle; provider plus finalized exact-net receipt settles once after disabling checkout', async () => {
  const f = fixture(), first = await createMoonPayCommerceCheckout(f.req, f.deps), poll = {body: {checkout_id: first.checkout_id, checkout_token: first.checkout_token, paid: true}};
  assert.equal((await getMoonPayCommerceCheckout(poll, f.deps)).status, 'open'); assert.equal(f.records.get('OnlineOrder:order-1').payment_status, 'unpaid');
  f.set({enabled: false, providerPaid: true, time: now + 20000});
  const paid = await getMoonPayCommerceCheckout(poll, f.deps); assert.equal(paid.status, 'paid'); assert.equal(paid.settlement_amount_usdc, '12.0932'); assert.equal(paid.fee_usdc, '0.2468');
  assert.equal((await getMoonPayCommerceCheckout(poll, f.deps)).status, 'paid'); assert.equal(f.records.get('OnlineOrder:order-1').payment_provider, 'moonpay_commerce');
  assert.equal([...f.records.keys()].filter(k => k.startsWith('SolanaPaymentReceipt:')).length, 1);
});
test('reused Solana receipt or changed target prevents auto-fulfillment', async () => {
  for (const reused of [true, false]) {
    const f = fixture(); await createMoonPayCommerceCheckout(f.req, f.deps); f.set({providerPaid: true, time: now + 20000});
    if (reused) f.records.set('SolanaPaymentReceipt:' + '3'.repeat(87), {id: '3'.repeat(87), reference: 'other-order'}); else f.records.get('OnlineOrder:order-1').total = 10;
    const result = await reconcileCommerceAttempt([...f.attempts.values()][0], f.deps);
    assert.equal(result.state, 'review_required'); assert.equal(f.records.get('OnlineOrder:order-1').payment_status, 'unpaid');
  }
});
test('invoice capabilities and existing automatic-billing agreements stay mandatory', async () => {
  const f = fixture(), invoice = {id: 'invoice', merchant_id: merchant.id, amount: 12.34, pay_token: 'a'.repeat(64), status: 'sent', payment_status: 'unpaid'};
  f.records.set('Invoice:invoice', invoice);
  await assert.rejects(authorizeCommerceTarget({body: {invoice_token: 'b'.repeat(64)}}, invoice, 'invoice', f.db), {status: 404});
  f.set({recurrence: true}); await assert.rejects(authorizeCommerceTarget({body: {invoice_token: invoice.pay_token}}, invoice, 'invoice', f.db), {status: 409});
  await assert.rejects(getMoonPayCommerceCheckout({body: {checkout_id: sampleAttempt.id, checkout_token: 'a'.repeat(64)}}, f.deps), {status: 404});
});

test('historical POS Commerce attempts remain reconcilable after POS hosted creation is disabled',async()=>{
 const f=fixture(),c=await createMoonPayCommerceCheckout(f.req,f.deps),a=f.attempts.get(c.checkout_id);
 f.records.set('Order:order-1',structuredClone(f.records.get('OnlineOrder:order-1')));
 a.target_type='order';a.target_key='order:order-1';f.set({providerPaid:true,time:now+20000});
 assert.equal((await getMoonPayCommerceCheckout({body:{checkout_id:c.checkout_id,checkout_token:c.checkout_token}},f.deps)).status,'paid');
 assert.equal(f.records.get('Order:order-1').payment_status,'paid');
 await assert.rejects(createMoonPayCommerceCheckout({...f.req,body:{target_type:'order',order_id:'order-1'}},f.deps),{code:'POS_TERMINAL_REQUIRED'});
});

test('only a signed matching Pay Link event wakes a charge, and only verified settlement pays it once', async t => {
  const key = 'MOONPAY_COMMERCE_WEBHOOK_SECRET', prior = process.env[key];
  t.after(() => { if (prior == null) delete process.env[key]; else process.env[key] = prior; });
  process.env[key] = 'synthetic-webhook-test-only';
  const f = fixture();
  await createMoonPayCommerceCheckout(f.req, f.deps);
  const handler = createCommerceWebhook(f.deps);
  const event = {event:'CREATED', chargeToken:sampleAttempt.charge_token,
    transactionObject:{paylinkId:sampleAttempt.paylink_id, meta:{transactionStatus:'SUCCESS'}}};
  async function send(payload, tamper = false, fn = handler) {
    const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
    const signature = crypto.createHmac('sha256', process.env[key]).update(body).digest('hex');
    const req = {body:tamper ? Buffer.concat([body,Buffer.from(' ')]) : body, get:header => header === 'x-signature' ? signature : null};
    const res = {status(code){this.code=code; return this;}, json(data){return {code:this.code, data};}};
    return fn(req,res);
  }
  const baseline = f.calls.length;
  assert.equal((await send(event,true)).code,401);
  assert.equal((await send('{')).code,400);
  for (const payload of [null,{}, {...event,event:'PAYLINK_DEPOSIT_UNDERPAID'},
    {...event,chargeToken:'7'.repeat(36)}, {...event,transactionObject:{paylinkId:'9'.repeat(24)}},
    {...event,transactionObject:{paylinkId:['invalid']}}]) {
    assert.deepEqual(await send(payload),{code:200,data:{success:true}});
  }
  const errorHandler = createCommerceWebhook({db:{query:async()=>{throw Error('private details');}}});
  assert.deepEqual(await send(event,false,errorHandler),{code:503,data:{success:false,error:'Reconciliation temporarily unavailable'}});
  assert.equal(f.calls.length,baseline);
  assert.equal((await send(event)).code,200);
  assert.equal(f.calls.length,baseline+1);
  assert.equal(f.records.get('OnlineOrder:order-1').payment_status,'unpaid');
  f.set({providerPaid:true,enabled:false,time:now+20000});
  assert.equal((await send(event)).code,200);
  assert.equal((await send(event)).code,200);
  assert.equal(f.calls.length,baseline+2);
  assert.equal(f.records.get('OnlineOrder:order-1').payment_status,'paid');
  assert.equal([...f.records.keys()].filter(k=>k.startsWith('SolanaPaymentReceipt:')).length,1);
});
