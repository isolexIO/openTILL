import {Router} from 'express';
import {isIP} from 'node:net';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit, fail, parse, route, throttle, transaction} from './workflow-store.js';
import {retiredStakingMessage} from './staking-retirement.js';

const entity = 'StakingProviderSettings', id = 'third-party-draft';
const editable = ['provider_name', 'website_url', 'documentation_url', 'api_base_url', 'credential_reference'];
const roots = new Set(['super_admin','root_admin']);
function visible(record = {}) {
  return {...Object.fromEntries(editable.map(key => [key, typeof record[key] === 'string' ? record[key] : ''])),
    version:Number(record.version || 0), updated_at:record.updated_at || null,
    status:'draft', enabled:false, pos_stake_required:false, native_staking_retired:true};
}
export function validateStakingProviderDraft(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'A provider draft is required');
  if (Object.keys(input).some(key => !editable.includes(key) && key !== 'expected_version')) throw fail(400, 'Only provider draft fields may be saved; activation and credentials are not accepted');
  if (!Number.isSafeInteger(input.expected_version) || input.expected_version < 0) throw fail(400, 'The current draft version is required');
  const clean = {};
  for (const key of editable) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw fail(400, 'Provider fields must be plain text');
    clean[key] = value.trim();
    if (clean[key].length > (key === 'provider_name' ? 120 : key === 'credential_reference' ? 88 : 2048)) throw fail(400, 'Provider field is too long');
  }
  if (!clean.provider_name && editable.slice(1).some(key => clean[key])) throw fail(400, 'Enter a provider name');
  for (const key of ['website_url','documentation_url','api_base_url']) {
    if (!clean[key]) continue;
    let url; try { url = new URL(clean[key]); } catch { throw fail(400, 'Use a public HTTPS provider URL'); }
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port || isIP(host) || host.startsWith('[') ||
        !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) || /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(host)) {
      throw fail(400, 'Use a public HTTPS URL without credentials, query strings, fragments, ports or local addresses');
    }
    clean[key] = url.href;
  }
  if (clean.credential_reference && !/^(?:EXTERNAL_PROVIDER_|STAKING_)[A-Z0-9_]{1,80}$/.test(clean.credential_reference)) throw fail(400, 'Enter only an EXTERNAL_PROVIDER_ environment variable name, never its secret value');
  return clean;
}
export async function requireStakingAdministrator(db, req, lock = false) {
  const p = parse(req.user?.profile);
  if (!roots.has(req.user?.role) || req.actor || req.merchantPreview || req.merchantContext || req.demoSession || req.user?.is_impersonating || req.user?.demo_session || p.is_demo || p.demo_session_id) throw fail(403, 'Use an active, non-preview Super Admin account');
  const [[user]] = await db.query('SELECT id,role,status,profile FROM users WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [req.user.id]);
  const profile = parse(user?.profile);
  if (!user || user.status !== 'active' || !roots.has(user.role) || user.role !== req.user.role || profile.is_demo || profile.demo_session_id) throw fail(403, 'Active Super Admin permission required');
}

const router = Router(), prefix = '/api/staking-provider/admin';
router.all(['/api/functions/stakeDUC','/api/functions/unstakeDUC','/api/functions/claimStakingRewards'], requireAuth, (_req,res) =>
  res.status(410).json({success:false, code:'STAKING_RETIRED', error:retiredStakingMessage}));
router.use(prefix, requireAuth, throttle(30));
router.get(prefix, route(async req => {
  await requireStakingAdministrator(pool, req);
  const [[row]] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=?', [entity,id]);
  return {success:true,config:visible(row ? parse(row.record_json) : {})};
}));
router.put(prefix, route(async req => {
  const clean = validateStakingProviderDraft(req.body);
  return transaction(pool, async db => {
    await requireStakingAdministrator(db, req, true);
    // Unique entity/id serializes the first save as well as subsequent edits.
    await db.query('INSERT IGNORE INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', [entity,id,JSON.stringify({version:0})]);
    const [[row]] = await db.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE', [entity,id]);
    const before = visible(parse(row.record_json));
    if (before.version !== req.body.expected_version) throw fail(409, 'The provider draft changed. Reload before saving');
    const config = visible({...clean,version:before.version + 1,updated_at:new Date().toISOString()});
    await db.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?', [JSON.stringify(config),entity,id]);
    await audit(db,req,'staking.provider.draft_saved',entity,id,{before,after:config});
    return {success:true,config};
  });
}));
export default router;
