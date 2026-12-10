import {configuredNorthMainAgentId} from './north-agent-config.js';
import pool from './db.js';
import fs from 'node:fs';
import {audit, fail, get, parse, put, transaction} from './workflow-store.js';

const roots = new Set(['super_admin', 'root_admin']);
const idOK = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const eligible = a => a.status === 'active' && !a.is_demo && !a.demo_session_id && !a.is_deleted;
const nullable = value => value == null || value === '' ? null : String(value);
const northReason = 'This merchant already has North onboarding, account configuration or payment history. Reconcile its ambassador attribution with North before changing the assignment; the existing MID and residual attribution have been preserved.';
const resetReason = 'This merchant has only an unsubmitted internal North setup request. Confirm its reset to assign an ambassador, then restart North onboarding using that ambassador’s approved application profile.';

export function assignmentAdmin(req) {
  if (!req.user || req.user.status !== 'active') throw fail(401, 'Sign in with an active Super Admin account');
  const profile = parse(req.user.profile);
  if (!roots.has(req.user.role) || req.actor || req.merchantPreview || req.merchantContext || req.demoSession || req.user.is_impersonating || req.user.demo_session || profile.is_demo || profile.demo_session)
    throw fail(403, 'Super Admin permission is required outside demo and merchant sessions');
}

function validateBody(body, write = false) {
  const keys = write ? ['merchant_id', 'ambassador_id', 'version', 'reset_unsubmitted_north_request'] : ['merchant_id'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !keys.includes(key)) || !idOK(body.merchant_id))
    throw fail(400, 'A valid merchant ID is required');
  if (write && (!idOK(body.ambassador_id) || !Number.isSafeInteger(body.version) || body.version < 0))
    throw fail(400, 'Choose an ambassador and reload the current assignment before saving');
  if (Object.hasOwn(body, 'reset_unsubmitted_north_request') && typeof body.reset_unsubmitted_north_request !== 'boolean')
    throw fail(400, 'Explicit confirmation is required to reset the unsubmitted North request');
  return body;
}

function assignmentVersion(merchant) {
  const version = merchant.ambassador_assignment_version ?? 0;
  if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER)
    throw fail(409, 'The assignment version needs administrator reconciliation');
  return version;
}

// Legacy Dealer IDs are aliases of Ambassador records, never independent targets.
// Do not guess when stored IDs disagree or an alias matches multiple records.
export function currentAmbassador(merchant, ambassadors) {
  const values = [...new Set([merchant.ambassador_id, merchant.dealer_id].filter(value => value != null && value !== '').map(String))];
  if (!values.length) return {id:null, conflict:false};
  const matches = values.map(value => ambassadors.filter(a => a.id === value || a.legacy_dealer_id === value));
  if (matches.some(rows => rows.length !== 1) || matches.some(rows => rows[0].id !== matches[0][0].id)) return {id:null, conflict:true};
  return {id:matches[0][0].id, conflict:false};
}

function assignmentView(merchant, current) {
  return {ambassador_id:current.id, dealer_id:nullable(merchant.dealer_id), version:assignmentVersion(merchant)};
}

async function freshAdmin(req, db, lock = false) {
  assignmentAdmin(req);
  const [[user]] = await db.query('SELECT id,role,status,profile FROM users WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [req.user.id]);
  assignmentAdmin({...req,user});
}

async function ambassadors(db) {
  const [rows] = await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador'");
  return rows.map(row => ({...parse(row.record_json),id:row.id}));
}

function validMerchant(merchant) {
  if (!merchant || merchant.is_deleted || ['deleted','archived'].includes(merchant.status)) throw fail(404, 'Merchant not found');
  return merchant;
}

function boundConfig(config) {
  return !!(config && (config.merchant_mid || config.mid || config.checkout_id || config.checkoutId || config.profile_id || config.profileId || config.private_key_cipher || config.privateKey || config.enabled || config.certified || config.onboarding_url || config.onboardingUrl || config.approval_reference || config.approvalReference || ![undefined,null,'','not_started'].includes(config.onboarding_status ?? config.onboardingStatus)));
}

function legacyNorthConfig(merchantId) {
  // Check legacy file evidence even when a newer, empty database row exists.
  // Only binding presence is used; credentials are never returned or audited.
  try {
    const file = process.env.NORTH_CONFIG_FILE || new URL('../config/north-payments.json', import.meta.url);
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).merchants?.[merchantId] || null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw fail(503, 'Legacy North configuration could not be verified; assignment remains unchanged');
  }
}

function resettableInternalRequest(merchant, config) {
  const saved = merchant.north_referral_assignment;
  const allowed = ['ambassador_id','parent_agent_id','north_agent_id','provider_verified','recorded_at','appsubmit_source','appsubmit_url','manual_confirmation'];
  const empty = value => value === undefined || value === null || value === '';
  return !!(empty(merchant.ambassador_id) && empty(merchant.dealer_id) && saved && typeof saved === 'object' && !Array.isArray(saved)
    && Object.keys(saved).every(key => allowed.includes(key))
    && empty(saved.ambassador_id) && empty(saved.appsubmit_source) && empty(saved.appsubmit_url) && saved.manual_confirmation == null
    && [undefined,null,false].includes(saved.provider_verified)
    && (saved.recorded_at === undefined || typeof saved.recorded_at === 'string' && saved.recorded_at.length <= 50 && Number.isFinite(Date.parse(saved.recorded_at)))
    && typeof saved.parent_agent_id === 'string'
    && String(saved.parent_agent_id || '') === (configuredNorthMainAgentId())
    && saved.north_agent_id === saved.parent_agent_id
    && config && config.environment === 'sandbox' && [0,false].includes(config.enabled) && [0,false].includes(config.certified)
    && config.onboarding_status === 'requested'
    && ['merchant_mid','checkout_id','profile_id','private_key_cipher','approval_reference','onboarding_url'].every(key => empty(config[key]))
    && Number.isSafeInteger(config.version) && config.version >= 1 && config.version < 2147483647);
}

async function assignmentPolicy(db, merchant, current, legacyConfig, lock = false) {
  const blocked = reason => ({reason,resetRequired:false,locked:true});
  if (current.conflict) return blocked('The existing ambassador and legacy Dealer IDs conflict or cannot be resolved uniquely. Reconcile the existing referral before assigning another ambassador.');
  const suffix = lock ? ' FOR UPDATE' : '';
  const [[config]] = await db.query('SELECT merchant_mid,checkout_id,profile_id,private_key_cipher,enabled,certified,environment,onboarding_status,onboarding_url,approval_reference,requested_at,version FROM north_merchant_configs WHERE scope_key=?' + suffix, [merchant.id]);
  if (boundConfig(await legacyConfig(merchant.id))) return blocked(northReason);
  const [[application]] = await db.query('SELECT id FROM north_boarding_applications WHERE merchant_id=? LIMIT 1' + suffix, [merchant.id]);
  if (application) return blocked(northReason);
  const [[payment]] = await db.query('SELECT id FROM north_payment_attempts WHERE merchant_id=? LIMIT 1' + suffix, [merchant.id]);
  if (payment) return blocked(northReason);
  const [[cardApplication]] = await db.query('SELECT id FROM card_processing_applications WHERE merchant_id=? LIMIT 1' + suffix, [merchant.id]);
  if (cardApplication) return blocked('This merchant already has a payment-processing application with saved ambassador attribution. Reconcile that application before changing the assignment.');
  if (resettableInternalRequest(merchant, config)) return {reason:resetReason,resetRequired:true,locked:false,config};
  if (merchant.north_referral_assignment != null || boundConfig(config)) return blocked(northReason);
  return {reason:null,resetRequired:false,locked:false};
}

export function createMerchantAmbassadorAssignment({db=pool, legacyConfig=legacyNorthConfig} = {}) {
  async function read(req) {
    assignmentAdmin(req);
    const body = validateBody(req.body);
    return transaction(db, async conn => {
      await freshAdmin(req, conn);
      const merchant = validMerchant(await get(conn, 'Merchant', body.merchant_id));
      const records = await ambassadors(conn), current = currentAmbassador(merchant, records);
      const policy = await assignmentPolicy(conn, merchant, current, legacyConfig);
      return {success:true,assignment:assignmentView(merchant,current),ambassadors:records.filter(eligible).map(a => ({id:a.id,name:a.name || a.business_name || a.id,...(a.business_name ? {business_name:a.business_name} : {})})),locked:policy.locked,reason:policy.reason,can_reset_unsubmitted_north_request:policy.resetRequired};
    });
  }

  async function assign(req) {
    assignmentAdmin(req);
    const body = validateBody(req.body, true);
    return transaction(db, async conn => {
      await freshAdmin(req, conn, true);
      const merchant = validMerchant(await get(conn, 'Merchant', body.merchant_id, true));
      if (assignmentVersion(merchant) !== body.version) throw fail(409, 'The ambassador assignment changed. Reload it before saving.', 'MERCHANT_ASSIGNMENT_STALE');
      const target = await get(conn, 'Ambassador', body.ambassador_id, true);
      if (!target || !eligible(target)) throw fail(409, 'Choose an active, approved ambassador account', 'AMBASSADOR_NOT_ELIGIBLE');
      const records = await ambassadors(conn), current = currentAmbassador(merchant, records);
      if (currentAmbassador({ambassador_id:target.id}, records).id !== target.id) throw fail(409, 'This ambassador ID conflicts with a legacy Dealer alias. Reconcile the duplicate before assignment.', 'AMBASSADOR_NOT_ELIGIBLE');
      // Preserve exact legacy IDs and North snapshots for an idempotent request.
      if (!current.conflict && current.id === target.id) return {success:true,changed:false,assignment:assignmentView(merchant,current)};
      const policy = await assignmentPolicy(conn, merchant, current, legacyConfig, true);
      if (policy.locked) throw fail(409, policy.reason, 'MERCHANT_ASSIGNMENT_RECONCILIATION');
      if (policy.resetRequired && body.reset_unsubmitted_north_request !== true) throw fail(409, 'Confirm resetting the unsubmitted internal North request before assigning this ambassador.', 'NORTH_UNSUBMITTED_RESET_REQUIRED');
      if (!policy.resetRequired && body.reset_unsubmitted_north_request === true) throw fail(409, 'North setup changed. Reload the assignment before continuing.', 'MERCHANT_ASSIGNMENT_STALE');
      const before = {ambassador_id:nullable(merchant.ambassador_id),dealer_id:nullable(merchant.dealer_id),version:body.version};
      // Match wallet signup: both current relationship fields use Ambassador.id.
      // Historical signup referrals, commissions, applications and payouts stay immutable.
      const changes = {...merchant,ambassador_id:target.id,dealer_id:target.id,ambassador_assignment_version:body.version+1};
      if (policy.resetRequired) {
        await audit(conn, req, 'north.unsubmitted_onboarding.reset_for_assignment', 'Merchant', merchant.id, {
          prior_assignment:merchant.north_referral_assignment,
          prior_configuration:{environment:policy.config.environment,enabled:false,certified:false,onboarding_status:policy.config.onboarding_status,requested_at:policy.config.requested_at || null,version:policy.config.version},
          selected_ambassador_id:target.id,acknowledged:true,provider_request_sent:false
        });
        const [result] = await conn.query("UPDATE north_merchant_configs SET onboarding_status='not_started',onboarding_url=NULL,requested_at=NULL,version=version+1,updated_by=? WHERE scope_key=? AND version=?", [req.user.id,merchant.id,policy.config.version]);
        if (result.affectedRows !== 1) throw fail(409, 'North setup changed. Reload the assignment before continuing.', 'MERCHANT_ASSIGNMENT_STALE');
        delete changes.north_referral_assignment;
      }
      const updated = await put(conn, 'Merchant', changes, true);
      const assignment = assignmentView(updated, {id:target.id});
      await audit(conn, req, 'merchant.ambassador.assigned', 'Merchant', merchant.id, {before,after:assignment,historical_financial_records_changed:false});
      return {success:true,changed:true,assignment,...(policy.resetRequired ? {north_setup_reset:true,message:'Ambassador assigned. Restart North onboarding to use the selected ambassador’s approved application profile.'} : {})};
    });
  }
  return {read, assign};
}
