import crypto from 'node:crypto';
import {Connection} from '@solana/web3.js';
import pool from './db.js';
import {get, put, transaction, fail, text, audit, parse} from './workflow-store.js';
import {seal, unseal} from './north-core.js';
import {authorizeSolanaOrder} from './solana-order-access.js';
import {SOLANA_TARGETS, solanaTargetType, assertPayableSolanaTarget, invoiceTokenMatches} from './solana-pay-policy.js';
import {assertHostedCheckoutChannel} from './hosted-checkout-channel.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertLiveCommerceRequest, requireMoonPayCommerceConfig, initializeMoonPayCommerceConfig, authorizeCommerceConfiguration} from './moonpay-commerce-config.js';
import {callCommerceApi, fixedCommercePaylink, validateCommercePaylink, commerceId, commerceChargeUrl, verifyCommerceCharge, commerceTransferMatches} from './moonpay-commerce-api.js';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const kind = type => type === 'online_order' ? 'onlineorder' : type;
const paid = a => a.state === 'paid';
const cents = value => Math.round(Number(value) * 100);
const timestamp = value => new Date(value).toISOString();
function storageKey() {
  if (typeof process.env.JWT_SECRET !== 'string' || process.env.JWT_SECRET.length < 32) throw fail(503, 'Commerce checkout storage is unavailable');
  return process.env.JWT_SECRET;
}
export async function initializeMoonPayCommerce(db = pool) {
  await initializeMoonPayCommerceConfig(db);
  await db.query(`CREATE TABLE IF NOT EXISTS moonpay_commerce_attempts (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    target_key VARCHAR(220) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    merchant_id VARCHAR(100) NOT NULL,state VARCHAR(30) NOT NULL,
    paylink_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    charge_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    signature VARCHAR(88) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    last_checked_at BIGINT NOT NULL DEFAULT 0,record_json JSON NOT NULL,
    INDEX idx_commerce_merchant_state (merchant_id,state)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
async function attemptBy(db, id, lock = false) {
  const [[row]] = await db.query('SELECT record_json FROM moonpay_commerce_attempts WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [id]);
  return row ? parse(row.record_json) : null;
}
async function update(db, previous, patch, now = Date.now()) {
  const allowed = new Set(['state', 'paylink_id', 'charge_id', 'charge_token', 'checkout_url', 'signature', 'transaction_id', 'gross_raw', 'net_raw', 'fee_raw', 'last_checked_at', 'lease_until', 'review_code']);
  if (Object.keys(patch).some(key => !allowed.has(key))) throw fail(500, 'Invalid Commerce state update');
  const a = {...previous, ...patch, updated_at_ms: now};
  await db.query('UPDATE moonpay_commerce_attempts SET state=?,paylink_id=?,charge_id=?,signature=?,last_checked_at=?,record_json=? WHERE id=?', [a.state, a.paylink_id || null, a.charge_id || null, a.signature || null, a.last_checked_at || 0, JSON.stringify(a), a.id]);
  return a;
}
export async function authorizeCommerceTarget(req, target, type, db) {
  assertLiveCommerceRequest(req);
  if (!target) throw fail(404, 'Checkout not found');
  if (type === 'order') return authorizeSolanaOrder(req, target, db);
  if (type === 'invoice') {
    if (!invoiceTokenMatches(target, req.body?.invoice_token)) throw fail(404, 'Invoice not found');
    const [agreements] = await db.query('SELECT invoice_id FROM north_recurring_agreements WHERE invoice_id=? LIMIT 1', [target.id]);
    if (agreements.length) throw fail(409, 'This invoice has automatic billing terms; use its existing payment arrangement.');
  }
  if (type === 'online_order') {
    const token = req.body?.checkout_token;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw fail(404, 'Checkout not found');
    const access = await get(db, 'MoonPayCommerceOnlineAccess', digest(token));
    if (!access || access.order_id !== target.id || access.merchant_id !== target.merchant_id) throw fail(404, 'Checkout not found');
  }
}
async function noOtherPayment(db, target, type) {
  await assertNoActivePayPalPayment({kind: kind(type), id: target.id, merchantId: target.merchant_id}, db);
  const [[north]] = await db.query("SELECT id FROM north_payment_attempts WHERE target_key=? AND state IN ('creating','open','uncertain','approved','declined') LIMIT 1", [kind(type) + ':' + target.id]);
  if (north) throw fail(409, 'Resolve the existing North payment before starting Commerce.', 'NORTH_PAYMENT_PENDING');
  if (target.solana_payment_reference) {
    const intent = await get(db, 'SolanaPaymentRequest', target.solana_payment_reference);
    if (!intent || intent.merchant_id !== target.merchant_id || intent.order_id !== target.id || (intent.target_type || 'order') !== type || intent.status === 'pending' || intent.status === 'confirmed') throw fail(409, 'Reconcile the existing Solana payment before starting Commerce, even if its QR has expired.', 'SOLANA_PAYMENT_PENDING');
  }
}
function targetMatches(a, target, settling = false) {
  const amount = assertPayableSolanaTarget(settling && a.target_type === 'invoice' ? {...target, valid_until: null} : target, a.target_type);
  if (target.id !== a.target_id || target.merchant_id !== a.merchant_id || cents(amount) !== a.amount_cents) throw fail(409, 'Commerce checkout target changed. Merchant reconciliation is required.', 'COMMERCE_TARGET_CHANGED');
}
function configMatches(a, config) {
  if (config.environment !== 'live' || config.merchantId !== a.merchant_id || config.companyId !== a.company_id || config.walletId !== a.wallet_id || config.currencyId !== a.currency_id || config.settlementWallet !== a.settlement_wallet || config.credentialId !== a.credential_id) throw fail(409, 'Restore the original Commerce account before reconciling this checkout.', 'COMMERCE_CONFIG_CHANGED');
}
function publicAttempt(a, token, now = Date.now(), allowCheckout = true) {
  return {success: true, provider: 'moonpay_commerce', environment: 'live', checkout_id: a.id, checkout_token: token, status: a.state, checkout_url: allowCheckout && a.state === 'open' && now < a.expires_at_ms ? a.checkout_url : null, currency: 'USD', amount: a.amount_cents / 100, settlement_currency: 'USDC', network: 'solana', expires_at: timestamp(a.expires_at_ms), expired: now >= a.expires_at_ms, can_retry: false, ...(paid(a) ? {transaction_id: a.transaction_id, tx_signature: a.signature, settlement_amount_usdc: String(Number(a.net_raw) / 1e6), fee_usdc: String(Number(a.fee_raw) / 1e6)} : {})};
}
function dependencies(options = {}) {
  return {db: options.db || pool, configFor: options.configFor || requireMoonPayCommerceConfig, api: options.api || callCommerceApi, now: options.now || Date.now, feeContractVerified: options.feeContractVerified ?? process.env.MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED === 'true', rpc: options.rpc || (() => new Connection(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', 'finalized'))};
}
async function markUncertain(a, deps, error) {
  return transaction(deps.db, async db => {
    const current = await attemptBy(db, a.id, true);
    if (paid(current)) return current;
    const review = ['COMMERCE_VERIFICATION_FAILED', 'COMMERCE_FEE_REVIEW_REQUIRED', 'COMMERCE_TARGET_CHANGED'].includes(error?.code);
    return update(db, current, {state: review ? 'review_required' : 'uncertain', lease_until: 0, last_checked_at: deps.now(), review_code: review ? error.code : null}, deps.now());
  });
}
async function claimStage(a, from, to, deps) {
  return transaction(deps.db, async db => {
    const target = await get(db, SOLANA_TARGETS[a.target_type], a.target_id, true), current = await attemptBy(db, a.id, true);
    if (current.state !== from) return {a: current, run: false};
    targetMatches(current, target);
    await noOtherPayment(db, target, a.target_type);
    if (deps.now() >= current.expires_at_ms) return {a: await update(db, current, {state: 'review_required', review_code: 'COMMERCE_EXPIRED_BEFORE_CREATION'}, deps.now()), run: false};
    configMatches(current, await deps.configFor(current.merchant_id, {db, lock: true}));
    return {a: await update(db, current, {state: to, lease_until: deps.now() + 45000}, deps.now()), run: true};
  });
}
async function createProviderCharge(a, deps) {
  let claim = await claimStage(a, 'reserved', 'creating_paylink', deps);
  a = claim.a;
  if (claim.run) {
    try {
      const config = await deps.configFor(a.merchant_id, {db: deps.db}); configMatches(a, config);
      const paylink = await deps.api(config, '/paylink/create/api-key', {method: 'POST', body: fixedCommercePaylink(a)});
      validateCommercePaylink(paylink, a);
      a = await transaction(deps.db, async db => update(db, await attemptBy(db, a.id, true), {paylink_id: paylink.id, state: 'paylink_created', lease_until: 0}, deps.now()));
    } catch (error) { return markUncertain(a, deps, error); }
  }
  claim = await claimStage(a, 'paylink_created', 'creating_charge', deps); a = claim.a;
  if (!claim.run) return a;
  try {
    const config = await deps.configFor(a.merchant_id, {db: deps.db}); configMatches(a, config);
    // No requestAmount: the immutable parent is denominated in native USDC.
    const result = await deps.api(config, '/charge/api-key', {method: 'POST', body: {paymentRequestId: a.paylink_id, expiresAt: timestamp(a.expires_at_ms), prepareRequestBody: {customerDetails: {additionalJSON: JSON.stringify({opentill_checkout: a.id})}}}});
    if (!commerceId(result.id)) throw fail(409, 'Invalid Commerce charge response', 'COMMERCE_VERIFICATION_FAILED');
    const hosted = commerceChargeUrl(result.pageUrl);
    a = await transaction(deps.db, async db => update(db, await attemptBy(db, a.id, true), {charge_id: result.id, charge_token: hosted.token, checkout_url: hosted.url, state: 'verifying', lease_until: 0}, deps.now()));
    return await reconcileCommerceAttempt(a, deps);
  } catch (error) { return markUncertain(a, deps, error); }
}
export async function createMoonPayCommerceCheckout(req, options = {}) {
  assertLiveCommerceRequest(req);
  const deps = dependencies(options), body = req.body || {}, type = solanaTargetType(body.target_type), id = text(type === 'invoice' ? body.invoice_id : body.order_id, 100), entity = SOLANA_TARGETS[type];
  assertHostedCheckoutChannel(type);
  await authorizeCommerceTarget(req, await get(deps.db, entity, id), type, deps.db);
  const newToken = crypto.randomBytes(32).toString('hex'); storageKey();
  let a = await transaction(deps.db, async db => {
    const target = await get(db, entity, id, true); await authorizeCommerceTarget(req, target, type, db);
    const targetKey = kind(type) + ':' + id;
    const [[prior]] = await db.query('SELECT record_json FROM moonpay_commerce_attempts WHERE target_key=? FOR UPDATE', [targetKey]);
    if (prior) {
      const old = parse(prior.record_json);
      if (old.merchant_id !== target.merchant_id || old.amount_cents !== cents(type === 'invoice' ? target.amount : target.total)) throw fail(409, 'Reconcile the existing Commerce checkout before changing its amount.');
      if (paid(old)) {
        if (target.payment_provider !== 'moonpay_commerce' || target.transaction_id !== old.signature || target.payment_status !== 'paid') throw fail(409, 'The saved Commerce receipt requires reconciliation.');
      } else {
        targetMatches(old, target);
        configMatches(old, await deps.configFor(old.merchant_id, {db, lock: true}));
      }
      return old;
    }
    const amount = assertPayableSolanaTarget(target, type); await noOtherPayment(db, target, type);
    const config = await deps.configFor(target.merchant_id, {db, lock: true}), now = deps.now();
    const expires = Math.min(now + 15 * 60000, type === 'invoice' && target.valid_until ? Date.parse(target.valid_until) : Infinity);
    if (expires <= now + 30000) throw fail(409, 'Invoice expires too soon to start card checkout.');
    const next = {id: crypto.randomUUID(), target_key: targetKey, target_type: type, target_id: id, merchant_id: target.merchant_id, company_id: config.companyId, wallet_id: config.walletId, currency_id: config.currencyId, credential_id: config.credentialId, settlement_wallet: config.settlementWallet, environment: 'live', amount_cents: cents(amount), raw_amount: String(BigInt(cents(amount)) * 10000n), token_hash: digest(newToken), token_cipher: seal(newToken, storageKey(), 'commerce-checkout'), state: 'reserved', created_at_ms: now, updated_at_ms: now, expires_at_ms: expires};
    await db.query('INSERT INTO moonpay_commerce_attempts (id,target_key,merchant_id,state,record_json) VALUES (?,?,?,?,?)', [next.id, targetKey, target.merchant_id, next.state, JSON.stringify(next)]);
    await audit(db, req, 'commerce.checkout.reserved', entity, id, {checkout_id: next.id, amount_usd: amount, settlement_currency: 'USDC'});
    return next;
  });
  if (['reserved', 'paylink_created'].includes(a.state)) a = await createProviderCharge(a, deps);
  const token = unseal(a.token_cipher, storageKey(), 'commerce-checkout');
  return publicAttempt(a, token, deps.now());
}

export async function reconcileCommerceAttempt(a, options = {}) {
  const deps = dependencies(options);
  if (paid(a) || !a.charge_id || !a.charge_token) return a;
  try {
    const config = await deps.configFor(a.merchant_id, {db: deps.db, existing: true}); configMatches(a, config);
    const response = await deps.api(config, '/charge/api-key/' + a.charge_token);
    const receipt = verifyCommerceCharge(response, a, {feeContractVerified: deps.feeContractVerified});
    if (receipt.status !== 'paid') return await transaction(deps.db, async db => {
      const current = await attemptBy(db, a.id, true);
      if (paid(current)) return current;
      return update(db, current, {state: receipt.status === 'open' ? 'open' : 'uncertain', last_checked_at: deps.now(), lease_until: 0}, deps.now());
    });
    const tx = await deps.rpc().getParsedTransaction(receipt.signature, {commitment: 'finalized', maxSupportedTransactionVersion: 0});
    if (!tx) return markUncertain(a, deps, null);
    if (!commerceTransferMatches(a, receipt, tx)) throw fail(409, 'Commerce settlement does not match the merchant’s native USDC receipt.', 'COMMERCE_VERIFICATION_FAILED');
    return await transaction(deps.db, async db => {
      const target = await get(db, SOLANA_TARGETS[a.target_type], a.target_id, true), current = await attemptBy(db, a.id, true);
      if (paid(current)) return current;
      targetMatches(current, target, true);
      const used = await get(db, 'SolanaPaymentReceipt', receipt.signature, true);
      if (used && used.reference !== 'commerce:' + a.id) throw fail(409, 'This settlement transaction already belongs to another checkout.', 'COMMERCE_VERIFICATION_FAILED');
      if (!used) await put(db, 'SolanaPaymentReceipt', {id: receipt.signature, reference: 'commerce:' + a.id, order_id: a.target_id, target_type: a.target_type});
      await put(db, SOLANA_TARGETS[a.target_type], {...target, status: a.target_type === 'invoice' ? 'paid' : a.target_type === 'online_order' ? 'confirmed' : 'completed', payment_status: 'paid', payment_method: 'card', payment_provider: 'moonpay_commerce', transaction_id: receipt.signature, paid_at: timestamp(deps.now()), payment_details: {provider: 'moonpay_commerce', checkout_id: a.id, charge_id: a.charge_id, transaction_id: receipt.transactionId, signature: receipt.signature, amount_usd: a.amount_cents / 100, settlement_currency: 'USDC', gross_raw: receipt.grossRaw, net_raw: receipt.netRaw, fee_raw: receipt.feeRaw, recipient: a.settlement_wallet, network: 'solana'}}, true);
      const settled = await update(db, current, {state: 'paid', signature: receipt.signature, transaction_id: receipt.transactionId, gross_raw: receipt.grossRaw, net_raw: receipt.netRaw, fee_raw: receipt.feeRaw, last_checked_at: deps.now()}, deps.now());
      await audit(db, {ip: null}, 'commerce.payment.verified', SOLANA_TARGETS[a.target_type], a.target_id, {checkout_id: a.id, signature: receipt.signature, amount_usd: a.amount_cents / 100, net_usdc_raw: receipt.netRaw});
      return settled;
    });
  } catch (error) { return markUncertain(a, deps, error); }
}
export async function getMoonPayCommerceCheckout(req, options = {}) {
  assertLiveCommerceRequest(req);
  const deps = dependencies(options), id = req.body?.checkout_id, token = req.body?.checkout_token;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw fail(404, 'Checkout not found');
  let a = await attemptBy(deps.db, id);
  if (!a || !/^[a-f0-9]{64}$/.test(a.token_hash) || !crypto.timingSafeEqual(Buffer.from(digest(token)), Buffer.from(a.token_hash))) throw fail(404, 'Checkout not found');
  if (['creating_paylink', 'creating_charge'].includes(a.state) && deps.now() > Number(a.lease_until || 0)) a = await markUncertain(a, deps, null);
  if (!paid(a) && a.charge_id && deps.now() - Number(a.last_checked_at || 0) >= 5000) a = await reconcileCommerceAttempt(a, deps);
  let allowCheckout = false;
  if (!paid(a)) {
    try {
      targetMatches(a, await get(deps.db, SOLANA_TARGETS[a.target_type], a.target_id));
      configMatches(a, await deps.configFor(a.merchant_id, {db: deps.db}));
      allowCheckout = true;
    } catch { /* A cancelled target or disabled merchant must not reissue a payable link. */ }
  }
  return publicAttempt(a, token, deps.now(), allowCheckout);
}
export async function getMoonPayCommerceReport(req, {db = pool} = {}) {
  const {id} = authorizeCommerceConfiguration(req);
  const [rows] = await db.query('SELECT record_json FROM moonpay_commerce_attempts WHERE merchant_id=? ORDER BY last_checked_at DESC LIMIT 100', [id]);
  const items = rows.map(row => {const a = parse(row.record_json); return {id: a.id, created_at: timestamp(a.created_at_ms), target_key: a.target_key, amount: a.amount_cents / 100, status: a.state, settlement_amount_usdc: a.net_raw ? Number(a.net_raw) / 1e6 : null, fee_usdc: a.fee_raw ? Number(a.fee_raw) / 1e6 : null, tx_signature: a.signature || null};});
  return {success: true, items, limit: 100, summary: {attempts: items.length, paid: items.filter(a => a.status === 'paid').length, amount_usd: items.filter(a => a.status === 'paid').reduce((sum, a) => sum + a.amount, 0), needs_reconciliation: items.filter(a => ['uncertain', 'review_required'].includes(a.status)).length}};
}
// A signed CREATED notification can wake one existing checkout. Only the
// stored attempt supplies merchant configuration, amount and provider URL.
export async function reconcileCommerceNotification(event, options = {}) {
  const paylink = event?.transactionObject?.paylinkId;
  if (event?.event !== 'CREATED' || !commerceId(paylink)
      || typeof event.chargeToken !== 'string' || !/^[a-f0-9-]{36}$/.test(event.chargeToken)) return;
  const deps = dependencies(options);
  const [[row]] = await deps.db.query(
    "SELECT record_json FROM moonpay_commerce_attempts WHERE paylink_id=? AND charge_id IS NOT NULL AND state<>'paid' LIMIT 1",
    [paylink],
  );
  if (!row) return;
  const attempt = parse(row.record_json);
  if (attempt?.paylink_id !== paylink || attempt.charge_token !== event.chargeToken) return;
  await reconcileCommerceAttempt(attempt, deps);
}

export async function reconcilePendingCommercePayments(options = {}) {
  const deps = dependencies(options), [rows] = await deps.db.query("SELECT record_json FROM moonpay_commerce_attempts WHERE charge_id IS NOT NULL AND state<>'paid' AND last_checked_at<? ORDER BY last_checked_at ASC LIMIT 10", [deps.now() - 15000]);
  for (const row of rows) await reconcileCommerceAttempt(parse(row.record_json), deps);
}
let worker;
export function startMoonPayCommerceReconciliation() {
  if (worker) return;
  let running = false;
  worker = setInterval(async () => {if (running) return; running = true; try {await Promise.allSettled([reconcilePendingCommercePayments(),import('./site-commerce-routes.js').then(m=>m.pollSitePayments())]);} catch { /* Retry read-only reconciliation; never log credentials or receipt bodies. */ } finally {running = false;}}, 30000);
  worker.unref();
}
