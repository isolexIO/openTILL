import {assertCommerceChip, hasCommerceChip} from './moonpay-commerce-chip.js';
import {merchantCurrency} from '../shared/currency.js';
import {assertInternationalStripeMerchant} from '../shared/stripe-merchant-policy.js';
import {PublicKey} from '@solana/web3.js';
import pool from './db.js';
import {requireCardGateway,getCardGateways} from './card-gateways.js';
import {get, parse, fail, transaction, audit} from './workflow-store.js';
import {commerceCredentials, commerceId, nativeUSDC, callCommerceApi} from './moonpay-commerce-api.js';

export function assertLiveCommerceRequest(req) {
  if (req.actor || req.merchantPreview || req.merchantContext || req.demoSession || req.user?.is_impersonating || req.user?.demo_session) throw fail(403, 'Exit merchant preview or demo before using live Commerce payments.');
}
export function authorizeCommerceConfiguration(req) {
  assertLiveCommerceRequest(req);
  if (!req.user) throw fail(401, 'Sign-in required');
  const id = req.body?.merchant_id;
  if (typeof id !== 'string' || !/^[-\w]{1,100}$/.test(id)) throw fail(400, 'Valid merchant ID required');
  const profile = parse(req.user.profile), own = req.user.merchant_id || profile.merchant_id || profile.merchantId;
  const admin = ['root_admin', 'super_admin'].includes(req.user.role);
  if (!admin && !(req.user.role === 'merchant_owner' && own === id)) throw fail(403, 'Merchant owner or Super Admin permission required');
  return {id, admin};
}
export async function initializeMoonPayCommerceConfig(db = pool) {
  await db.query(`CREATE TABLE IF NOT EXISTS moonpay_commerce_configs (
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    company_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    settlement_wallet VARCHAR(44) CHARACTER SET ascii COLLATE ascii_bin NULL,
    wallet_id CHAR(24) NULL,currency_id CHAR(24) NULL,credential_id CHAR(64) NULL,
    card_payments_approved BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,preferred_card_provider VARCHAR(30) NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,verified_at DATETIME NULL,updated_by CHAR(36) NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS moonpay_commerce_signups (
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    requested_by CHAR(36) NOT NULL,company_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS moonpay_commerce_onboarding (
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    company_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    active_company_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    settlement_wallet VARCHAR(44) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status ENUM('submitted','changes_requested','linked') NOT NULL DEFAULT 'submitted',
    version INT UNSIGNED NOT NULL DEFAULT 1,submitted_by CHAR(36) NOT NULL,
    submitted_at DATETIME NOT NULL,review_note VARCHAR(1000) NULL,reviewed_by CHAR(36) NULL,reviewed_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export async function loadCommerceConfig(id, db = pool, lock = false) {
  const [[row]] = await db.query('SELECT * FROM moonpay_commerce_configs WHERE merchant_id=?' + (lock ? ' FOR UPDATE' : ''), [id]);
  return row || null;
}
function credentialsOrNull(env) { try { return commerceCredentials(env); } catch { return null; } }
export function commerceReadiness(merchant, row, env = process.env) {
  const credentials = credentialsOrNull(env);
  const reason = !merchant || merchant.status !== 'active' || merchant.is_demo === true ? 'merchant_unavailable'
    : merchantCurrency(merchant)!=='USD' ? 'unsupported_catalog_currency'
    : !credentials ? 'platform_credentials_or_approval_required'
    : !row?.company_id || !row?.settlement_wallet ? 'merchant_connection_required'
    : !row.verified_at || !row.wallet_id || !row.currency_id || row.credential_id !== credentials.credentialId ? 'verify_connection'
    : !row.card_payments_approved ? 'merchant_card_approval_required'
    : env.MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED !== 'true' ? 'settlement_contract_confirmation_required'
    : env.MOONPAY_COMMERCE_ENABLED !== 'true' ? 'platform_disabled'
    : !row.enabled ? 'merchant_disabled' : null;
  return {success: true, provider: 'moonpay_commerce', ready: !reason, reason, environment: 'live', currency: 'USD', settlement_currency: 'USDC', network: 'solana', preferred_card_provider: row?.preferred_card_provider || null, enabled: !!row?.enabled, onboarding_url: 'https://moonpay.hel.io', card_payments_approved: !!row?.card_payments_approved};
}
export async function getMoonPayCommerceReadiness(id, {db = pool, env = process.env, ownership} = {}) {
  if (typeof id !== 'string' || !/^[-\w]{1,100}$/.test(id)) throw fail(400, 'Valid merchant ID required');
  const merchant=await get(db, 'Merchant', id), row=await loadCommerceConfig(id, db);
  const status=commerceReadiness(merchant,row,env);
  const enabled=(await getCardGateways(db)).gateways.find(g=>g.id==='moonpay_commerce')?.enabled===true;
  const chip_active=!!(row && merchant?.status==='active' && !merchant.is_demo && await hasCommerceChip(id,db,{ownership}));
  const reason=!enabled?'gateway_disabled':!chip_active && (status.ready || status.reason==='merchant_disabled')
    ? 'activate_moonpay_commerce_chip' : status.reason;
  return {...status,chip_active,ready:!reason,reason};
}
export async function requireMoonPayCommerceConfig(id, {db = pool, env = process.env, existing = false, lock = false, ownership} = {}) {
  const merchant = await get(db, 'Merchant', id), row = await loadCommerceConfig(id, db, lock), credentials = commerceCredentials(env);
  if (!row?.company_id || !row.wallet_id || !row.currency_id || !row.settlement_wallet || row.credential_id !== credentials.credentialId) throw fail(409, 'Verify the merchantâ€™s linked Commerce receiving account.');
  if (!existing && !commerceReadiness(merchant, row, env).ready) throw fail(409, 'This merchantâ€™s Commerce card checkout is not ready.');
  if (!existing) {
    await requireCardGateway('moonpay_commerce',db);
    await assertCommerceChip(id,db,{ownership});
  }
  return {...credentials, merchantId: id, companyId: row.company_id, walletId: row.wallet_id, currencyId: row.currency_id, settlementWallet: row.settlement_wallet, currency: 'USDC', version: Number(row.version)};
}
function publicConfiguration(row, admin, env) {
  return {merchant_id: row?.merchant_id || null, company_id: row?.company_id || '', settlement_wallet: row?.settlement_wallet || '', enabled: !!row?.enabled, preferred_card_provider: row?.preferred_card_provider || null, card_payments_approved: !!row?.card_payments_approved, verified_at: row?.verified_at || null, version: Number(row?.version || 0), environment: 'live', can_manage_company: admin, has_platform_credentials: !!credentialsOrNull(env)};
}
export async function getMoonPayCommerceConfiguration(req, {db = pool, env = process.env} = {}) {
  const {id, admin} = authorizeCommerceConfiguration(req), merchant = await get(db, 'Merchant', id);
  if (!merchant || merchant.is_demo === true) throw fail(409, 'A live merchant account is required');
  const row = await loadCommerceConfig(id, db);
  return {success: true, configuration: {...publicConfiguration(row, admin, env), merchant_id: id}, status: await getMoonPayCommerceReadiness(id,{db,env})};
}
export function validateCommerceConfiguration(body, old, admin) {
  const allowed = new Set(['merchant_id', 'version', 'enabled', 'preferred_card_provider', ...(admin ? ['company_id', 'settlement_wallet', 'card_payments_approved'] : [])]);
  if (!body || Array.isArray(body) || Object.keys(body).some(key => !allowed.has(key))) throw fail(400, 'Unsupported Commerce configuration field');
  if (!Number.isSafeInteger(body.version) || body.version !== Number(old?.version || 0)) throw fail(409, 'Commerce settings changed. Reload before saving.');
  if (typeof body.enabled !== 'boolean' || ![null, 'moonpay_commerce', 'paypal', 'north', 'stripe'].includes(body.preferred_card_provider)) throw fail(400, 'Choose a valid checkout preference and activation status');
  const company = body.company_id ?? old?.company_id ?? null, wallet = body.settlement_wallet ?? old?.settlement_wallet ?? null;
  if (company && !commerceId(company)) throw fail(400, 'Enter the provider Company ID');
  if (wallet) { try { if (new PublicKey(wallet).toBase58() !== wallet) throw Error(); } catch { throw fail(400, 'Enter a valid Solana USDC receiving wallet'); } }
  if (body.card_payments_approved !== undefined && typeof body.card_payments_approved !== 'boolean') throw fail(400, 'Invalid card approval status');
  const changed = company !== (old?.company_id || null) || wallet !== (old?.settlement_wallet || null);
  // Approval belongs to the exact provider account and destination. Always
  // clear it on rebinding, including stale checked boxes submitted by an admin.
  // A later save after verification records a fresh approval for this binding.
  const approved = changed ? false : body.card_payments_approved ?? !!old?.card_payments_approved;
  if (body.enabled && (changed || !old?.verified_at || !approved)) throw fail(409, 'Save the disabled connection, verify it, and record provider card approval before enabling.');
  return {company, wallet, changed, approved, enabled: body.enabled, preferred: body.preferred_card_provider};
}
async function requireLinkedCommerce(db,id,company,wallet) {
  const [[review]]=await db.query('SELECT * FROM moonpay_commerce_onboarding WHERE merchant_id=? FOR UPDATE',[id]);
  if (review?.status!=='linked'||review.company_id!==company||review.settlement_wallet!==wallet||review.active_company_id!==company)
    throw fail(409,'Complete the connection review for this exact Commerce account and receiving wallet before enabling payments.');
}

// Account setup is free. Check prerequisites before both quoting and accepting a signed subscription.
export async function requireCommerceChipEligibility(db,merchant,env=process.env) {
  await requireCardGateway('moonpay_commerce',db);
  const row=await loadCommerceConfig(merchant.id,db,true);
  if (!commerceReadiness(merchant,row && {...row, enabled:true},env).ready)
    throw fail(409,'Complete MoonPay Commerce setup and wait for platform and merchant approval before purchasing this Chip.');
  await requireLinkedCommerce(db,merchant.id,row.company_id,row.settlement_wallet);
}

export async function saveMoonPayCommerceConfiguration(req, {db = pool, env = process.env, ownership} = {}) {
  const {id, admin} = authorizeCommerceConfiguration(req);
  try { await transaction(db, async conn => {
    const merchant = await get(conn, 'Merchant', id, true), old = await loadCommerceConfig(id, conn, true);
    if (!merchant || merchant.status !== 'active' || merchant.is_demo === true) throw fail(409, 'An active live merchant is required');
    const next = validateCommerceConfiguration(req.body, old, admin);
    if(next.preferred==='stripe')assertInternationalStripeMerchant(merchant);
    if (next.changed) {
      const [pending] = await conn.query("SELECT id FROM moonpay_commerce_attempts WHERE merchant_id=? AND state<>'paid' LIMIT 1", [id]);
      if (pending.length) throw fail(409, 'Reconcile existing Commerce payments before replacing the receiving account.');
    }
    if (next.enabled) {
      await requireLinkedCommerce(conn,id,next.company,next.wallet);
      await requireCardGateway('moonpay_commerce',conn);
      await assertCommerceChip(id,conn,{ownership});
    }
    if (next.enabled && !commerceReadiness(merchant, {...old, enabled: true, card_payments_approved: next.approved}, env).ready) throw fail(409, 'Platform and merchant approvals must be complete before enabling.');
    // company_id is also UNIQUE. An upsert could update a different merchant's
    // row on that collision, so mutations must always target the authorized ID.
    if (old) await conn.query(`UPDATE moonpay_commerce_configs SET company_id=?,settlement_wallet=?,enabled=?,preferred_card_provider=?,card_payments_approved=?,updated_by=?,version=version+1,verified_at=IF(?,NULL,verified_at),wallet_id=IF(?,NULL,wallet_id),currency_id=IF(?,NULL,currency_id) WHERE merchant_id=?`, [next.company, next.wallet, next.enabled, next.preferred, next.approved, req.user.id, next.changed, next.changed, next.changed, id]);
    else await conn.query('INSERT INTO moonpay_commerce_configs (merchant_id,company_id,settlement_wallet,enabled,preferred_card_provider,card_payments_approved,updated_by) VALUES (?,?,?,?,?,?,?)', [id, next.company, next.wallet, next.enabled, next.preferred, next.approved, req.user.id]);
    await audit(conn, req, 'commerce.configuration.saved', 'Merchant', id, {binding_changed: next.changed, enabled: next.enabled, preferred_card_provider: next.preferred, card_payments_approved: next.approved});
  }); } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') throw fail(409, 'This Commerce company cannot be attached to this merchant. Review its existing account connection.');
    throw error;
  }
  return getMoonPayCommerceConfiguration(req, {db, env});
}
export async function testMoonPayCommerceConfiguration(req, {db = pool, env = process.env, api = callCommerceApi} = {}) {
  const {id} = authorizeCommerceConfiguration(req), row = await loadCommerceConfig(id, db);
  if (!row?.company_id || !row.settlement_wallet) throw fail(409, 'Super Admin must attach your provider Company ID and receiving wallet first.');
  const credentials = commerceCredentials(env), config = {...credentials, companyId: row.company_id};
  const wallets = await api(config, '/wallet/all'), currencies = await api(config, '/currency/all');
  const matches = Array.isArray(wallets) ? wallets.filter(w => commerceId(w.id) && w.publicKey === row.settlement_wallet && w.blockchainEngineType === 'SOL' && ['CONNECTED', 'PAYOUT'].includes(w.walletCategory)) : [];
  const coins = Array.isArray(currencies) ? currencies.filter(c => commerceId(c.id) && nativeUSDC(c) && c.features?.includes('PAYMENT_PRICING') && c.features?.includes('PAYMENT_RECIPIENT')) : [];
  if (matches.length !== 1 || coins.length !== 1) throw fail(409, 'The provider must confirm exactly one linked Solana wallet and native USDC currency.');
  await transaction(db, async conn => {
    const current = await loadCommerceConfig(id, conn, true);
    if (Number(current?.version) !== Number(row.version)) throw fail(409, 'Connection changed during verification. Test the current settings.');
    await conn.query('UPDATE moonpay_commerce_configs SET wallet_id=?,currency_id=?,credential_id=?,verified_at=UTC_TIMESTAMP(),version=version+1 WHERE merchant_id=?', [matches[0].id, coins[0].id, credentials.credentialId, id]);
    await audit(conn, req, 'commerce.connection.verified', 'Merchant', id, {company_id: row.company_id, wallet: row.settlement_wallet, card_approval_unchanged: true});
  });
  return getMoonPayCommerceConfiguration(req, {db, env});
}
