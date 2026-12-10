import test from 'node:test';
import assert from 'node:assert/strict';
import {CHIP_ID, LEGACY_CHIP_ID, newStripeChip, runStripeChipSeed, stripeSeedPlan} from '../scripts/seed-stripe-chip.mjs';
import {chipTerms,assertChipMerchantEligibility} from '../../shared/chip-policy.js';

const actorId = '12345678-1234-1234-1234-123456789abc';
const now = '2026-12-03T15:00:00.000Z';
const backupResult = {path: '/private/backups/stripe-seed.json', sha256: 'a'.repeat(64)};

function database({chips = [], gateway = null, role = 'super_admin', failAudit = false, purchaseRefs = [], entityRefs = []} = {}) {
  let state = {chips: structuredClone(chips), gateway: structuredClone(gateway), audits: []};
  let before;
  const calls = [];
  return {
    calls,
    get state() { return state; },
    async beginTransaction() { calls.push('BEGIN'); before = structuredClone(state); },
    async commit() { calls.push('COMMIT'); before = null; },
    async rollback() { calls.push('ROLLBACK'); if (before) state = before; before = null; },
    async query(sql, args = []) {
      calls.push(sql);
      if (sql.startsWith('SELECT GET_LOCK')) return [[{acquired: 1}]];
      if (sql.startsWith('SELECT RELEASE_LOCK') || sql.startsWith('SET TRANSACTION')) return [[]];
      if (sql.startsWith('SELECT id,role,status FROM users')) return [[{id: actorId, role, status: 'active'}]];
      if (sql.startsWith('SELECT id FROM chip_purchase_orders')) {assert.match(sql,/chip_id=\? LIMIT 1 FOR UPDATE$/);return [purchaseRefs];}
      if (sql.startsWith('SELECT id,entity_name FROM entity_records')) {assert.match(sql,/LIMIT 1 FOR UPDATE$/);assert.deepEqual(args,[LEGACY_CHIP_ID,LEGACY_CHIP_ID]);return [entityRefs];}
      if (sql.startsWith('SELECT id,record_json FROM entity_records')) {
        assert.match(sql, /WHERE entity_name='Chip'.*FOR UPDATE$/);
        return [structuredClone(state.chips)];
      }
      if (sql.startsWith('SELECT provider,enabled,version')) {
        assert.match(sql, /WHERE provider='stripe' FOR UPDATE$/);
        return [state.gateway ? [structuredClone(state.gateway)] : []];
      }
      if (sql.startsWith('INSERT INTO entity_records')) {
        assert.equal(args[0], 'Chip');
        assert.ok(!state.chips.some(row => row.id === args[1]));
        state.chips.push({id: args[1], record_json: args[2]}); return [{affectedRows: 1}];
      }
      if (sql.startsWith('UPDATE entity_records SET record_json=')) {
        assert.match(sql,/WHERE entity_name='Chip' AND id=\?$/);
        const row=state.chips.find(row=>row.id===args[1]);assert.ok(row);row.record_json=args[0];return [{affectedRows:1}];
      }
      if (sql.startsWith('INSERT INTO card_gateway_availability')) {
        assert.equal(state.gateway, null); assert.equal(args[0], 'stripe');
        state.gateway = {provider: args[0], enabled: args[1], version: args[2], updated_by: args[3]};
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('UPDATE card_gateway_availability')) {
        assert.equal(args[1], 'stripe'); assert.equal(args[2], state.gateway.version);
        state.gateway = {...state.gateway, enabled: 1, version: state.gateway.version + 1, updated_by: args[0]};
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        if (failAudit) throw Error('audit unavailable');
        state.audits.push(args); return [{affectedRows: 1}];
      }
      throw Error(`Unexpected query ${sql}`);
    },
  };
}

test('openTILL PAY is a $25 USD monthly NFT subscription available in the US and other supported countries', () => {
  const chip = newStripeChip(now);
  assert.equal(chip.id, CHIP_ID);
  assert.equal(chip.name, 'openTILL PAY');
  assert.equal(chip.billing_type, 'RECURRING');
  assert.equal(chip.interval, 'MONTH');
  assert.equal(chip.price_usd, '25');
  assert.equal(chip.pricing_currency, 'USD');
  assert.equal(chip.require_chip_nft, true);
  assert.equal(chipTerms(chip).usd_amount, '25');
  assert.equal(chipTerms(chip).recurring, true);
  assert.equal(chipTerms(chip).included, false);
  assert.deepEqual(chip.feature_flags, ['stripe_payments']);
  assert.match(chip.long_description, /US or another supported country/);
  assert.doesNotMatch(chip.long_description, /U.S. merchants cannot|outside the United States/);
  assert.match(chip.long_description, /Solana network fees/);
  assert.doesNotThrow(()=>assertChipMerchantEligibility(chip,{status:'active',country:'US'}));
  assert.throws(()=>assertChipMerchantEligibility(chip,{status:'active',country:'US',is_demo:true}));
});

test('default dry run plans missing rows without backup, audit or mutation', async () => {
  const db = database();
  const result = await runStripeChipSeed(db, {backupWriter: () => { throw Error('must not run'); }, now});
  assert.equal(result.mode, 'dry-run'); assert.equal(result.chip_action, 'created');
  assert.equal(result.gateway_action, 'created');
  assert.deepEqual(db.state, {chips: [], gateway: null, audits: []});
  assert.ok(db.calls.includes('ROLLBACK')); assert.ok(!db.calls.includes('COMMIT'));
  assert.ok(db.calls.at(-1).startsWith('SELECT RELEASE_LOCK'));
});

test('apply backs up before any mutation, audits atomically, and repetition is an exact no-op', async () => {
  const db = database(); let backups = 0;
  const backupWriter = async payload => {
    backups++;
    assert.deepEqual(db.state, {chips: [], gateway: null, audits: []});
    assert.deepEqual(payload.before, {chip: null, gateway: null});
    assert.equal(payload.proposed.created_chip.billing_type, 'RECURRING');
    assert.equal(payload.proposed.created_chip.recurring_price_usd, '25');
    assert.equal(payload.proposed.gateway.enabled, 1);
    return backupResult;
  };
  const first = await runStripeChipSeed(db, {apply: true, actorId, backupWriter, now});
  assert.equal(first.changed, true); assert.equal(db.state.chips.length, 1);
  assert.equal(db.state.gateway.enabled, 1); assert.equal(db.state.audits.length, 1);
  assert.equal(db.state.audits[0][1], 'deployment.stripe_chip.seeded');
  const saved = structuredClone(db.state);
  const second = await runStripeChipSeed(db, {apply: true, actorId, backupWriter, now});
  assert.equal(second.changed, false); assert.equal(backups, 1);
  assert.equal(second.existing_terms_need_review, false);
  assert.deepEqual(db.state, saved);
});

test('existing Free, Included or paid Stripe Chips are preserved without repricing prior obligations', async () => {
  for (const billing_type of ['FREE', 'INCLUDED', 'ONE_TIME', 'RECURRING']) {
    const chip = {id: 'existing-123', name: 'Card suite', billing_type, price_usd: '149.99', recurring_price_usd: '7.50', status: 'DRAFT', feature_flags: ['stripe_payments', 'north_payments']};
    const row = {id: chip.id, record_json: JSON.stringify(chip)};
    const oldGateway = {provider: 'stripe', enabled: 0, version: 7, updated_by: 'original-admin'};
    const db = database({chips: [row], gateway: oldGateway});
    const result = await runStripeChipSeed(db, {apply: true, actorId, now, backupWriter: async payload => {
      assert.equal(payload.preserved_chip_id, chip.id);
      assert.equal(payload.proposed.created_chip, null);
      assert.deepEqual(payload.before.gateway, oldGateway);
      return backupResult;
    }});
    assert.equal(result.chip_action, 'preserved'); assert.equal(result.gateway_action, 'enabled');
    assert.equal(result.existing_terms_need_review, true);
    assert.equal(db.state.gateway.version, 8); assert.deepEqual(db.state.chips, [row]);
  }
});
test('an existing renamed openTILL PAY entry is preserved rather than duplicating its subscription',()=>{
 const chip={name:'openTILL PAY',billing_type:'RECURRING',recurring_price_usd:'19',interval:'MONTH',pricing_currency:'USD'};
 const plan=stripeSeedPlan([{id:'existing-pay',record_json:chip}],null,now);
 assert.equal(plan.chip_action,'preserved');assert.equal(plan.chip_id,'existing-pay');assert.equal(plan.chip,null);assert.equal(plan.existing_terms_need_review,true);
});

const legacyDraft={id:LEGACY_CHIP_ID,name:'openTILL Pay',status:'DRAFT',is_active:false,billing_type:'ONE_TIME',price_usd:'1',pricing_currency:'USD',feature_flags:['chain_link'],mints_count:0,created_date:'2026-10-01T00:00:00.000Z'};
test('the exact unused legacy draft is backed up and migrated in place without minting or repricing a purchase',async()=>{
 const row={id:legacyDraft.id,record_json:JSON.stringify(legacyDraft)},db=database({chips:[row],gateway:{provider:'stripe',enabled:0,version:2}});
 let backups=0;
 const result=await runStripeChipSeed(db,{apply:true,actorId,now,backupWriter:async payload=>{
  backups++;assert.deepEqual(payload.before.chip,row);assert.equal(payload.proposed.created_chip,null);assert.equal(payload.proposed.updated_chip.id,LEGACY_CHIP_ID);assert.deepEqual(db.state.chips,[row]);return backupResult;
 }});
 assert.equal(result.chip_action,'migrated_unused_draft');assert.equal(result.existing_terms_need_review,false);assert.equal(db.state.chips.length,1);
 const changed=JSON.parse(db.state.chips[0].record_json);assert.equal(changed.id,LEGACY_CHIP_ID);assert.equal(changed.name,'openTILL PAY');assert.equal(changed.created_date,legacyDraft.created_date);assert.deepEqual(changed.feature_flags,['stripe_payments']);assert.equal(chipTerms(changed).usd_amount,'25');assert.equal(chipTerms(changed).interval,'MONTH');
 assert.ok(!db.calls.some(sql=>sql.startsWith('INSERT INTO chip_purchase_orders')));assert.equal(db.state.audits.length,1);
 const repeat=await runStripeChipSeed(db,{apply:true,actorId,now,backupWriter:async()=>{backups++;return backupResult;}});assert.equal(repeat.changed,false);assert.equal(backups,1);
});
test('any historical purchase or entitlement blocks legacy draft migration before backup or gateway writes',async()=>{
 for(const refs of [{purchaseRefs:[{id:'old-payment',status:'failed'}]},{entityRefs:[{id:'old-install',entity_name:'MotherboardInstall'}]},{entityRefs:[{id:'old-mint',entity_name:'ChipMint'}]}]){
  const row={id:legacyDraft.id,record_json:JSON.stringify(legacyDraft)},db=database({chips:[row],...refs});
  await assert.rejects(runStripeChipSeed(db,{apply:true,actorId,now,backupWriter:async()=>assert.fail('History must stop before backup')}),/history/);
  assert.deepEqual(db.state,{chips:[row],gateway:null,audits:[]});assert.ok(!db.calls.some(sql=>/^(INSERT|UPDATE)/.test(sql)));
 }
});
test('published, active, minted, repriced or differently scoped legacy entries never qualify for migration',()=>{
 for(const change of [{status:'PUBLISHED'},{is_active:true},{mints_count:1},{price_usd:'2'},{billing_type:'FREE'},{merchant_id:'merchant'},{feature_flags:['chain_link','loyalty']}]){
  const plan=stripeSeedPlan([{id:LEGACY_CHIP_ID,record_json:{...legacyDraft,...change}}],null,now);assert.equal(plan.chip_action,'preserved');assert.equal(plan.chip,null);assert.equal(plan.existing_terms_need_review,true);
 }
});

test('ambiguous existing Chips, invalid gateway state and non-admin actors fail closed', async () => {
  const rows = ['stripe-old', 'stripe-new'].map(id => ({id, record_json: {name: id}}));
  assert.throws(() => stripeSeedPlan(rows, null, now), /Multiple/);
  assert.throws(() => stripeSeedPlan([], {enabled: 1, version: -1}, now), /Unexpected/);
  const db = database({role: 'merchant_owner'});
  await assert.rejects(runStripeChipSeed(db, {apply: true, actorId, backupWriter: async () => backupResult, now}), /Super Admin/);
  assert.deepEqual(db.state, {chips: [], gateway: null, audits: []});
});

test('backup failure prevents all writes and audit failure rolls back both catalog and gateway', async () => {
  const db = database();
  await assert.rejects(runStripeChipSeed(db, {apply: true, actorId, now, backupWriter: async () => { throw Error('disk unavailable'); }}), /disk unavailable/);
  assert.ok(!db.calls.some(sql => /^(INSERT|UPDATE)/.test(sql)));
  const db2 = database({failAudit: true});
  await assert.rejects(runStripeChipSeed(db2, {apply: true, actorId, now, backupWriter: async () => backupResult}), /audit unavailable/);
  assert.deepEqual(db2.state, {chips: [], gateway: null, audits: []});
  assert.ok(db2.calls.includes('ROLLBACK'));
});
