import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewChipSubmission, builderCatalogId } from '../chip-review-service.js';
import { publicChip, isPublishedChip } from '../public-catalog.js';
import { packageSubmissionFields } from '../chip-submission-service.js';
import { platformChipUrl, normalizeChipApp, chipAppMatchesSubmission } from '../../shared/chip-app-policy.js';

const id = '82db7843-9666-4dd5-83be-c9c83e1ad1e7';
const admin = { user: { id: 'admin-1', role: 'super_admin', status: 'active' }, ip: '127.0.0.1' };
const submission = (patch = {}) => ({
  id, builder_id: 'builder-1', builder_email: 'private-builder@example.invalid', status: 'submitted',
  name: 'Social Scheduler', short_description: 'Schedule a post', description: 'Builder-provided listing description.',
  category: 'integration', repository_url: 'https://example.invalid/private-repository',
  documentation_url: 'https://example.invalid/docs', logo_url: 'https://example.invalid/artwork.png',
  launch_url: 'https://apps.example.com/social', app_version: '1.0.0', setup_instructions: 'Open the app and create your first scheduled post.',
  pricing_model: 'free', price: 0, billing_period: 'one-time', review_notes: '',
  created_date: '2026-12-06T12:00:00.000Z', ...patch,
});
const key = (entity, recordId) => `${entity}:${recordId}`;
const clone = value => structuredClone(value);
const packageA={id:'3f460b40-c7a9-4f9e-aa85-a4dbf9084534',builder_id:'builder-1',sha256:'a'.repeat(64),status:'ready'};

function database({ listing = submission(), builder = { id: 'builder-1', status: 'active' }, chip, auditFails = false, afterSnapshotRead } = {}) {
  const records = new Map();
  if (listing) records.set(key('ChipSubmission', listing.id), clone(listing));
  if (builder) records.set(key('Builder', builder.id), clone(builder));
  if (chip) records.set(key('Chip', chip.id), clone(chip));
  const state = { records, audits: [], commits: 0, rollbacks: 0, releases: 0, queries: [] };
  let snapshot;
  const conn = {
    async beginTransaction() { snapshot = { records: clone(records), audits: clone(state.audits) }; },
    async query(sql, args) {
      state.queries.push({ sql, args: clone(args) });
      if (sql.startsWith('SELECT record_json FROM entity_records')) {
        const locked = /FOR UPDATE$/.test(sql);
        if (!locked) assert.equal(args[0], 'ChipSubmission', 'only builder discovery can use a non-locking read');
        const value = records.get(key(args[0], args[1]));
        const result = [value ? [{ record_json: JSON.stringify(value) }] : []];
        if (!locked && afterSnapshotRead) {
          afterSnapshotRead(records);
          // Simulate a separate committed transaction that our rollback cannot undo.
          snapshot.records = clone(records);
        }
        return result;
      }
      if (sql.startsWith('INSERT INTO entity_records')) {
        const recordKey = key(args[0], args[1]);
        assert.equal(records.has(recordKey), false, 'approval must not duplicate a catalog ID');
        records.set(recordKey, JSON.parse(args[2]));
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('UPDATE entity_records SET record_json=')) {
        const recordKey = key(args[1], args[2]);
        assert.equal(records.has(recordKey), true, 'updates must target existing records');
        records.set(recordKey, JSON.parse(args[0]));
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        if (auditFails) throw Error('Audit unavailable');
        state.audits.push(clone(args));
        return [{ affectedRows: 1 }];
      }
      throw Error(`Unexpected database operation: ${sql}`);
    },
    async commit() { state.commits++; },
    async rollback() {
      state.rollbacks++;
      records.clear();
      for (const [recordKey, value] of snapshot.records) records.set(recordKey, value);
      state.audits.splice(0, state.audits.length, ...snapshot.audits);
    },
    release() { state.releases++; },
  };
  return { state, async getConnection() { return conn; } };
}

test('approving a builder submission produces a discoverable linked catalog listing, not feature access', async () => {
  const db = database();
  const result = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, review_notes: ' Ready for listing ' });
  const chip = db.state.records.get(key('Chip', result.submission.catalog_chip_id));
  assert.equal(result.created, true);
  assert.equal(result.submission.status, 'published');
  assert.equal(result.submission.review_notes, 'Ready for listing');
  assert.equal(result.submission.reviewed_by, admin.user.id);
  assert.equal(result.submission.catalog_chip_id, builderCatalogId(id));
  assert.equal(chip.submission_id, id);
  assert.equal(chip.builder_id, 'builder-1');
  assert.equal(chip.category, 'integrations');
  assert.equal(chip.long_description, submission().description);
  assert.equal(chip.image_url, submission().logo_url);
  assert.equal(chip.billing_type, 'FREE');
  assert.equal(chip.price_usd, '0.00');
  assert.equal(chip.pricing_currency, 'USD');
  assert.equal(isPublishedChip(chip), true);
  const listing = publicChip(chip);
  assert.equal(listing.id, chip.id);
  assert.equal(chip.activation_type, 'builder_extension');
  assert.deepEqual(chip.feature_flags, []);
  assert.equal(listing.purchase_enabled, true);
  assert.equal(listing.activation_available, true);
  assert.equal(listing.runtime_available, true);
  assert.equal(listing.app_version, '1.0.0');
  assert.equal(listing.setup_instructions, submission().setup_instructions);
  assert.deepEqual(chip.app, { type: 'hosted', url: submission().launch_url, version: '1.0.0', permissions: ['storage'] });
  assert.equal(chip.app_tested, true); assert.equal(chip.app_reviewed_by, admin.user.id);
  assert.equal(listing.app, undefined); assert.equal(listing.launch_url, undefined);
  assert.equal(listing.builder_email, undefined);
  assert.equal(listing.repository_url, undefined);
  assert.equal(db.state.records.size, 3);
  assert.equal(db.state.audits.length, 1);
  assert.equal(db.state.audits[0][1], 'chip_submission_review');
  assert.deepEqual(JSON.parse(db.state.audits[0][5]), {
    action: 'approve', previous_status: 'submitted', status: 'published', catalog_chip_id: chip.id, catalog_created: true, app_tested: true, app_version: '1.0.0', app_runtime_changed: true,
  });
  assert.equal(db.state.commits, 1);
  assert.equal(db.state.releases, 1);
});

test('publication maps supported categories and preserves USD billing amounts and recurring intervals', async () => {
  const cases = [
    { category: 'payment', pricing_model: 'one-time', price: 24.95, billing_period: 'yearly', expected: ['payments', 'ONE_TIME', '24.95', '0', null] },
    { category: 'reporting', pricing_model: 'subscription', price: 19.5, billing_period: 'monthly', expected: ['analytics', 'RECURRING', '0', '19.50', 'MONTH'] },
    { category: 'inventory', pricing_model: 'subscription', price: 199, billing_period: 'yearly', expected: ['operations', 'RECURRING', '0', '199.00', 'YEAR'] },
    { category: 'security', pricing_model: 'freemium', price: 4.99, billing_period: 'monthly', expected: ['security', 'RECURRING', '0', '4.99', 'MONTH'] },
  ];
  for (const { expected, ...patch } of cases) {
    const result = await reviewChipSubmission(database({ listing: submission(patch) }), admin, id, { action: 'publish', app_tested: true });
    assert.deepEqual([result.chip.category, result.chip.billing_type, result.chip.price_usd, result.chip.recurring_price_usd, result.chip.interval], expected);
    assert.equal(result.chip.pricing_currency, 'USD');
  }
});

test('submission or review payload cannot confer core features, minted supply or zero-cost paid terms', async () => {
  const db = database({ listing: submission({ pricing_model: 'one-time', price: 29.99, feature_flags: ['north_payments'], require_chip_nft: false, mints_count: 900 }) });
  const { chip } = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, feature_flags: ['inventory'], billing_type: 'INCLUDED', price_usd: '0', require_chip_nft: false });
  assert.deepEqual(chip.feature_flags, []);
  assert.equal(chip.billing_type, 'ONE_TIME');
  assert.equal(chip.price_usd, '29.99');
  assert.equal(chip.require_chip_nft, true);
  assert.equal(chip.mints_count, 0);
  assert.equal(chip.activation_type, 'builder_extension');
});

test('repeated approval is idempotent and does not duplicate the catalog listing or audit', async () => {
  const db = database();
  const first = await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true, review_notes: 'Approved' });
  const retry = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, review_notes: 'Approved' });
  assert.equal(retry.created, false);
  assert.equal(retry.changed, false);
  assert.deepEqual(retry.chip, first.chip);
  assert.deepEqual(retry.submission, first.submission);
  assert.equal(db.state.records.size, 3);
  assert.equal(db.state.audits.length, 1);
  assert.equal(db.state.commits, 2);
  assert.equal(db.state.releases, 2);
});

test('already approved or published legacy submissions without catalog links can be repaired once', async () => {
  for (const status of ['approved', 'published']) {
    const db = database({ listing: submission({ status }) });
    const first = await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true });
    assert.equal(first.created, true);
    assert.equal(isPublishedChip(first.chip), true);
    assert.equal(first.submission.catalog_chip_id, first.chip.id);
    const retry = await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true });
    assert.equal(retry.changed, false);
    assert.equal(db.state.audits.length, 1);
    assert.equal(db.state.records.size, 3);
  }
});

test('publication locks Builder then ChipSubmission then Chip, matching builder submission retries', async () => {
  const db = database();
  await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true });
  const reads = db.state.queries.filter(q => q.sql.startsWith('SELECT')).map(q => [q.args[0], /FOR UPDATE$/.test(q.sql)]);
  assert.deepEqual(reads, [['ChipSubmission', false], ['Builder', true], ['ChipSubmission', true], ['Chip', true]]);
  const reviewDb = database();
  await reviewChipSubmission(reviewDb, admin, id, { action: 'review' });
  assert.deepEqual(reviewDb.state.queries.filter(q => q.sql.startsWith('SELECT')).map(q => [q.args[0], /FOR UPDATE$/.test(q.sql)]), [['ChipSubmission', true], ['Chip', true]]);
});

test('builder identity changing after discovery fails closed before catalog writes or audit', async () => {
  const db = database({ afterSnapshotRead(records) {
    const original = records.get(key('ChipSubmission', id));
    records.set(key('ChipSubmission', id), { ...original, builder_id: 'changed-builder' });
  } });
  await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true }), { status: 409, message: 'Submission builder changed during review; reload before publishing' });
  assert.equal(db.state.records.get(key('ChipSubmission', id)).builder_id, 'changed-builder');
  assert.equal(db.state.records.has(key('Chip', builderCatalogId(id))), false);
  assert.equal(db.state.queries.some(q => !q.sql.startsWith('SELECT')), false);
  assert.equal(db.state.audits.length, 0);
  assert.equal(db.state.commits, 0);
  assert.equal(db.state.rollbacks, 1);
  assert.equal(db.state.releases, 1);
});

test('re-review preserves administrator pricing, feature configuration, supply and existing publication history', async () => {
  const db = database();
  const first = await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true });
  const edited = { ...first.chip, feature_flags: [], billing_type: 'RECURRING', recurring_price_usd: '18.75', interval: 'YEAR', mints_count: 37, total_supply: 100, long_description: 'Admin revised text' };
  db.state.records.set(key('Chip', edited.id), clone(edited));
  const result = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, review_notes: 'Review updated' });
  for (const field of ['feature_flags', 'billing_type', 'recurring_price_usd', 'interval', 'mints_count', 'total_supply', 'long_description', 'created_date']) assert.deepEqual(result.chip[field], edited[field], field);
  assert.equal(result.submission.published_at, first.submission.published_at);
  assert.equal(result.created, false);
});

test('review and rejection hide the linked listing; later approval republishes the same record', async () => {
  const db = database();
  const first = await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true });
  for (const [action, status] of [['review', 'reviewing'], ['reject', 'rejected']]) {
    const result = await reviewChipSubmission(db, admin, id, { action, review_notes: 'Needs attention' });
    assert.equal(result.submission.status, status);
    assert.equal(result.chip.id, first.chip.id);
    assert.equal(result.chip.is_active, false);
    assert.equal(isPublishedChip(result.chip), false);
    assert.equal(publicChip(result.chip).purchase_enabled, false);
  }
  const restored = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true });
  assert.equal(restored.created, false);
  assert.equal(restored.chip.id, first.chip.id);
  assert.equal(isPublishedChip(restored.chip), true);
  assert.equal(db.state.records.size, 3);
});

test('audit failure atomically rolls back both publication and submission state', async () => {
  const db = database({ auditFails: true });
  const before = clone(db.state.records);
  await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true }), /Audit unavailable/);
  assert.deepEqual(db.state.records, before);
  assert.equal(db.state.audits.length, 0);
  assert.equal(db.state.commits, 0);
  assert.equal(db.state.rollbacks, 1);
  assert.equal(db.state.releases, 1);
});

test('only a live platform administrator can review; anonymous, merchant, builder, preview and demo calls fail before storage', async () => {
  const denied = [
    [{}, 401],
    [{ user: { id: 'builder', role: 'builder' } }, 403],
    [{ user: { id: 'merchant', role: 'merchant_owner' } }, 403],
    [{ ...admin, user: { ...admin.user, is_impersonating: true } }, 403],
    [{ ...admin, user: { ...admin.user, demo_session: true } }, 403],
    [{ ...admin, merchantPreview: true }, 403],
    [{ ...admin, merchantContext: { merchant_id: 'merchant-1' } }, 403],
    [{ ...admin, demoSession: true }, 403],
  ];
  for (const [request, status] of denied) await assert.rejects(reviewChipSubmission({}, request, id, { action: 'approve', app_tested: true }), { status });
});

test('foreign catalog links and deterministic-ID collisions cannot overwrite another builder or platform Chip', async () => {
  for (const patch of [{ builder_id: 'different-builder', submission_id: id }, { builder_id: 'builder-1', submission_id: 'different-submission' }, {}]) {
    const foreign = { id: builderCatalogId(id), name: 'Existing catalog entry', status: 'PUBLISHED', is_active: true, ...patch };
    for (const linked of [true, false]) {
      const db = database({ listing: submission(linked ? { catalog_chip_id: foreign.id } : {}), chip: foreign });
      const before = clone(db.state.records);
      await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true }), { status: 409 });
      assert.deepEqual(db.state.records, before);
      assert.equal(db.state.audits.length, 0);
      assert.equal(db.state.rollbacks, 1);
    }
  }
});

test('a missing previously linked catalog Chip is not silently replaced or assigned a new identity', async () => {
  const db = database({ listing: submission({ status: 'published', catalog_chip_id: 'historical-chip-id' }) });
  const before = clone(db.state.records);
  await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true }), { status: 409 });
  assert.deepEqual(db.state.records, before);
  assert.equal(db.state.audits.length, 0);
  assert.equal(db.state.commits, 0);
  assert.equal(db.state.rollbacks, 1);
});

test('missing, suspended or disabled builders cannot publish and archived submissions stay unchanged', async () => {
  for (const builder of [null, { id: 'builder-1', status: 'suspended' }, { id: 'builder-1', status: 'disabled' }, { id: 'builder-1', status: 'rejected' }]) {
    const db = database({ builder });
    const before = clone(db.state.records);
    await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true }), { status: 409 });
    assert.deepEqual(db.state.records, before);
  }
  const archived = database({ listing: submission({ status: 'archived' }) });
  await assert.rejects(reviewChipSubmission(archived, admin, id, { action: 'publish', app_tested: true }), { status: 409 });
  await assert.rejects(reviewChipSubmission(database({ listing: null }), admin, id, { action: 'publish', app_tested: true }), { status: 404 });
});

test('malformed requests are rejected before storage and invalid published data is rolled back', async () => {
  for (const invalidId of ['', '../other', 'x'.repeat(101), null]) await assert.rejects(reviewChipSubmission({}, admin, invalidId, { action: 'approve', app_tested: true }), { status: 400 });
  for (const body of [null, [], 'approve', {}, { action: 'delete' }, { action: 'approve', app_tested: true, review_notes: [] }, { action: 'approve', app_tested: true, review_notes: 'x'.repeat(5001) }]) await assert.rejects(reviewChipSubmission({}, admin, id, body), { status: 400 });
  for (const patch of [{ price: 5 }, { repository_url: 'javascript:alert(1)' }, { pricing_model: 'subscription', price: 10, billing_period: 'one-time' }]) {
    const db = database({ listing: submission(patch) });
    const before = clone(db.state.records);
    await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true }), { status: 400 });
    assert.deepEqual(db.state.records, before);
    assert.equal(db.state.commits, 0);
  }
});

test('approval requires explicit app testing confirmation and never accepts a forged runtime object', async () => {
  for (const app_tested of [undefined, false, 'true', 1]) {
    const untouched = { async getConnection() { assert.fail('Unconfirmed approval reached storage'); } };
    await assert.rejects(reviewChipSubmission(untouched, admin, id, { action: 'publish', app_tested }), { status: 400 });
  }
  const db = database();
  const result = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, app: { type: 'hosted', url: 'https://evil.example.com', version: '9.9.9', permissions: ['payments', 'merchant-data'] }, permissions: ['payments'] });
  assert.deepEqual(result.chip.app, { type: 'hosted', url: submission().launch_url, version: '1.0.0', permissions: ['storage'] });
  assert.deepEqual(result.chip.feature_flags, []);
});

test('legacy published listings remain visible without purchase until their hosted runtime is reviewed', async () => {
  const legacy = submission({ launch_url: undefined, app_version: undefined, setup_instructions: undefined, status: 'published', catalog_chip_id: builderCatalogId(id) });
  const catalog = { id: builderCatalogId(id), builder_id: 'builder-1', submission_id: id, source: 'builder_submission', activation_type: 'builder_extension', name: 'Social Scheduler', status: 'PUBLISHED', is_active: true, billing_type: 'FREE', feature_flags: [], require_chip_nft: true, price_usd: '0', mints_count: 7 };
  assert.equal(isPublishedChip(catalog), true);
  const listing = publicChip(catalog);
  assert.equal(listing.purchase_enabled, false); assert.equal(listing.activation_available, false); assert.equal(listing.runtime_available, false);
  assert.match(listing.activation_note, /App setup required/i);
  const legacyCoreFlags = publicChip({ ...catalog, activation_type: undefined, feature_flags: ['inventory'] });
  assert.equal(legacyCoreFlags.purchase_enabled, false); assert.equal(legacyCoreFlags.runtime_available, false);
  const db = database({ listing: legacy, chip: catalog });
  const before = clone(db.state.records);
  await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true }), { status: 400 });
  assert.deepEqual(db.state.records, before);
  const repaired = await reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true, launch_url: 'https://apps.example.com/social', app_version: '1.0.0', setup_instructions: 'Open the scheduler and create a post.' });
  assert.equal(repaired.created, false); assert.equal(repaired.chip.id, catalog.id); assert.equal(repaired.chip.mints_count, 7);
  assert.equal(publicChip(repaired.chip).runtime_available, true); assert.equal(publicChip(repaired.chip).purchase_enabled, true);
  assert.equal(repaired.submission.launch_url, repaired.chip.app.url);
});

test('runtime URL and version change only through explicit tested approval while pricing and license history remain intact', async () => {
  const db = database();
  const original = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true });
  const configured = { ...original.chip, billing_type: 'RECURRING', recurring_price_usd: '24.50', interval: 'MONTH', total_supply: 100, mints_count: 21 };
  db.state.records.set(key('Chip', configured.id), configured);
  const review = await reviewChipSubmission(db, admin, id, { action: 'review', launch_url: 'https://unreviewed.example.com/app', app_version: '4.0.0', setup_instructions: 'Unreviewed instructions' });
  assert.deepEqual(review.chip.app, original.chip.app);
  assert.equal(review.submission.launch_url, original.submission.launch_url);
  const changed = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, launch_url: 'https://new.example.com/social', app_version: '2.0.0', setup_instructions: 'Open the new app and import your own saved data.' });
  assert.equal(changed.chip.app.url, 'https://new.example.com/social'); assert.equal(changed.chip.app.version, '2.0.0');
  for (const field of ['id', 'billing_type', 'recurring_price_usd', 'interval', 'total_supply', 'mints_count', 'created_date']) assert.equal(changed.chip[field], configured[field], field);
  assert.equal(changed.submission.published_at, original.submission.published_at);
  assert.equal(JSON.parse(db.state.audits.at(-1)[5]).app_runtime_changed, true);
  assert.equal(db.state.records.size, 3, 'review must not create or rewrite purchase/license records');
});

test('invalid runtime approvals roll back atomically and an untested catalog app cannot become purchasable', async () => {
  for (const patch of [{ launch_url: 'http://apps.example.com' }, { launch_url: 'https://main.opentill.io/app' }, { launch_url: 'https://127.0.0.1/app' }, { app_version: 'not-a-version' }, { setup_instructions: '' }]) {
    const db = database(); const before = clone(db.state.records);
    await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true, ...patch }), { status: 400 });
    assert.deepEqual(db.state.records, before); assert.equal(db.state.audits.length, 0);
  }
  const published = (await reviewChipSubmission(database(), admin, id, { action: 'approve', app_tested: true })).chip;
  for (const patch of [{ app_tested: false }, { app_reviewed_by: null }, { app_reviewed_at: null }, { app: { ...published.app, permissions: ['payments'] } }]) {
    const listing = publicChip({ ...published, ...patch });
    assert.equal(listing.runtime_available, false); assert.equal(listing.purchase_enabled, false);
    assert.equal(listing.app, undefined); assert.equal(listing.launch_url, undefined);
  }
});

test('review cannot report a runnable publication for a catalog with corrupted scoped permissions', async () => {
  for (const patch of [{ feature_flags: ['inventory'] }, { activation_type: 'core' }, { require_chip_nft: false }, { source: 'platform' }]) {
    const db = database();
    const first = await reviewChipSubmission(db, admin, id, { action: 'approve', app_tested: true });
    db.state.records.set(key('Chip', first.chip.id), { ...first.chip, ...patch });
    const before = clone(db.state.records), audits = db.state.audits.length;
    await assert.rejects(reviewChipSubmission(db, admin, id, { action: 'publish', app_tested: true }), { status: 409 });
    assert.deepEqual(db.state.records, before); assert.equal(db.state.audits.length, audits);
  }
});

test('a source-only platform submission cannot publish until its built package is uploaded and tested',async()=>{
 const db=database({listing:submission(packageSubmissionFields(null))});
 await assert.rejects(reviewChipSubmission(db,admin,id,{action:'publish',app_tested:true}),{status:400});
 assert.equal(db.state.records.has(key('Chip',builderCatalogId(id))),false);
 const reviewed=await reviewChipSubmission(db,admin,id,{action:'review',review_notes:'Deploy the built app for testing.'});
 assert.equal(reviewed.submission.status,'reviewing');assert.equal(reviewed.chip,null);
});

test('admin publication resolves an owned package and ignores forged platform authority fields',async()=>{
 const db=database({listing:submission(packageSubmissionFields(null))}),calls=[];
 const packageReader=async(conn,packageId,scope)=>{calls.push({packageId,scope});return packageA;};
 const body={action:'publish',app_tested:true,package_id:packageA.id,launch_url:'https://attacker.example.com/app',package_sha256:'b'.repeat(64),hosting_type:'hosted'};
 const result=await reviewChipSubmission(db,admin,id,body,{packageReader});
 assert.deepEqual(calls,[{packageId:packageA.id,scope:{builderId:'builder-1'}}]);
 assert.equal(result.submission.package_sha256,packageA.sha256);assert.equal(result.submission.package_id,packageA.id);
 assert.equal(result.submission.launch_url,platformChipUrl(packageA.sha256));assert.equal(result.submission.hosting_status,'ready');
 assert.deepEqual(result.chip.app,{type:'platform',url:platformChipUrl(packageA.sha256),package_id:packageA.id,sha256:packageA.sha256,version:'1.0.0',permissions:['storage']});
 assert.equal(publicChip(result.chip).runtime_available,true);assert.equal(publicChip(result.chip).purchase_enabled,true);
 assert.equal(chipAppMatchesSubmission(result.chip.app,result.submission),true);
 const retry=await reviewChipSubmission(db,admin,id,{action:'publish',app_tested:true},{packageReader});assert.equal(retry.changed,false);
 for(const patch of [{package_id:'3f460b40-c7a9-4f9e-aa85-a4dbf9084535'},{package_sha256:'b'.repeat(64)},{hosting_type:'hosted',package_id:''},{launch_url:'https://main.opentill.io/home'},{app_version:'2.0.0'}])assert.equal(chipAppMatchesSubmission(result.chip.app,{...result.submission,...patch}),false);
});

test('foreign unavailable or untested package publication leaves catalog and approval unchanged',async()=>{
 for(const status of [403,404,409]){
  const db=database({listing:submission(packageSubmissionFields(null))});
  const packageReader=async()=>{throw Object.assign(Error('Package unavailable'),{status});};
  await assert.rejects(reviewChipSubmission(db,admin,id,{action:'publish',app_tested:true,package_id:packageA.id},{packageReader}),{status});
  assert.equal(db.state.records.size,2);assert.equal(db.state.audits.length,0);assert.equal(db.state.records.get(key('ChipSubmission',id)).status,'submitted');
 }
 const db=database({listing:submission(packageSubmissionFields(packageA))});
 await assert.rejects(reviewChipSubmission(db,admin,id,{action:'publish',package_id:packageA.id}),{status:400});
});

test('platform app policy accepts only immutable package URLs with storage-only permissions',()=>{
 const app={type:'platform',url:platformChipUrl(packageA.sha256),package_id:packageA.id,sha256:packageA.sha256,version:'1.0.0',permissions:['storage']};
 assert.deepEqual(normalizeChipApp(app),app);
 for(const patch of [{url:'https://main.opentill.io/home'},{url:app.url+'?x=1'},{url:app.url.replace('/index.html','/../home')},{url:app.url.replace('main.','node1.')},{sha256:'b'.repeat(64)},{package_id:'../private'},{type:'hosted'},{permissions:['storage','payments']}])assert.throws(()=>normalizeChipApp({...app,...patch}),{status:400});
});

test('replacing a platform package requires tested review and preserves existing license identity and pricing',async()=>{
 const db=database({listing:submission(packageSubmissionFields(null))});
 const packageB={...packageA,id:'3f460b40-c7a9-4f9e-aa85-a4dbf9084535',sha256:'b'.repeat(64)};
 const packageReader=async(_db,packageId,{builderId})=>{assert.equal(builderId,'builder-1');return packageId===packageA.id?packageA:packageB;};
 const first=await reviewChipSubmission(db,admin,id,{action:'publish',app_tested:true,package_id:packageA.id},{packageReader});
 const catalog=db.state.records.get(key('Chip',first.chip.id));Object.assign(catalog,{price_usd:'29.95',billing_type:'ONE_TIME',mints_count:12,total_supply:1000});
 await assert.rejects(reviewChipSubmission(db,admin,id,{action:'publish',package_id:packageB.id,app_version:'2.0.0'},{packageReader}),{status:400});
 const next=await reviewChipSubmission(db,admin,id,{action:'publish',app_tested:true,package_id:packageB.id,app_version:'2.0.0'},{packageReader});
 assert.equal(next.chip.id,first.chip.id);assert.equal(next.chip.price_usd,'29.95');assert.equal(next.chip.mints_count,12);assert.equal(next.chip.total_supply,1000);
 assert.equal(next.chip.app.package_id,packageB.id);assert.equal(next.chip.app.sha256,packageB.sha256);assert.equal(next.chip.app.version,'2.0.0');
 assert.equal(next.submission.published_at,first.submission.published_at);assert.equal(next.submission.package_id,packageB.id);
 assert.equal(chipAppMatchesSubmission(first.chip.app,next.submission),false);assert.equal(chipAppMatchesSubmission(next.chip.app,next.submission),true);
});
