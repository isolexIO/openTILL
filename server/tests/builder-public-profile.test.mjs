import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicBuilderProfile, publicBuilder, publicCatalogBuilders } from '../public-builder-profile.js';
import { publicChip } from '../public-chip-projection.js';

const builder = (patch = {}) => ({
  id: 'builder-a', company_name: 'Example Builder', full_name: 'Builder name', status: 'verified',
  bio: 'Builds useful extensions.', website: 'https://example.invalid', github_url: 'https://github.com/example', twitter_url: 'https://x.com/example',
  user_email: 'private-owner@example.invalid', support_email: 'private-support@example.invalid', user_id: 'private-user',
  solana_wallet_address: 'private-wallet', stripe_account_id: 'private-account', internal_notes: 'private-notes', api_key: 'private-key',
  ...patch,
});
const chip = (patch = {}) => ({
  id: 'chip-a', builder_id: 'builder-a', source: 'builder_submission', submission_id: 'submission-a',
  name: 'Published Chip', status: 'PUBLISHED', is_active: true, billing_type: 'FREE',
  price_usd: '0', image_url: '/chips/builder.svg', feature_flags: [], require_chip_nft: true, activation_type: 'builder_extension',
  builder_email: 'private-builder@example.invalid', repository_url: 'https://example.invalid/private-repository',
  review_notes: 'private-review', credentials: 'private-credentials', ...patch,
});
const row = (entity_name, value, id = value.id) => ({ entity_name, id, record_json: JSON.stringify(value) });
const fixtures = () => [
  row('Builder', builder({ id: 'spoofed-builder-id' }), 'builder-a'),
  row('Chip', chip({ id: 'spoofed-chip-id' }), 'chip-a'),
  row('Chip', chip({ id: 'foreign-chip', builder_id: 'builder-b' })),
  row('Chip', chip({ id: 'draft-chip', status: 'DRAFT' })),
  row('Chip', chip({ id: 'archived-chip', status: 'ARCHIVED' })),
  row('Chip', chip({ id: 'inactive-chip', is_active: false })),
  row('ChipSubmission', { id: 'submission-a', builder_id: 'builder-a', status: 'published', notes: 'private-submission' }),
  row('Customer', { id: 'customer-a', name: 'Private Customer' }),
];
function database(rows = fixtures()) {
  const queries = [];
  return { queries, async query(sql, args) {
    queries.push({ sql, args });
    assert.match(sql, /^SELECT /, 'public profile reads must never write');
    return [rows];
  } };
}

test('public Builder profile exposes one exact safe profile and only its published active Chips', async () => {
  const db = database();
  const result = await getPublicBuilderProfile(db, 'builder-a', { market: null });
  assert.equal(result.success, true);
  assert.deepEqual(Object.keys(result.builder).sort(), ['id', 'display_name', 'company_name', 'bio', 'website', 'github_url', 'twitter_url'].sort());
  assert.equal(result.builder.id, 'builder-a');
  assert.equal(result.builder.display_name, 'Example Builder');
  assert.equal(result.builder.website, 'https://example.invalid/');
  assert.deepEqual(result.chips.map(item => item.id), ['chip-a']);
  assert.equal(result.chips[0].builder_id, 'builder-a');
  assert.equal(result.chips[0].builder_name, 'Example Builder');
  assert.deepEqual(result.chips[0], publicChip({ ...chip(), id: 'chip-a' }, null, result.builder));
  const output = JSON.stringify(result);
  for (const secret of ['private-', 'spoofed-', 'Private Customer', 'foreign-chip', 'draft-chip', 'archived-chip', 'inactive-chip']) assert.equal(output.includes(secret), false, secret);
  assert.equal(db.queries.length, 1, 'Builder status and associated Chips must use one DB snapshot');
  assert.deepEqual(db.queries[0].args, ['Builder', 'builder-a', 'Chip', 'builder-a']);
  assert.equal(db.queries[0].sql.includes('builder-a'), false, 'IDs must be bound, not interpolated');
});

test('unavailable, disabled, demo and unreviewed profiles return the same not-found result', async () => {
  const blocked = [
    { status: 'suspended' }, { status: 'disabled' }, { status: 'rejected' }, { status: 'deleted' }, { status: 'archived' },
    { status: 'inactive' }, { status: 'unknown' }, { status: '' }, { is_active: false }, { is_deleted: true },
    { is_demo: true }, { demo_session_id: 'demo-a' },
  ];
  for (const patch of blocked) {
    await assert.rejects(getPublicBuilderProfile(database([row('Builder', builder(patch)), row('Chip', chip())]), 'builder-a', { market: null }), error => error.status === 404 && error.message === 'Builder profile not found');
  }
  for (const rows of [[], [row('Builder', builder())], [row('Builder', builder()), row('Chip', chip({ builder_id: 'builder-b' }))], [row('Builder', builder()), row('Chip', chip({ status: 'DRAFT' }))], [row('Builder', builder()), row('Chip', chip({ is_active: 'true' }))]]) {
    await assert.rejects(getPublicBuilderProfile(database(rows), 'builder-a', { market: null }), error => error.status === 404);
  }
});

test('legacy pending profiles require an administrator-published Builder submission', async () => {
  const profile = builder({ status: 'pending' });
  assert.ok(publicBuilder(profile, [chip()]));
  assert.equal(publicBuilder(profile, [chip({ source: 'other' })]), null);
  assert.equal(publicBuilder(profile, [chip({ submission_id: null })]), null);
  assert.equal(publicBuilder(profile, [chip({ status: 'DRAFT' })]), null);
  assert.equal(publicBuilder(profile, [chip({ builder_id: 'builder-b' })]), null);
  for (const status of ['active', 'approved', 'verified', 'VERIFIED']) assert.ok(publicBuilder(builder({ status }), [chip()]));
});

test('public profile rejects executable links and embedded credentials and never falls back to email', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,test', '//example.invalid', 'file:///private', 'https://user:password@example.invalid', 'https://example.invalid/\nfoo', { secret: 'private-key' }]) {
    const profile = publicBuilder(builder({ website: url, github_url: url, twitter_url: url }), [chip()]);
    assert.equal(profile.website, ''); assert.equal(profile.github_url, ''); assert.equal(profile.twitter_url, '');
  }
  const profile = publicBuilder(builder({ company_name: {}, display_name: [], full_name: null, bio: { secret: 'private-key' } }), [chip()]);
  assert.equal(profile.display_name, 'openTILL Builder');
  assert.equal(profile.company_name, ''); assert.equal(profile.bio, '');
  assert.equal(JSON.stringify(profile).includes('private-'), false);
  assert.equal(publicBuilder(builder({ bio: 'a'.repeat(2500) }), [chip()]).bio.length, 2000);
});

test('malformed IDs and malformed persisted records fail closed', async () => {
  const noDatabase = { async query() { assert.fail('Malformed input reached database'); } };
  for (const id of [null, undefined, '', {}, [], 'a'.repeat(101), 'builder-a OR 1=1', '../builder-a', 'builder-a\n']) {
    await assert.rejects(getPublicBuilderProfile(noDatabase, id, { market: null }), error => error.status === 404);
  }
  for (const raw of ['{not JSON', '[]', 'null', '"private-key"']) {
    await assert.rejects(getPublicBuilderProfile(database([{ entity_name: 'Builder', id: 'builder-a', record_json: raw }, row('Chip', chip())]), 'builder-a', { market: null }), error => error.status === 404);
  }
});

test('catalog builder attribution cannot be spoofed or point at a hidden profile', async () => {
  const chips = [chip(), chip({ id: 'chip-b', builder_id: 'builder-b' }), chip({ id: 'chip-invalid', builder_id: 'invalid/id' })];
  const db = database([row('Builder', builder()), row('Builder', builder({ id: 'builder-b', status: 'suspended' })), row('Builder', builder({ id: 'builder-c' }))]);
  const profiles = await publicCatalogBuilders(db, chips);
  assert.deepEqual([...profiles.keys()], ['builder-a']);
  assert.deepEqual(db.queries[0].args, ['Builder', 'builder-a', 'builder-b']);
  const visible = publicChip(chips[0], null, profiles.get('builder-a'));
  assert.equal(visible.builder_id, 'builder-a');
  const hidden = publicChip(chips[1], null, profiles.get('builder-b'));
  assert.equal(hidden.builder_id, undefined); assert.equal(hidden.builder_name, undefined);
  assert.equal(publicChip(chips[0], null, profiles.get('builder-b')).builder_id, undefined);
  const forged = publicChip({ ...chips[0], builder_name: 'Forged public name', public_builder_id: 'builder-b' }, null);
  assert.equal(forged.builder_id, undefined); assert.equal(forged.builder_name, undefined);
  assert.equal(publicChip(chips[1], null, profiles.get('builder-a')).builder_id, undefined);
  const noDatabase = { async query() { assert.fail('Core catalog unexpectedly fetched Builders'); } };
  assert.equal((await publicCatalogBuilders(noDatabase, [chip({ builder_id: null })])).size, 0);
});

test('a checked unavailable Builder cannot advertise purchase or runtime readiness', async () => {
  const ready = chip({ app: { type: 'hosted', url: 'https://apps.example.com/tool', version: '1.0.0', permissions: ['storage'] }, app_tested: true, app_reviewed_by: 'admin-a', app_reviewed_at: '2026-12-06T12:00:00Z', setup_instructions: 'Open the app.' });
  assert.equal(publicChip(ready).runtime_available, true, 'pure projection may be used before account lookup');
  for (const profile of [null, builder({ status: 'suspended' }), builder({ is_active: false }), builder({ is_demo: true })]) {
    const db = database(profile ? [row('Builder', profile)] : []);
    const profiles = await publicCatalogBuilders(db, [ready]);
    const result = publicChip(ready, null, profiles.get(ready.builder_id), { builderEligible: profiles.has(ready.builder_id) });
    assert.equal(result.runtime_available, false); assert.equal(result.purchase_enabled, false); assert.equal(result.activation_available, false);
    assert.match(result.activation_note, /Builder is currently unavailable/);
  }
  const profiles = await publicCatalogBuilders(database([row('Builder', builder())]), [ready]);
  assert.equal(publicChip(ready, null, profiles.get(ready.builder_id), { builderEligible: true }).purchase_enabled, true);
  const core = { ...ready, source: undefined, activation_type: undefined, feature_flags: ['inventory'] };
  assert.equal(publicChip(core, null, null, { builderEligible: false }).purchase_enabled, true, 'core Chips do not depend on Builder profiles');
});
