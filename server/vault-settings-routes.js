import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { effectiveStakingRecord, retiredStakingFields, retiredStakingMessage } from './staking-retirement.js';

const router = Router();
const entity = 'DUCVaultSettings';
const allowed = new Set([
  'vault_enabled', 'reward_percentage', 'minimum_claim_threshold',
  'jupiter_referral_code',
  'duc_mint_address', 'token_symbol', 'auto_calculate_rewards',
  'cc_reward_rate', 'min_reward_amount',
  'central_vault_wallet', 'network', 'referral_reward_rate',
  'min_referral_reward'
]);
const booleans = new Set(['vault_enabled', 'auto_calculate_rewards']);
const nonnegative = new Set([
  'reward_percentage', 'minimum_claim_threshold',
  'cc_reward_rate', 'min_reward_amount',
  'referral_reward_rate', 'min_referral_reward'
]);
const fractions = new Set(['cc_reward_rate', 'referral_reward_rate']);
const walletFields = new Set(['duc_mint_address', 'central_vault_wallet']);
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const isGlobal = record => record?.merchant_id == null;

export function validateVaultSettings(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('settings_data must be an object');
  const clean = {};
  for (const [key, value] of Object.entries(data)) {
    if (retiredStakingFields.has(key)) throw Object.assign(new Error(retiredStakingMessage), {status:410});
    if (!allowed.has(key)) throw new Error(`Unsupported setting: ${key}`);
    if (booleans.has(key)) {
      if (typeof value !== 'boolean') throw new Error(`${key} must be boolean`);
    } else if (nonnegative.has(key)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${key} must be a nonnegative number`);
      if (fractions.has(key) && value > 1) throw new Error(`${key} must be a fraction between 0 and 1`);
      if (key === 'reward_percentage' && value > 100) throw new Error(`${key} must be between 0 and 100`);
    } else if (typeof value !== 'string' || value.length > 255) {
      throw new Error(`${key} must be a string of at most 255 characters`);
    }
    if (walletFields.has(key) && value !== '' && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) {
      throw new Error(`${key} must be a Solana base58 public key`);
    }
    if (key === 'network' && !['mainnet-beta', 'devnet', 'testnet'].includes(value)) throw new Error('Unsupported network');
    clean[key] = value;
  }
  return clean;
}

router.post('/api/functions/updateVaultSettings', requireAuth, async (req, res, next) => {
  const action = req.body?.action;
  if (action !== 'get' && action !== 'create' && action !== 'update') {
    return res.status(400).json({ success: false, error: 'Invalid action' });
  }
  // All settings include operational wallet and reward configuration.
  // Do not expose them through an unauthenticated endpoint.
  if (!['super_admin', 'root_admin', 'admin'].includes(req.user?.role)) {
    return res.status(403).json({ success: false, error: 'Administrator permission required' });
  }
  let conn;
  try {
    conn = await pool.getConnection();
    if (action !== 'get') await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT id, record_json FROM entity_records WHERE entity_name=? ${action === 'get' ? '' : 'FOR UPDATE'}`,
      [entity]
    );
    const globals = rows.map(row => ({ id: row.id, record: parse(row.record_json) })).filter(row => isGlobal(row.record));
    if (globals.length > 1) {
      if (action !== 'get') await conn.rollback();
      return res.status(409).json({ success: false, error: 'Multiple global Vault settings records exist; reconcile before changing settings' });
    }
    const existing = globals[0];
    if (action === 'get') return res.json({ success: true, settings: existing ? effectiveStakingRecord(entity, existing.record) : null });

    let changes;
    try { changes = validateVaultSettings(req.body?.settings_data); }
    catch (error) {
      await conn.rollback();
      return res.status(error.status || 400).json({ success: false, error: error.message });
    }
    if (action === 'create' && existing) {
      await conn.rollback();
      return res.status(409).json({ success: false, error: 'Global Vault settings already exist; use update' });
    }
    if (action === 'update' && !existing) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Global Vault settings not found; use create' });
    }
    if (action === 'update' && req.body.settings_id && String(req.body.settings_id) !== existing.id) {
      await conn.rollback();
      return res.status(409).json({ success: false, error: 'Vault settings ID mismatch' });
    }
    const now = new Date().toISOString();
    const id = existing?.id || randomUUID();
    const updated = {
      ...effectiveStakingRecord(entity, existing?.record || {}), ...changes, id, merchant_id: null,
      created_date: existing?.record?.created_date || now, updated_date: now
    };
    if (existing) {
      await conn.query('UPDATE entity_records SET record_json=? WHERE entity_name=? AND id=?', [JSON.stringify(updated), entity, id]);
    } else {
      await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', [entity, id, JSON.stringify(updated)]);
    }
    await conn.query(
      'INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
      [req.user.id, `vault.settings.${action}`, entity, id, req.ip, JSON.stringify({ before: existing?.record || null, after: updated })]
    );
    await conn.commit();
    return res.json({ success: true, settings: updated });
  } catch (error) {
    if (conn && action !== 'get') { try { await conn.rollback(); } catch {} }
    next(error);
  } finally {
    conn?.release();
  }
});

export default router;
