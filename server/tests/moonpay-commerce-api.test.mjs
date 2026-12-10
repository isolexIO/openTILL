import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {COMMERCE_USDC_MINT, commerceCredentials, callCommerceApi, commerceChargeUrl, fixedCommercePaylink, validateCommercePaylink, verifyCommerceCharge, commerceTransferMatches, verifyCommerceWebhook} from '../moonpay-commerce-api.js';

export const now = 1795000000000;
export const currency = {id: '1'.repeat(24), symbol: 'USDC', mintAddress: COMMERCE_USDC_MINT, decimals: 6, type: 'DIGITAL', blockchain: {engine: {type: 'SOL'}}};
export const sampleAttempt = {id: '8a123456-1234-1234-1234-123456789012', company_id: '2'.repeat(24), wallet_id: '3'.repeat(24), currency_id: currency.id, settlement_wallet: '8RWipAdJDVsK68ZExHRcJU77smhrnxayT5omWjLYhhtj', raw_amount: '12340000', amount_cents: 1234, paylink_id: '4'.repeat(24), charge_id: '5'.repeat(24), charge_token: '6a123456-1234-1234-1234-123456789012', created_at_ms: now, expires_at_ms: now + 900000};
export function paylink(a = sampleAttempt) {
  return {id: a.paylink_id, company: {id: a.company_id}, currency, pricingCurrency: currency, price: a.raw_amount, dynamic: false, disabled: false, inactive: false, maxTransactions: 1, features: {canChangePrice: false, canChangeQuantity: false, canPayWithCard: true, requireMaxTransactions: true, allowAffiliate: false, splitRevenue: false}, recipients: [{currency, wallet: {id: a.wallet_id, publicKey: a.settlement_wallet}}]};
}
export function charge(a = sampleAttempt, paid = false) {
  return {id: a.charge_id, token: a.charge_token, expiresAt: new Date(a.expires_at_ms).toISOString(), requestAmount: a.raw_amount, pricingCurrencyRequestAmount: a.raw_amount, currencySymbol: 'USDC', isSubscriptionRenewal: false, paylink: paylink(a), paylinkTx: paid ? {id: '7'.repeat(24), paylinkId: a.paylink_id, quantity: 1, fee: '246800', meta: {amount: '12093200', totalAmount: '12093200', transactionStatus: 'SUCCESS', transactionSignature: '3'.repeat(87), recipientPK: a.settlement_wallet, currency, splitRevenue: false}} : null};
}
export function chainTx(a = sampleAttempt, net = '12093200') {
  return {blockTime: now / 1000 + 10, transaction: {signatures: ['3'.repeat(87)]}, meta: {err: null, preTokenBalances: [], postTokenBalances: [{accountIndex: 1, owner: a.settlement_wallet, mint: COMMERCE_USDC_MINT, uiTokenAmount: {amount: net, decimals: 6}}]}};
}
const verifiedFees = {feeContractVerified: true};

test('Commerce requires separate approved credentials and only sends them to the official host', async () => {
  assert.throws(() => commerceCredentials({MOONPAY_PUBLISHABLE_KEY: 'pk_live_ramps', MOONPAY_SECRET_KEY: 'sk_live_ramps'}));
  const env = {MOONPAY_COMMERCE_API_KEY: 'fixture-public-key', MOONPAY_COMMERCE_API_SECRET: 'fixture-private-secret', MOONPAY_COMMERCE_PLATFORM_APPROVED: 'true'};
  const c = {...commerceCredentials(env), companyId: sampleAttempt.company_id};
  let called = 0;
  const result = await callCommerceApi(c, '/wallet/all', {}, async (url, options) => {
    called++;
    assert.equal(url.origin, 'https://api.hel.io'); assert.equal(url.pathname, '/v1/wallet/all');
    assert.equal(url.searchParams.get('apiKey'), c.apiKey); assert.equal(options.headers['x-merchant-id'], c.companyId);
    assert.equal(options.headers.Authorization, 'Bearer ' + c.secret); assert.equal(options.redirect, 'error');
    return new Response('[]', {status: 200});
  });
  assert.deepEqual(result, []); assert.equal(called, 1);
  await assert.rejects(callCommerceApi(c, 'https://attacker.example', {}, () => {throw Error('must not fetch');}));
  await assert.rejects(callCommerceApi({...c, environment: 'sandbox'}, '/wallet/all'));
  await assert.rejects(callCommerceApi(c, '/wallet/all', {}, async () => new Response(JSON.stringify({error: c.secret}), {status: 403})), e => !e.message.includes(c.secret));
});
test('one-use fixed native-USDC paylink never accepts arbitrary client pricing or recipients', () => {
  const body = fixedCommercePaylink(sampleAttempt);
  assert.equal(body.price, '12340000'); assert.equal(body.dynamic, false); assert.equal(body.maxTransactions, 1);
  assert.deepEqual(body.recipients, [{walletId: sampleAttempt.wallet_id, currencyId: currency.id}]);
  assert.equal(validateCommercePaylink(paylink(), sampleAttempt).id, sampleAttempt.paylink_id);
  for (const mutate of [p => p.company.id = '8'.repeat(24), p => p.pricingCurrency = {...currency, decimals: 9}, p => p.price = '1', p => p.dynamic = true, p => p.recipients[0].wallet.publicKey = 'wrong', p => p.recipients.push(p.recipients[0]), p => p.features.canChangePrice = true, p => p.features.allowAffiliate = true, p => p.maxTransactions = 10]) {
    const p = structuredClone(paylink()); mutate(p); assert.throws(() => validateCommercePaylink(p, sampleAttempt));
  }
});
test('hosted URL rejects alternative hosts, credentials, query injection and invalid charge tokens', () => {
  const expected = 'https://app.hel.io/charge/' + sampleAttempt.charge_token;
  assert.equal(commerceChargeUrl(expected).url, expected + '?cardonly=true');
  for (const value of [expected + '?wallet=evil', expected + '#evil', expected.replace('app.hel.io', 'app.hel.io.evil'), expected.replace('https:', 'http:'), 'https://name@app.hel.io/charge/' + sampleAttempt.charge_token, 'https://app.hel.io/charge/not-a-token']) assert.throws(() => commerceChargeUrl(value));
});
test('provider receipt binds immutable gross, net, fee, native mint and merchant before settlement', () => {
  assert.equal(verifyCommerceCharge(charge(), sampleAttempt, verifiedFees).status, 'open');
  assert.throws(() => verifyCommerceCharge(charge(sampleAttempt, true), sampleAttempt), {code: 'COMMERCE_FEE_REVIEW_REQUIRED'});
  const receipt = verifyCommerceCharge(charge(sampleAttempt, true), sampleAttempt, verifiedFees);
  assert.equal(receipt.netRaw, '12093200'); assert.equal(receipt.feeRaw, '246800');
  for (const mutate of [c => c.requestAmount = '1', c => c.paylinkTx.meta.amount = '12093199', c => c.paylinkTx.fee = '-1', c => c.paylinkTx.meta.recipientPK = 'wrong', c => c.paylinkTx.meta.currency = {...currency, mintAddress: 'wrong'}, c => c.paylinkTx.meta.totalAmount = '12340000', c => c.id = '9'.repeat(24), c => c.token = 'wrong']) {
    const c = structuredClone(charge(sampleAttempt, true)); mutate(c); assert.throws(() => verifyCommerceCharge(c, sampleAttempt, verifiedFees));
  }
  const completed = charge(sampleAttempt, true); completed.paylink.inactive = true;
  assert.equal(verifyCommerceCharge(completed, sampleAttempt, verifiedFees).status, 'paid', 'one-use completion can close the parent link');
});
test('RPC proof requires exact native-USDC net, correct signature, successful execution and payment time', () => {
  const receipt = verifyCommerceCharge(charge(sampleAttempt, true), sampleAttempt, verifiedFees);
  assert.equal(commerceTransferMatches(sampleAttempt, receipt, chainTx()), true);
  for (const mutate of [t => t.meta.err = {error: 1}, t => t.blockTime += 10000, t => t.transaction.signatures = ['wrong'], t => t.meta.postTokenBalances[0].owner = 'wrong', t => t.meta.postTokenBalances[0].mint = 'wrong', t => t.meta.postTokenBalances[0].uiTokenAmount.amount = '12093201', t => t.meta.postTokenBalances[0].uiTokenAmount.decimals = 9]) {
    const tx = structuredClone(chainTx()); mutate(tx); assert.equal(commerceTransferMatches(sampleAttempt, receipt, tx), false);
  }
});
test('webhooks require exact raw bytes and timing-safe SHA256 signature, never legacy bearer trust', () => {
  const raw = Buffer.from('{"id":"event-fixture","paid":true}'), secret = 'test-webhook-shared-token';
  const signature = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  assert.equal(verifyCommerceWebhook(raw, signature, secret), true);
  assert.equal(verifyCommerceWebhook(Buffer.from(raw.toString() + ' '), signature, secret), false);
  assert.equal(verifyCommerceWebhook(JSON.parse(raw), signature, secret), false);
  assert.equal(verifyCommerceWebhook(raw, 'Bearer ' + secret, secret), false);
});
