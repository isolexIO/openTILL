import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createCustomerAuthRouter, initializeCustomerAuth } from '../customer-auth-routes.js';
import { mapCities } from '../admin-map-geography.js';

test('customer PIN lifecycle and portal isolation using connection-local temporary tables', { skip: process.env.CUSTOMER_AUTH_DB_TEST !== '1' }, async t => {
  const { default: pool } = await import('../db.js');
  const conn = await pool.getConnection();
  t.after(async () => { conn.release(); await pool.end(); });
  // Temporary tables shadow production tables on this connection only.
  await conn.query(`CREATE TEMPORARY TABLE entity_records (entity_name VARCHAR(80),id VARCHAR(100),record_json JSON, PRIMARY KEY(entity_name,id)) ENGINE=InnoDB`);
  await initializeCustomerAuth({ query: (sql, args) => conn.query(sql.replace('CREATE TABLE', 'CREATE TEMPORARY TABLE'), args) });
  const db = { getConnection: async () => ({ query: (...args) => conn.query(...args), beginTransaction: () => conn.beginTransaction(), commit: () => conn.commit(), rollback: () => conn.rollback(), release() {} }) };
  let time = Date.now();
  const sent = [];
  let rejectMail = false;
  const makeApp = () => {
    const app = express(); app.use(express.json());
    app.use(createCustomerAuthRouter({ pool: db, now: () => time, sendCode: async message => { if (rejectMail) throw Object.assign(Error('Email unavailable'), { status: 503 }); sent.push(message); } }));
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
    return app;
  };
  const servers = [];
  async function start() {
    const server = await new Promise(resolve => { const s = makeApp().listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server); return `http://127.0.0.1:${server.address().port}/api/functions/`;
  }
  t.after(async () => { for (const s of servers) await new Promise(resolve => s.close(resolve)); });
  let base = await start();
  const call = async (body, workflow = 'customerAuth') => {
    const response = await fetch(base + workflow, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json(), cache: response.headers.get('cache-control') };
  };
  const insert = (entity, record) => conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', [entity, record.id, JSON.stringify(record)]);
  const mapRows = async () => {
    const [rows] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='AdminMapLocation'");
    return rows.map(row => typeof row.record_json === 'string' ? JSON.parse(row.record_json) : row.record_json);
  };
  const city = mapCities.find(place => place.country === 'US' && place.name === 'Toledo' && place.region === 'Ohio');
  assert.ok(city);
  const place = { country: 'US', city_id: city.id };
  const identifier = 'alice@example.com';
  await t.test('lookup and new registration send a code without creating a customer or leaking secrets', async () => {
    let r = await call({ action: 'lookup', identifier });
    assert.equal(r.data.can_register, true); assert.equal(r.cache, 'no-store');
    r = await call({ action: 'register', identifier, name: 'Alice', pin: '1234' });
    assert.equal(r.data.verification_code_sent, true); assert.equal(sent.length, 1);
    assert.equal(JSON.stringify(r.data).includes(sent[0].code), false);
    const [rows] = await conn.query("SELECT * FROM entity_records WHERE entity_name='Customer'"); assert.equal(rows.length, 0);
    const [auth] = await conn.query('SELECT * FROM customer_portal_auth');
    assert.notEqual(auth[0].verification_hash, sent[0].code); assert.equal(auth[0].pin_hash, null);
    r = await call({ action: 'lookup', identifier }); assert.equal(r.data.verification_code_sent, true); assert.equal(sent.length, 1);
  });
  let customer;
  await t.test('expired and wrong codes fail; setup is one-use and stores a bcrypt PIN', async () => {
    const setup = { action: 'set_pin', identifier, pin: '1234', signup_location: place };
    let r = await call({ ...setup, verification_code: sent[0].code === '000000' ? '111111' : '000000' }); assert.equal(r.status, 401);
    time += 11 * 60000;
    r = await call({ ...setup, verification_code: sent[0].code }); assert.equal(r.status, 401);
    assert.deepEqual(await mapRows(), []);
    await call({ action: 'lookup', identifier }); assert.equal(sent.length, 2);
    r = await call({ ...setup, verification_code: sent[1].code });
    assert.equal(r.status, 200); customer = r.data.customer;
    assert.equal(customer.name, 'Alice'); assert.equal(customer.duc_balance, 0); assert.equal(r.data.token, undefined);
    const [auth] = await conn.query('SELECT * FROM customer_portal_auth');
    assert.equal(await bcrypt.compare('1234', auth[0].pin_hash), true); assert.equal(auth[0].verification_hash, null);
    r = await call({ action: 'set_pin', identifier, pin: '9999', verification_code: sent[1].code, signup_location: { country: 'CA', city_id: null } }); assert.equal(r.status, 409);
    r = await call({ action: 'register', identifier, name: 'Other', pin: '9999' }); assert.equal(r.status, 409);
  });
  await t.test('only the verified customer is tagged, independently of the public customer profile', async () => {
    const subject = 'Customer:' + customer.id;
    const id = 'map-' + createHash('sha256').update(subject).digest('hex');
    const rows = await mapRows();
    assert.equal(rows.length, 1);
    const { updated_at, ...stored } = rows[0];
    assert.ok(Number.isFinite(Date.parse(updated_at)));
    assert.deepEqual(stored, { id, subject, ...place, source: 'signup', version: 1 });
    const [[record]] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=?', ['Customer', customer.id]);
    const profile = typeof record.record_json === 'string' ? JSON.parse(record.record_json) : record.record_json;
    for (const obj of [customer, profile]) {
      assert.doesNotMatch(JSON.stringify(obj), /"signup_location"|"city_id"|"latitude"|"longitude"/);
    }
  });
  await t.test('wrong PIN attempts persist across router restarts and lock the account', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await call({ action: 'login', identifier, pin: '9999' })).status, 401);
    base = await start();
    assert.equal((await call({ action: 'login', identifier, pin: '1234' })).status, 429);
    time += 16 * 60000;
    const r = await call({ action: 'login', identifier: 'ALICE@EXAMPLE.COM', pin: '1234' });
    assert.equal(r.status, 200); assert.equal(r.data.customer.id, customer.id);
  });
  await t.test('history only includes this customer and returns safe numeric totals', async () => {
    await insert('Order', { id: 'own', customer_id: customer.id, total: '15.50', payment_method: 'cash', internal_notes: 'private', items: [{ name: 'Tea', quantity: 2, cost: 1 }] });
    await insert('Order', { id: 'other', customer_id: 'somebody-else', total: 999 });
    const r = await call({ action: 'login', identifier, pin: '1234' });
    assert.equal(r.data.orders.length, 1); assert.equal(r.data.orders[0].total, 15.5); assert.equal(r.data.orders[0].item_count, 2);
    assert.equal(r.data.orders[0].internal_notes, undefined); assert.equal(r.data.orders[0].items[0].cost, undefined);
  });
  await t.test('portal requires PINs and isolates merchant links by customer', async () => {
    await insert('Merchant', { id: 'm1', business_name: 'Tea Shop', status: 'active', stripe_secret: 'private' });
    await insert('CustomerMerchantLink', { id: 'other-link', customer_id: 'someone-else', merchant_id: 'm1' });
    const portal = body => call({ customer_id: customer.id, pin: '1234', ...body }, 'manageCustomerPortal');
    assert.equal((await portal({ action: 'get_portal_data', pin: '9999' })).status, 401);
    let r = await portal({ action: 'search_merchants', query: 'Tea' }); assert.deepEqual(r.data.merchants, [{ id: 'm1', business_name: 'Tea Shop' }]);
    r = await portal({ action: 'add_merchant', merchant_id: 'm1' }); assert.equal(r.data.linked_merchants.length, 1);
    const link = r.data.linked_merchants[0]; assert.equal(link.link_type, 'added');
    r = await portal({ action: 'add_merchant', merchant_id: 'm1' }); assert.equal(r.data.linked_merchants.length, 1);
    assert.equal((await portal({ action: 'remove_merchant', link_id: 'other-link' })).status, 404);
    r = await portal({ action: 'remove_merchant', link_id: link.id }); assert.equal(r.data.linked_merchants.length, 0);
    r = await portal({ action: 'get_portal_data' }); assert.ok(r.data.referral_code);
  });
  time += 60001;
  await t.test('existing phone customers keep PINs and legacy credential JSON is scrubbed', async () => {
    await insert('Customer', { id: 'legacy', name: 'Legacy', email: 'legacy@example.com', phone: '+1 (555) 123-4567', pin: '4567', verification_code: 'secret' });
    let r = await call({ action: 'lookup', identifier: '15551234567' }); assert.equal(r.data.pin_set, true);
    r = await call({ action: 'login', identifier: 'legacy@example.com', pin: '4567' }); assert.equal(r.data.customer.id, 'legacy'); assert.equal(r.data.customer.pin, undefined);
    const [rows] = await conn.query("SELECT record_json FROM entity_records WHERE id='legacy'");
    const value = typeof rows[0].record_json === 'string' ? JSON.parse(rows[0].record_json) : rows[0].record_json;
    assert.equal(value.pin, undefined); assert.equal(value.verification_code, undefined);
  });
  await t.test('existing customers need email verification to set their first PIN', async () => {
    await insert('Customer', { id: 'setup', name: 'Setup', email: 'setup@example.com', phone: '5557771234' });
    let r = await call({ action: 'lookup', identifier: '5557771234' }); assert.equal(r.data.verification_code_sent, true); assert.equal(sent.at(-1).to, 'setup@example.com');
    r = await call({ action: 'set_pin', identifier: '5557771234', pin: '6789', verification_code: sent.at(-1).code }); assert.equal(r.data.customer.id, 'setup');
    r = await call({ action: 'login', identifier: 'setup@example.com', pin: '6789' }); assert.equal(r.status, 200);
    await insert('Customer', { id: 'no-email', phone: '5550001234' });
    assert.equal((await call({ action: 'lookup', identifier: '5550001234' })).status, 400);
  });
  await t.test('mail failure rolls back registration, ambiguous identifiers fail closed', async () => {
    rejectMail = true;
    assert.equal((await call({ action: 'register', identifier: 'fail@example.com', name: 'Fail', pin: '1234' })).status, 503);
    rejectMail = false;
    assert.equal((await call({ action: 'lookup', identifier: 'fail@example.com' })).data.can_register, true);
    await insert('Customer', { id: 'duplicate', email: 'setup@example.com' });
    assert.equal((await call({ action: 'lookup', identifier: 'setup@example.com' })).status, 409);
    assert.equal((await call({ action: 'register', identifier: '5552221234', name: 'Phone', pin: '1234' })).status, 400);
  });
});
