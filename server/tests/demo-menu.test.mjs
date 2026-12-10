import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoMenuInput, setupDemoMenu } from '../demo-menu.js';

function database({ failAudit = false } = {}) {
  let records = [
    { entity: 'Merchant', record: { id: 'm1', owner_email: 'Owner@example.com' } },
    { entity: 'Merchant', record: { id: 'm2', owner_email: 'other@example.com' } },
    { entity: 'Product', record: { id: 'custom', merchant_id: 'm1', name: 'Custom', price: 123 } },
  ];
  let pending;
  let releases = 0;
  const conn = {
    async beginTransaction() { pending = structuredClone(records); },
    async query(sql, args = []) {
      if (sql.startsWith('SELECT')) {
        const selected = sql.includes("entity_name IN")
          ? pending.filter(item => ['Department', 'Product'].includes(item.entity) && item.record.merchant_id === args[0])
          : pending.filter(item => item.entity === 'Merchant' && (!args.length || item.record.id === args[0]));
        return [selected.map(item => ({ id: item.record.id, entity_name: item.entity, record_json: JSON.stringify(item.record) }))];
      }
      if (sql.startsWith('INSERT INTO entity_records')) {
        assert.ok(!pending.some(item => item.entity === args[0] && item.record.id === args[1]), 'duplicate ID');
        pending.push({ entity: args[0], record: JSON.parse(args[2]) });
      } else if (sql.startsWith('INSERT INTO audit_logs')) {
        if (failAudit) throw new Error('Audit unavailable');
        assert.equal(args[0], 'admin');
      } else assert.fail(sql);
      return [{ affectedRows: 1 }];
    },
    async commit() { records = pending; },
    async rollback() { pending = null; },
    release() { releases++; },
  };
  return { getConnection: async () => conn, records: () => records, releases: () => releases };
}

test('validates selector and menu type before requesting a connection', () => {
  for (const body of [{}, { email: 'bad' }, { merchant_id: 'm', menu_type: 'unknown' },
    { merchant_id: 'm', menu_type: '__proto__' }, { merchant_id: 'x'.repeat(101) }]) {
    assert.throws(() => demoMenuInput(body), { status: 400 });
  }
  assert.deepEqual(demoMenuInput({ email: ' Owner@Example.com ' }),
    { email: 'owner@example.com', merchantId: '', menuType: 'restaurant' });
});

test('both menus create usable tenant-scoped catalogs and preserve existing data on retries', async () => {
  for (const menuType of ['restaurant', 'retail']) {
    const db = database();
    const first = await setupDemoMenu(db, { email: 'owner@example.com', menu_type: menuType }, 'admin', 'ip');
    assert.deepEqual(first.stats, { departments: 10, products: 20 });
    const demoRecords = db.records().filter(item => item.record.is_demo);
    assert.equal(demoRecords.length, 30);
    assert.ok(demoRecords.every(item => item.record.merchant_id === 'm1'));
    assert.ok(demoRecords.filter(item => item.entity === 'Product').every(item =>
      item.record.price > 0 && item.record.pos_mode[0] === menuType &&
      demoRecords.some(dept => dept.entity === 'Department' && dept.record.name === item.record.department)));
    const before = structuredClone(db.records());
    const retry = await setupDemoMenu(db, { merchant_id: 'm1', menu_type: menuType }, 'admin', 'ip');
    assert.deepEqual(retry.stats, { departments: 0, products: 0 });
    assert.deepEqual(db.records(), before);
    assert.equal(db.releases(), 2);
  }
});

test('unknown and conflicting merchant selectors fail without writes', async () => {
  for (const [body, status] of [[{ merchant_id: 'missing' }, 404],
    [{ email: 'missing@example.com' }, 404], [{ merchant_id: 'm2', email: 'owner@example.com' }, 400]]) {
    const db = database();
    const before = structuredClone(db.records());
    await assert.rejects(setupDemoMenu(db, body, 'admin', 'ip'), { status });
    assert.deepEqual(db.records(), before);
    assert.equal(db.releases(), 1);
  }
});

test('audit failure rolls back the entire catalog', async () => {
  const db = database({ failAudit: true });
  const before = structuredClone(db.records());
  await assert.rejects(setupDemoMenu(db, { merchant_id: 'm1' }, 'admin', 'ip'), /Audit unavailable/);
  assert.deepEqual(db.records(), before);
  assert.equal(db.releases(), 1);
});
