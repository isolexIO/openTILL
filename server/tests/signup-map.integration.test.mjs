import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdminPlatformMapService } from '../admin-platform-map.js';
import { saveSignupLocation } from '../signup-location.js';
import { mapCities } from '../admin-map-geography.js';

test('private MySQL map groups wallet and PIN registrations once, with the selected place',
  { skip: process.env.SIGNUP_MAP_DB_TEST !== '1' }, async t => {
    const { default: pool } = await import('../db.js');
    const conn = await pool.getConnection();
    t.after(async () => { conn.destroy(); await pool.end(); });
    // Same connection throughout. Each temporary table shadows its live
    // namesake before the first insert or account lookup.
    await conn.query(`CREATE TEMPORARY TABLE users (
      id CHAR(36) PRIMARY KEY,name VARCHAR(80),role VARCHAR(64),status VARCHAR(30),profile JSON
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TEMPORARY TABLE entity_records (
      entity_name VARCHAR(80),id VARCHAR(100),record_json JSON,PRIMARY KEY(entity_name,id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TEMPORARY TABLE customer_portal_wallet_links (
      user_id CHAR(36) PRIMARY KEY,customer_id VARCHAR(100) NOT NULL UNIQUE,merchant_id VARCHAR(100)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    const place = { country: 'US', city_id: mapCities.find(c => c.name === 'Toledo' && c.region === 'Ohio').id };
    const req = { user: { id: 'operator', role: 'super_admin', status: 'active', profile: {} }, body: {} };
    const service = createAdminPlatformMapService({ db: conn });
    await conn.query("INSERT INTO users VALUES ('wallet','Test','customer','active','{}'),('shop','Test shop','merchant_owner','active','{}')");
    await conn.query("INSERT INTO entity_records VALUES ('Customer','rewards','{}'),('Merchant','business',JSON_OBJECT('user_id','shop'))");
    await saveSignupLocation(conn, 'Customer', 'rewards', place);
    await saveSignupLocation(conn, 'user', 'shop', { country: 'CA' });
    assert.equal((await service.snapshot(req)).total, 3);
    await conn.query("INSERT INTO customer_portal_wallet_links VALUES ('wallet','rewards',NULL)");
    const linked = await service.snapshot(req);
    assert.equal(linked.total, 2);
    assert.equal(linked.mapped, 2);
    assert.deepEqual(linked.markers.find(m => m.key === place.city_id).roles, { customers: 1 });
    assert.deepEqual(linked.markers.find(m => m.key === 'country-CA').roles, { merchants: 1 });
    assert.equal(await saveSignupLocation(conn, 'user', 'shop', place), false);
    const matches = await service.accounts({ ...req, body: { query: 'Test' } });
    assert.equal(matches.items.length, 2);
    assert.ok(matches.items.every(item => item.source === 'signup'));
    assert.equal(matches.items.find(item => item.type === 'merchants').location.country, 'CA');
  });
