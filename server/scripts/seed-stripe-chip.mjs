// Explicit, operator-run deployment seed. Importing this module never connects to
// a database. This creates catalog availability, not payment readiness or licenses.
import {randomUUID, createHash} from 'node:crypto';
import {open, mkdir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {chipTerms} from '../../shared/chip-policy.js';
import {PAYMENT_GATEWAYS} from '../../shared/card-gateway-policy.js';

export const SEED_ID = 'opentill-pay-monthly-chip-v3';
export const CHIP_ID = 'stripe_payments';
export const LEGACY_CHIP_ID = 'opentill-feature-chain_link';
const LOCK_NAME = 'opentill:stripe-international-chip-seed';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const fail = message => Object.assign(new Error(message), {safeToPrint: true});

export function newStripeChip(now = new Date().toISOString()) {
  const chip = {
    id: CHIP_ID,
    name: 'openTILL PAY',
    short_description: 'Card payments for eligible businesses in the United States and other supported countries.',
    long_description: 'openTILL PAY connects an eligible Stripe account in the US or another supported country for online payments and compatible internet-connected Stripe Terminal readers. The Chip subscription costs $25 USD per month, paid in DUC at the checkout quote. Purchase and renewal require wallet approval; Solana network fees apply. Its verified NFT is delivered to the merchant’s SMPF wallet. Subscribing does not approve a Stripe account or enable payments by itself. Super Admin gateway availability, country eligibility, Stripe approval, configured credentials, supported currency and a compatible reader for in-person payments are still required. Stripe processing fees and hardware costs are separate. Stripe determines account, country and reader eligibility.',
    category: 'payments',
    image_url: '/chips/stripe_payments.svg',
    billing_type: 'RECURRING',
    price_usd: '25',
    recurring_price_usd: '25',
    pricing_currency: 'USD',
    interval: 'MONTH',
    require_chip_nft: true,
    feature_flags: ['stripe_payments'],
    is_active: true,
    status: 'PUBLISHED',
    mints_count: 0,
    max_per_wallet: 1,
    featured: false,
    created_date: now,
    updated_date: now,
    deployment_seed: SEED_ID,
  };
  chipTerms(chip);
  return chip;
}

// Read all Chips under a catalog-range lock. A differently named existing Stripe
// Chip must be preserved, and concurrent creation must not produce a duplicate.
export function stripeSeedPlan(rows, gateway, now = new Date().toISOString()) {
  const candidates = rows.map(row => ({...parse(row.record_json), id: row.id})).filter(chip =>
    [chip.id, chip.name, chip.slug, JSON.stringify(chip.feature_flags), JSON.stringify(chip.features)]
      .some(value => /stripe|openTILL\s+PAY/i.test(String(value || ''))));
  if (candidates.length > 1) throw fail('Multiple existing Stripe Chips need administrator review; nothing was changed.');
  const existing = candidates[0] || null;
  // Only the explicitly approved, unused legacy draft may change feature identity.
  // Its ledger/install history is checked under locks before this plan can apply.
  const migrate = !!existing && existing.id === LEGACY_CHIP_ID && /^opentill pay$/i.test(existing.name || '') && existing.status === 'DRAFT' && existing.is_active === false && existing.billing_type === 'ONE_TIME' && Number(existing.price_usd) === 1 && !existing.merchant_id && Number(existing.mints_count || 0) === 0 && Array.isArray(existing.feature_flags) && existing.feature_flags.length === 1 && existing.feature_flags[0] === 'chain_link';
  if (gateway && (!Number.isSafeInteger(Number(gateway.version)) || Number(gateway.version) < 0 || ![0, 1].includes(Number(gateway.enabled)))) {
    throw fail('Unexpected Stripe availability row; nothing was changed.');
  }
  return {
    chip_action: migrate ? 'migrated_unused_draft' : existing ? 'preserved' : 'created',
    chip_id: existing?.id || CHIP_ID,
    chip: migrate ? {...newStripeChip(now),id:existing.id,created_date:existing.created_date || now} : existing ? null : newStripeChip(now),
    previous_chip: migrate ? rows.find(row=>row.id===existing.id) : null,
    gateway_action: !gateway ? 'created' : Number(gateway.enabled) === 1 ? 'unchanged' : 'enabled',
    gateway_version: gateway ? Number(gateway.version) + (Number(gateway.enabled) === 1 ? 0 : 1) : 0,
    existing_billing_type: existing?.billing_type || null,
    existing_terms_need_review: !!existing && !migrate && (existing.name !== 'openTILL PAY' || existing.billing_type !== 'RECURRING' || Number(existing.recurring_price_usd) !== 25 || !['MONTH','MONTHLY'].includes(existing.interval) || existing.pricing_currency !== 'USD'),
  };
}

export async function writeStripeSeedBackup(directory, payload) {
  if (!path.isAbsolute(directory || '')) throw fail('Use an absolute backup directory outside the application directory.');
  const appRoot = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  await mkdir(directory, {recursive: true, mode: 0o700});
  const destination = await realpath(directory);
  const relative = path.relative(appRoot, destination);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw fail('Backups must be outside the application directory and its public assets.');
  }
  const filename = `stripe-chip-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.json`;
  const backupPath = path.join(destination, filename);
  const contents = JSON.stringify(payload, null, 2) + '\n';
  const file = await open(backupPath, 'wx', 0o600);
  try { await file.writeFile(contents, 'utf8'); await file.sync(); } finally { await file.close(); }
  // On the production Linux VPS, persist the directory entry before DB writes.
  if (process.platform !== 'win32') {
    const dir = await open(destination, 'r');
    try { await dir.sync(); } finally { await dir.close(); }
  }
  return {path: backupPath, sha256: createHash('sha256').update(contents).digest('hex')};
}

export async function runStripeChipSeed(db, {apply = false, actorId = null, backupWriter, now = new Date().toISOString()} = {}) {
  if (!PAYMENT_GATEWAYS.some(gateway => gateway.id === 'stripe')) throw fail('Deploy the Stripe gateway code before running this seed.');
  if (apply && (!uuid.test(actorId || '') || typeof backupWriter !== 'function')) throw fail('Apply requires an active Super Admin actor ID and a backup writer.');
  let locked = false, begun = false;
  try {
    const [[lock]] = await db.query('SELECT GET_LOCK(?, 10) AS acquired', [LOCK_NAME]);
    if (Number(lock?.acquired) !== 1) throw fail('Another Stripe seed is running; nothing was changed.');
    locked = true;
    await db.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    await db.beginTransaction(); begun = true;
    if (apply) {
      const [[actor]] = await db.query('SELECT id,role,status FROM users WHERE id=? FOR UPDATE', [actorId]);
      if (!actor || actor.status !== 'active' || !['root_admin', 'super_admin'].includes(actor.role)) throw fail('Apply requires an active Super Admin actor; nothing was changed.');
    }
    const [rows] = await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip' ORDER BY id FOR UPDATE");
    const [[gateway]] = await db.query("SELECT provider,enabled,version,updated_by,updated_at FROM card_gateway_availability WHERE provider='stripe' FOR UPDATE");
    const plan = stripeSeedPlan(rows, gateway, now);
    if (plan.chip_action === 'migrated_unused_draft') {
      const [purchases] = await db.query('SELECT id FROM chip_purchase_orders WHERE chip_id=? LIMIT 1 FOR UPDATE', [plan.chip_id]);
      const [references] = await db.query("SELECT id,entity_name FROM entity_records WHERE entity_name IN ('MotherboardInstall','ChipSubscription','ChipMint','ChipEntitlement','ChipPurchase','ChipInstallation') AND (JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.chip_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.chipId'))=?) LIMIT 1 FOR UPDATE", [plan.chip_id,plan.chip_id]);
      if (purchases.length || references.length) throw fail('The legacy openTILL PAY draft has purchase, install or entitlement history. Nothing was changed; administrator review is required.');
    }
    const changed = ['created','migrated_unused_draft'].includes(plan.chip_action) || plan.gateway_action !== 'unchanged';
    const result = {
      mode: apply ? 'apply' : 'dry-run', changed,
      chip_id: plan.chip_id, chip_action: plan.chip_action,
      existing_billing_type: plan.existing_billing_type,
      existing_terms_need_review: plan.existing_terms_need_review,
      gateway_action: plan.gateway_action, gateway_version: plan.gateway_version,
      payment_readiness: 'not_evaluated',
    };
    if (!apply || !changed) {
      await db.rollback(); begun = false;
      return result;
    }
    const backup = await backupWriter({
      schema: 1, seed: SEED_ID, captured_at: now, actor_id: actorId,
      kind: 'pre-change-backup',
      before: {chip: plan.previous_chip, gateway: gateway || null},
      // An existing Chip is preserved byte-for-byte and is never a restore target.
      preserved_chip_id: plan.chip_action === 'preserved' ? plan.chip_id : null,
      proposed: {created_chip: plan.chip_action === 'created' ? plan.chip : null, updated_chip: plan.chip_action === 'migrated_unused_draft' ? plan.chip : null, gateway: {provider: 'stripe', enabled: 1, version: plan.gateway_version}},
    });
    if (!backup?.path || !/^[a-f0-9]{64}$/.test(backup.sha256 || '')) throw fail('Backup did not complete; nothing was changed.');
    if (plan.chip_action === 'migrated_unused_draft') {
      const [updated] = await db.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name='Chip' AND id=?", [JSON.stringify(plan.chip),plan.chip.id]);
      if (updated.affectedRows !== 1) throw fail('The legacy draft changed concurrently; changes were rolled back.');
    } else if (plan.chip) {
      await db.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['Chip', plan.chip.id, JSON.stringify(plan.chip)]);
    }
    if (plan.gateway_action === 'created') {
      await db.query('INSERT INTO card_gateway_availability (provider,enabled,version,updated_by) VALUES (?,?,?,?)', ['stripe', 1, 0, actorId]);
    } else if (plan.gateway_action === 'enabled') {
      const [updated] = await db.query('UPDATE card_gateway_availability SET enabled=1,version=version+1,updated_by=? WHERE provider=? AND version=?', [actorId, 'stripe', Number(gateway.version)]);
      if (updated.affectedRows !== 1) throw fail('Stripe availability changed concurrently; changes were rolled back.');
    }
    await db.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [
      actorId, 'deployment.stripe_chip.seeded', 'Chip', plan.chip_id, null,
      JSON.stringify({seed: SEED_ID, chip_action: plan.chip_action, gateway_action: plan.gateway_action, gateway_version: plan.gateway_version, backup_file: path.basename(backup.path), backup_sha256: backup.sha256, country_policy: 'active_live_merchant_outside_us'}),
    ]);
    await db.commit(); begun = false;
    return {...result, backup_path: backup.path, backup_sha256: backup.sha256};
  } catch (error) {
    if (begun) await db.rollback();
    throw error;
  } finally {
    if (locked) await db.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
  }
}

async function main() {
  const {values} = parseArgs({options: {apply: {type: 'boolean', default: false}, 'actor-id': {type: 'string'}, 'backup-dir': {type: 'string'}, help: {type: 'boolean'}}, allowPositionals: false});
  if (values.help) {
    console.log('Default: read-only dry run. Apply after code deployment: node server/scripts/seed-stripe-chip.mjs --apply --actor-id <active-super-admin-UUID> --backup-dir <absolute-directory-outside-app>');
    return;
  }
  if (values.apply && (!uuid.test(values['actor-id'] || '') || !path.isAbsolute(values['backup-dir'] || ''))) throw fail('Apply requires --actor-id and an absolute --backup-dir outside the application directory.');
  await import('dotenv/config');
  const {default: mysql} = await import('mysql2/promise');
  const db = await mysql.createConnection({host: process.env.MYSQL_HOST || '127.0.0.1', port: Number(process.env.MYSQL_PORT || 3306), user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE, charset: 'utf8mb4', timezone: 'Z'});
  try {
    const result = await runStripeChipSeed(db, {apply: values.apply, actorId: values['actor-id'], backupWriter: payload => writeStripeSeedBackup(values['backup-dir'], payload)});
    console.log(JSON.stringify(result, null, 2));
  } finally { await db.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.safeToPrint ? error.message : 'Stripe seed failed; no credentials or query details printed. Check the connection/schema and inspect the database before retrying.');
    process.exitCode = 1;
  });
}
