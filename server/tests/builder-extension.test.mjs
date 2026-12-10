import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { Connection, PublicKey } from '@solana/web3.js';
import { AccountLayout, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import pool from '../db.js';
import { chipTerms, builderChipFeatureKey, builderChipIdentity, validChipPurchaseFeatures, matchesBuilderChipPurchase, isBuilderChipReviewed } from '../../shared/chip-policy.js';
import { chipLicenseState, projectChipLicenses, loadBuilderChips } from '../chip-access.js';
import router, { reconcile } from '../chip-purchase-routes.js';

after(() => pool.end());
const now = Date.parse('2026-12-06T12:00:00Z');
const merchant = { id: 'merchant-1', status: 'active', features_enabled: ['pos'] };
const chip = { id: 'builder-social-chip', source: 'builder_submission', activation_type: 'builder_extension', builder_id: 'builder-1', submission_id: 'submission-1', name: 'Social Scheduler', is_active: true, status: 'PUBLISHED', feature_flags: [], require_chip_nft: true, billing_type: 'FREE', price_usd: '0', recurring_price_usd: '0', mints_count: 0, app:{type:'hosted',url:'https://apps.example.com/social',version:'1.0.0',permissions:['storage']},app_tested:true,app_reviewed_by:'reviewer-1',app_reviewed_at:'2026-12-06T10:00:00.000Z' };
const builder = { id: 'builder-1', status: 'active' };
const submission = { id: 'submission-1', builder_id: 'builder-1', catalog_chip_id: chip.id, status: 'published',launch_url:chip.app.url,app_version:chip.app.version };
const featureKey = builderChipFeatureKey(chip.id);
const purchase = { id: 'purchase-1', merchant_id: merchant.id, user_id: 'merchant-user', chip_id: chip.id, wallet: '11111111111111111111111111111111', mint: 'So11111111111111111111111111111111111111112', status: 'active', signature: 'verified-signature', name: chip.name, created_at: '2026-12-06T10:00:00Z', ...chipTerms(chip, now) };
const install = { id: 'installation-1', merchant_id: merchant.id, chip_id: chip.id, purchase_id: purchase.id, source: 'verified_chip_nft', is_active: true };
const ownership = async () => new Set([purchase.mint]);
const options = { now, ownership, builderChips: [chip] };
const joined = (patch = {}) => ({ id: chip.id, record_json: chip, builder_record_id: builder.id, builder_record: builder, submission_record_id: submission.id, submission_record: submission, ...patch });

test('reviewed builder extension prices create a scoped NFT license, never inferred core permissions', () => {
  const terms = chipTerms(chip, now);
  assert.deepEqual(terms.features, [featureKey]);
  assert.equal(terms.activation_type, 'builder_extension');
  assert.equal(terms.source, 'builder_submission');
  assert.equal(terms.builder_id, builder.id);
  assert.equal(terms.submission_id, submission.id);
  assert.equal(terms.usd_amount, '0');
  assert.equal(terms.included, false);
  const paid = chipTerms({ ...chip, billing_type: 'RECURRING', recurring_price_usd: '19.95', interval: 'MONTH' }, now);
  assert.equal(paid.usd_amount, '19.95');
  assert.equal(paid.recurring, true);
  assert.equal(paid.interval, 'MONTH');
  assert.deepEqual(paid.features, [featureKey]);
});

test('arbitrary empty flags, malformed identity, non-NFT and Included records cannot become builder licenses', () => {
  for (const patch of [
    { activation_type: undefined }, { source: 'browser' }, { id: '../bad' },
    { builder_id: '' }, { submission_id: null }, { feature_flags: ['marketing'] },
    { feature_flags: [featureKey] }, { feature_flags: null }, { require_chip_nft: false }, { billing_type: 'INCLUDED' },
  ]) {
    assert.equal(builderChipIdentity({ ...chip, ...patch }), null, JSON.stringify(patch));
    assert.throws(() => chipTerms({ ...chip, ...patch }, now), /administrator review/);
  }
  assert.throws(() => chipTerms({ ...chip, source: undefined, activation_type: undefined }, now), /feature configuration/);
  assert.equal(builderChipFeatureKey(''), null);
  assert.equal(builderChipFeatureKey('../bad'), null);
});

test('unreviewed, withdrawn or unsafe hosted apps cannot offer a new builder NFT mint',()=>{
 for(const patch of [{app:undefined},{app_tested:false},{app_reviewed_by:undefined},{app_reviewed_at:'invalid'},{app:{...chip.app,url:'https://main.opentill.io/private'}},{app:{...chip.app,permissions:['storage','payments']}}])assert.throws(()=>chipTerms({...chip,...patch},now),/administrator review before minting/);
 assert.equal(isBuilderChipReviewed({...chip,app_tested:false},builder,submission),true,'historical NFT ownership remains distinct from runnable app availability');
});

test('owned installed builder NFT activates only its exact extension and leaves core feature grants unchanged', async () => {
  const result = await projectChipLicenses(merchant, [purchase], [install], [], options);
  assert.deepEqual(result.features, ['pos']);
  assert.deepEqual(result.extensions, [{ chip_id: chip.id, feature_key: featureKey, builder_id: builder.id, submission_id: submission.id, purchase_id: purchase.id }]);
  assert.equal(result.items[0].activation_status, 'active');
  assert.equal(result.items[0].ownership_verified, true);
  assert.equal(result.items[0].activation_type, 'builder_extension');
  assert.equal(result.items[0].extension_key, featureKey);
  assert.deepEqual(result.items[0].features, []);
  assert.equal(result.items[0].launch_url, undefined);
  assert.equal(result.extensions[0].repository_url, undefined);
  const other = await projectChipLicenses({ ...merchant, id: 'merchant-2' }, [purchase], [install], [], options);
  assert.deepEqual(other.extensions, []);
  assert.deepEqual(other.items, []);
});

test('wrong generated keys, identity snapshots and counterfeit core flags cannot activate', async () => {
  const malformed = [
    { features: ['builder_chip:another-chip'] }, { features: [featureKey, 'inventory'] },
    { features: ['inventory'] }, { source: 'browser' }, { builder_id: '' },
    { submission_id: null }, { activation_type: undefined, features: ['inventory'] },
  ];
  for (const patch of malformed) {
    const altered = { ...purchase, ...patch };
    assert.equal(validChipPurchaseFeatures(altered), false, JSON.stringify(patch));
    assert.equal(chipLicenseState(altered, [install], [], now), 'unverified');
    const result = await projectChipLicenses(merchant, [altered], [install], [], options);
    assert.deepEqual(result.features, ['pos']);
    assert.deepEqual(result.extensions, []);
  }
  for (const patch of [{ builder_id: 'other-builder' }, { submission_id: 'other-submission' }]) {
    assert.equal(matchesBuilderChipPurchase({ ...purchase, ...patch }, chip), false);
    const result = await projectChipLicenses(merchant, [{ ...purchase, ...patch }], [install], [], options);
    assert.equal(result.items[0].activation_status, 'unverified');
    assert.deepEqual(result.extensions, []);
  }
});

test('missing, ambiguous, changed or withdrawn catalog approval fails closed before ownership grants', async () => {
  for (const builderChips of [[], [chip, chip], [{ ...chip, builder_id: 'other-builder' }], [{ ...chip, feature_flags: ['inventory'] }], [{ ...chip, is_active: false }], [{ ...chip, status: 'DRAFT' }]]) {
    let lookups = 0;
    const result = await projectChipLicenses(merchant, [purchase], [install], [], { ...options, builderChips, ownership: async () => { lookups++; return new Set([purchase.mint]); } });
    assert.deepEqual(result.extensions, []);
    assert.deepEqual(result.features, ['pos']);
    assert.notEqual(result.items[0].activation_status, 'active');
    assert.equal(lookups, 0);
  }
});

test('only current linked builder and published submission approvals qualify, including after suspension', () => {
  assert.equal(isBuilderChipReviewed(chip, builder, submission), true);
  for (const status of ['suspended', 'disabled', 'rejected', 'archived', 'deleted', 'inactive', 'unknown', undefined]) assert.equal(isBuilderChipReviewed(chip, { ...builder, status }, submission), false);
  for (const patch of [{ is_active: false }, { is_deleted: true }, { is_demo: true }, { demo_session_id: 'demo-session' }]) assert.equal(isBuilderChipReviewed(chip, { ...builder, ...patch }, submission), false);
  for (const patch of [{ id: 'other-submission' }, { builder_id: 'other-builder' }, { catalog_chip_id: 'other-chip' }, { status: 'reviewing' }, { status: 'approved' }, { status: 'rejected' }]) assert.equal(isBuilderChipReviewed(chip, builder, { ...submission, ...patch }), false);
  assert.equal(isBuilderChipReviewed(chip, null, submission), false);
  assert.equal(isBuilderChipReviewed(chip, builder, null), false);
});

test('builder catalog loading is scoped to requested IDs and discards stale or mismatched approval joins', async () => {
  const requests = [];
  const db = { async query(sql, args) {
    requests.push(args);
    assert.match(sql, /LEFT JOIN entity_records b/);
    assert.match(sql, /LEFT JOIN entity_records s/);
    assert.match(sql, /c\.id IN \(\?\)/);
    return [[joined(), joined({ builder_record: { ...builder, status: 'suspended' } }), joined({ submission_record: { ...submission, status: 'reviewing' } }), joined({ submission_record_id: null, submission_record: null })]];
  } };
  assert.deepEqual(await loadBuilderChips(db, [chip.id, chip.id, '../invalid']), [chip]);
  assert.deepEqual(requests, [[chip.id]]);
  assert.deepEqual(await loadBuilderChips(db, []), []);
  assert.equal(requests.length, 1);
});

test('disabled, revoked, transferred, expired and unsigned licenses never grant an active extension', async () => {
  const cases = [
    [{ ...purchase, signature: null }, [install], [], options, 'unverified'],
    [{ ...purchase, status: 'submitted' }, [install], [], options, 'pending'],
    [purchase, [{ ...install, is_active: false }], [], options, 'disabled'],
    [purchase, [install], [{ merchant_id: merchant.id, chip_id: chip.id, status: 'revoked' }], options, 'revoked'],
    [purchase, [install], [], { ...options, ownership: async () => new Set() }, 'not_owned'],
    [purchase, [install], [], { ...options, ownership: async () => { throw Error('RPC unavailable'); } }, 'ownership_unavailable'],
    [{ ...purchase, recurring: true, ends_at: '2020-01-01' }, [install], [], options, 'expired'],
    [purchase, [{ ...install, source: 'browser' }], [], options, 'unverified'],
    [purchase, [{ ...install, merchant_id: 'other-merchant' }], [], options, 'unverified'],
  ];
  for (const [q, installs, revocations, config, expected] of cases) {
    const result = await projectChipLicenses(merchant, [q], installs, revocations, config);
    assert.equal(result.items[0].activation_status, expected);
    assert.deepEqual(result.features, ['pos']);
    assert.deepEqual(result.extensions, []);
  }
});

test('renewal replaces the previous installation without duplicating extension access', async () => {
  const renewed = { ...purchase, id: 'renewed-purchase', recurring: true, ends_at: '2027-01-01' };
  const result = await projectChipLicenses(merchant, [purchase, renewed], [{ ...install, purchase_id: renewed.id }], [], options);
  assert.equal(result.items[0].activation_status, 'superseded');
  assert.equal(result.items[1].activation_status, 'active');
  assert.equal(result.extensions.length, 1);
  assert.equal(result.extensions[0].purchase_id, renewed.id);
  assert.deepEqual(result.features, ['pos']);
});

test('a finalized exact receipt automatically installs the builder NFT while preserving its scoped identity', async () => {
  const message = Buffer.from('exact prepared transaction message');
  const q = { ...purchase, status: 'submitted', message: message.toString('base64'), renewal: false };
  let saved, installed, savedChip;
  const audits = [];
  const db = { async query(sql, args) {
    if (sql.startsWith('UPDATE chip_purchase_orders')) { saved = JSON.parse(args[3]); return [{}]; }
    if (sql.startsWith('SELECT id,record_json') && args[0] === 'Chip') return [[{ id: chip.id, record_json: chip }]];
    if (sql.startsWith('SELECT id,record_json') && args[0] === 'MotherboardInstall') return [[]];
    if (sql.startsWith('UPDATE entity_records') && args[1] === 'Chip') { savedChip = JSON.parse(args[0]); return [{}]; }
    if (sql.startsWith('INSERT INTO entity_records') && args[0] === 'MotherboardInstall') { installed = JSON.parse(args[2]); return [{}]; }
    if (sql.startsWith('INSERT INTO audit_logs')) { audits.push(args); return [{}]; }
    throw Error('Unexpected reconciliation query');
  } };
  const result = await reconcile(db, { user: { id: purchase.user_id }, ip: null }, q, { async getTransaction(signature, config) {
    assert.equal(signature, purchase.signature);
    assert.equal(config.commitment, 'finalized');
    return { meta: { err: null }, transaction: { message: { serialize: () => message } } };
  } });
  assert.equal(result.status, 'active');
  assert.equal(saved.activation_type, 'builder_extension');
  assert.deepEqual(saved.features, [featureKey]);
  assert.equal(installed.source, 'verified_chip_nft');
  assert.equal(installed.purchase_id, purchase.id);
  assert.equal(installed.merchant_id, merchant.id);
  assert.equal(installed.is_active, true);
  assert.equal(savedChip.mints_count, 1);
  assert.equal(audits[0][1], 'chip.purchase.activated');
  const access = await projectChipLicenses(merchant, [saved], [installed], [], options);
  assert.equal(access.extensions.length, 1);
  assert.deepEqual(access.features, ['pos']);
});

test('mismatched or unconfirmed receipts cannot install or activate a builder extension', async () => {
  const q = { ...purchase, status: 'submitted', message: Buffer.from('prepared').toString('base64'), last_height: 100 };
  let writes = 0;
  const db = { async query() { writes++; throw Error('Unexpected write'); } };
  await assert.rejects(reconcile(db, {}, { ...q }, { getTransaction: async () => ({ meta: { err: null }, transaction: { message: { serialize: () => Buffer.from('different') } } }) }), { status: 409 });
  const pending = await reconcile(db, {}, { ...q }, { getTransaction: async () => null, getBlockHeight: async () => 50 });
  assert.equal(pending.status, 'submitted');
  assert.equal(writes, 0);
});

test('builder install route allows only the live merchant owner and rechecks linked approval and NFT ownership', async () => {
  const installId = 'chip-' + crypto.createHash('sha256').update(`${merchant.id}:${chip.id}`).digest('hex').slice(0, 40);
  let currentInstall = { ...install, id: installId }, suspended = false, writes = 0;
  const audits = [];
  const query = async (sql, args) => {
    if (sql.startsWith('CREATE TABLE')) return [{}];
    if (sql.startsWith('SELECT c.id')) return [[joined({ builder_record: { ...builder, status: suspended ? 'suspended' : 'active' } })]];
    if (sql.includes("entity_name='Chip'")) return [[]];
    if (sql.startsWith('SELECT id,record_json') && args[0] === 'Merchant') return [[{ id: args[1], record_json: { ...merchant, id: args[1] } }]];
    if (sql.includes("entity_name='Merchant'")) return [[{ record_json: merchant }]];
    if (sql.includes('FROM chip_purchase_orders')) return [args[0] === merchant.id ? [{ record_json: purchase }] : []];
    if (sql.includes("entity_name IN ('MotherboardInstall','ChipEntitlement')")) return [[{ entity_name: 'MotherboardInstall', record_json: currentInstall }]];
    if (sql.startsWith('SELECT id,record_json') && args[0] === 'MotherboardInstall') return [[{ id: installId, record_json: currentInstall }]];
    if (sql.startsWith('UPDATE entity_records')) { assert.equal(args[1], 'MotherboardInstall'); currentInstall = JSON.parse(args[0]); writes++; return [{}]; }
    if (sql.startsWith('INSERT INTO audit_logs')) { audits.push(args); return [{}]; }
    throw Error('Unexpected install query');
  };
  const originals = { query: pool.query, getConnection: pool.getConnection, genesis: Connection.prototype.getGenesisHash, tokens: Connection.prototype.getTokenAccountsByOwner };
  pool.query = query;
  pool.getConnection = async () => ({ query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} });
  Connection.prototype.getGenesisHash = async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
  Connection.prototype.getTokenAccountsByOwner = async () => {
    const data = Buffer.alloc(AccountLayout.span);
    AccountLayout.encode({ mint: new PublicKey(purchase.mint), owner: new PublicKey(purchase.wallet), amount: 1n, delegateOption: 0, delegate: PublicKey.default, state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default }, data);
    return { value: [{ pubkey: new PublicKey(purchase.mint), account: { data, owner: TOKEN_PROGRAM_ID, lamports: 1, executable: false } }] };
  };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { const role = req.get('x-fixture-role'); if (role) req.user = { id: 'fixture-user', role, merchant_id: req.get('x-fixture-merchant') || merchant.id, is_impersonating: req.get('x-fixture-preview') === 'true' }; next(); });
  app.use(router); app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}/api/merchant/chip-purchases/${purchase.id}/install`;
  const request = (headers = {}, enabled = false) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ enabled }) });
  try {
    assert.equal((await request()).status, 401);
    assert.equal((await request({ 'x-fixture-role': 'staff' })).status, 403);
    assert.equal((await request({ 'x-fixture-role': 'merchant_owner', 'x-fixture-preview': 'true' })).status, 403);
    assert.equal((await request({ 'x-fixture-role': 'merchant_owner', 'x-fixture-merchant': 'other-merchant' })).status, 404);
    assert.equal(writes, 0);
    let result = await request({ 'x-fixture-role': 'merchant_owner' }, false);
    assert.equal(result.status, 200); assert.equal(currentInstall.is_active, false);
    result = await request({ 'x-fixture-role': 'merchant_owner' }, true);
    assert.equal(result.status, 200); assert.equal(currentInstall.is_active, true);
    assert.equal(writes, 2); assert.equal(audits.length, 2);
    suspended = true;
    assert.equal((await request({ 'x-fixture-role': 'merchant_owner' }, true)).status, 403);
    assert.equal(writes, 2);
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    pool.query = originals.query; pool.getConnection = originals.getConnection;
    Connection.prototype.getGenesisHash = originals.genesis; Connection.prototype.getTokenAccountsByOwner = originals.tokens;
  }
});
