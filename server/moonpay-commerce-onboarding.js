import {platformChecks,signupStatus} from './moonpay-commerce-signup.js';
import {getCardGateways} from './card-gateways.js';
import {PublicKey} from '@solana/web3.js';
import pool from './db.js';
import {get, parse, fail, transaction, audit} from './workflow-store.js';
import {authorizeCommerceConfiguration, assertLiveCommerceRequest, loadCommerceConfig} from './moonpay-commerce-config.js';
import {commerceCredentials, commerceId} from './moonpay-commerce-api.js';

export const COMMERCE_SIGNUP_URL = 'https://moonpay.hel.io';
const claimConflict = () => fail(409, 'This Commerce account cannot be requested for this merchant. Contact your administrator.');
function allowedFields(body, names) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !names.includes(key))) throw fail(400, 'Unsupported Commerce onboarding field');
}
function requireActiveMerchant(merchant) {
  if (!merchant || merchant.status !== 'active' || merchant.is_demo === true) throw fail(409, 'An active live merchant account is required');
}
function requireAdmin(req) {
  assertLiveCommerceRequest(req);
  if (!req.user) throw fail(401, 'Sign-in required');
  if (!['root_admin', 'super_admin'].includes(req.user.role)) throw fail(403, 'Super Admin permission required');
}
function checkVersion(body, row) {
  if (!Number.isSafeInteger(body.version) || body.version !== Number(row?.version || 0)) throw fail(409, 'Onboarding details changed. Refresh before continuing.');
}
function validWallet(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return false;
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}
export async function loadCommerceOnboarding(id, db = pool, lock = false) {
  const [[row]] = await db.query('SELECT * FROM moonpay_commerce_onboarding WHERE merchant_id=?' + (lock ? ' FOR UPDATE' : ''), [id]);
  return row || null;
}
function verifiedBinding(row, config, env) {
  let credentials;
  try { credentials = commerceCredentials(env); } catch { return false; }
  return !!(row && config && config.company_id === row.company_id && config.settlement_wallet === row.settlement_wallet && config.verified_at && config.wallet_id && config.currency_id && config.credential_id === credentials.credentialId);
}
function publicOnboarding(id, row, config, env) {
  return {merchant_id: id, status: row?.status || 'draft', version: Number(row?.version || 0), company_id: row?.company_id || '', settlement_wallet: row?.settlement_wallet || '', review_note: row?.review_note || '', submitted_at: row?.submitted_at || null, reviewed_at: row?.reviewed_at || null, updated_at: row?.updated_at || null, connection_verified: verifiedBinding(row, config, env)};
}
export async function getMoonPayCommerceOnboarding(req, {db = pool, env = process.env} = {}) {
  const {id, admin} = authorizeCommerceConfiguration(req);
  allowedFields(req.body, ['merchant_id']);
  const merchant = await get(db, 'Merchant', id);
  requireActiveMerchant(merchant);
  const row = await loadCommerceOnboarding(id, db), config = await loadCommerceConfig(id, db);
  const signup=!admin&&!row&&!config?.company_id&&merchant.user_id===req.user.id
    ? await signupStatus(db,id,env) : {available:false};
  if(signup.available)signup.contact={company:merchant.business_name||'',name:req.user.name||'',email:req.user.email||''};
  return {success: true, signup, onboarding: publicOnboarding(id, row, config, env), signup_url: COMMERCE_SIGNUP_URL, can_review: admin, can_submit: !admin && req.user.role === 'merchant_owner'};
}
export async function submitMoonPayCommerceOnboarding(req, {db = pool, env = process.env} = {}) {
  const {id, admin} = authorizeCommerceConfiguration(req), body = req.body;
  if (admin || req.user.role !== 'merchant_owner') throw fail(403, 'The merchant owner must submit their own Commerce account.');
  allowedFields(body, ['merchant_id', 'version', 'company_id', 'settlement_wallet', 'controls_account']);
  if (!commerceId(body.company_id) || !validWallet(body.settlement_wallet)) throw fail(400, 'Enter your Commerce Merchant ID and valid Solana settlement wallet.');
  if (body.controls_account !== true) throw fail(400, 'Confirm that you control this business account and settlement wallet.');
  try {
    await transaction(db, async conn => {
      // Lock the merchant first, consistently with payment-configuration writes.
      requireActiveMerchant(await get(conn, 'Merchant', id, true));
      const old = await loadCommerceOnboarding(id, conn, true);
      checkVersion(body, old);
      const [configured] = await conn.query('SELECT merchant_id FROM moonpay_commerce_configs WHERE company_id=? AND merchant_id<>? LIMIT 1 FOR UPDATE', [body.company_id, id]);
      const [claimed] = await conn.query('SELECT merchant_id FROM moonpay_commerce_onboarding WHERE active_company_id=? AND merchant_id<>? LIMIT 1 FOR UPDATE', [body.company_id, id]);
      if (configured.length || claimed.length) throw claimConflict();
      // Never upsert here: a duplicate unique company claim must fail, not update
      // the row belonging to the merchant that already owns that claim.
      if (old) await conn.query(`UPDATE moonpay_commerce_onboarding SET company_id=?,active_company_id=?,settlement_wallet=?,status='submitted',submitted_by=?,submitted_at=UTC_TIMESTAMP(),review_note=NULL,reviewed_by=NULL,reviewed_at=NULL,version=version+1 WHERE merchant_id=?`, [body.company_id, body.company_id, body.settlement_wallet, req.user.id, id]);
      else await conn.query(`INSERT INTO moonpay_commerce_onboarding (merchant_id,company_id,active_company_id,settlement_wallet,status,submitted_by,submitted_at)
        VALUES (?,?,?,?,'submitted',?,UTC_TIMESTAMP())`, [id, body.company_id, body.company_id, body.settlement_wallet, req.user.id]);
      await audit(conn, req, 'commerce.onboarding.submitted', 'Merchant', id, {company_id: body.company_id, settlement_wallet: body.settlement_wallet, controls_account: true, payment_configuration_unchanged: true});
    });
  } catch (error) { if (error?.code === 'ER_DUP_ENTRY') throw claimConflict(); throw error; }
  return getMoonPayCommerceOnboarding({...req, body: {merchant_id: id}}, {db, env});
}
export async function getMoonPayCommerceOnboardingQueue(req, {db = pool, env=process.env} = {}) {
  requireAdmin(req);
  allowedFields(req.body, []);
  const [rows] = await db.query(`SELECT o.*,m.record_json AS merchant_json FROM moonpay_commerce_onboarding o
    JOIN entity_records m ON m.entity_name='Merchant' AND m.id=o.merchant_id
    WHERE JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.status'))='active'
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.is_demo')),'false') NOT IN ('true','1')
    ORDER BY CASE o.status WHEN 'submitted' THEN 0 WHEN 'changes_requested' THEN 1 ELSE 2 END,o.updated_at DESC LIMIT 251`);
  const eligible = rows.filter(row => {const merchant = parse(row.merchant_json); return merchant.status === 'active' && merchant.is_demo !== true;});
  const gateway=(await getCardGateways(db)).gateways.find(g=>g.id==='moonpay_commerce');
  const platform={...platformChecks(env),merchant_setup:gateway?.enabled===true};
  return {success: true, platform, signup_url: COMMERCE_SIGNUP_URL, has_more: rows.length > 250, requests: eligible.slice(0, 250).map(row => ({...publicOnboarding(row.merchant_id, row, null, {}), merchant_name: String(parse(row.merchant_json).business_name || row.merchant_id)}))};
}
export async function reviewMoonPayCommerceOnboarding(req, {db = pool, env = process.env} = {}) {
  const {id, admin} = authorizeCommerceConfiguration(req), body = req.body;
  if (!admin) throw fail(403, 'Super Admin permission required');
  allowedFields(body, ['merchant_id', 'version', 'decision', 'review_note', 'identity_confirmed']);
  if (!['changes_requested', 'linked'].includes(body.decision)) throw fail(400, 'Choose a valid onboarding review decision');
  if (body.review_note !== undefined && (typeof body.review_note !== 'string' || body.review_note.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body.review_note))) throw fail(400, 'Review notes must contain at most 1,000 characters.');
  const note = (body.review_note || '').trim();
  if (body.decision === 'changes_requested' && !note) throw fail(400, 'Explain which merchant details need correction.');
  if (body.decision === 'linked' && body.identity_confirmed !== true) throw fail(400, 'Confirm the merchant identity and provider-authorized account link.');
  await transaction(db, async conn => {
    requireActiveMerchant(await get(conn, 'Merchant', id, true));
    const row = await loadCommerceOnboarding(id, conn, true);
    if (!row) throw fail(409, 'The merchant owner must submit an onboarding request first.');
    checkVersion(body, row);
    if (body.decision === 'linked') {
      if (row.status !== 'submitted') throw fail(409, 'Only a submitted merchant request can be marked linked.');
      const config = await loadCommerceConfig(id, conn, true);
      if (!verifiedBinding(row, config, env)) throw fail(409, 'Attach and verify this exact Commerce company and settlement wallet before marking the request linked.');
    }
    await conn.query('UPDATE moonpay_commerce_onboarding SET status=?,active_company_id=?,review_note=?,reviewed_by=?,reviewed_at=UTC_TIMESTAMP(),version=version+1 WHERE merchant_id=?', [body.decision, body.decision === 'linked' ? row.company_id : null, note || null, req.user.id, id]);
    await audit(conn, req, 'commerce.onboarding.reviewed', 'Merchant', id, {decision: body.decision, company_id: row.company_id, identity_confirmed: body.decision === 'linked', payment_configuration_unchanged: true});
  });
  return getMoonPayCommerceOnboarding({...req, body: {merchant_id: id}}, {db, env});
}
