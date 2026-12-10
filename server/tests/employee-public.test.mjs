import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {publicEmployee, publicEntityRecord, staffWorkflowError} from '../employee-public.js';

const staff = {id: 'staff-a', merchant_id: 'merchant-a', full_name: 'Cashier', email: 'cashier@example.test', role: 'cashier', permissions: ['process_orders'], is_active: true, pin: '123456', pin_hash: 'secret-pin-hash', pin_version: 7, password_hash: 'secret-password-hash', session_token: 'secret-session', stripe_staff_proof: 'secret-proof', metadata: {safe_label: 'retain', nonce_hash: 'secret-nonce', accessToken: 'secret-access'}};
const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const helpers = source.slice(source.indexOf('const entityNames = new Set('), source.indexOf('async function writeRecord('));
const handlers = source.slice(source.indexOf("app.get('/api/entities/:entity', entityReadAuth"), source.indexOf('// Batch 74B: scoped, audited, UNPAID'));
assert.ok(helpers.includes('function enforceEntityAccess') && handlers.includes("app.post('/api/entities/:entity/filter'"));

async function request(method, endpoint, {body = {}, user = {id: 'owner-a', role: 'merchant_owner', profile: {merchant_id: 'merchant-a'}}, entity = 'Employee', id = staff.id, query = {}} = {}) {
  const registered = new Map(); let response, responseStatus = 200, failure;
  const fixtures = [staff, {...staff, id: 'staff-b', merchant_id: 'merchant-b'}];
  const context = {
    app: {get: (url, ...callbacks) => registered.set('GET ' + url, callbacks.at(-1)), post: (url, ...callbacks) => registered.set('POST ' + url, callbacks.at(-1))},
    requireAuth: () => {}, publicEntityRecord, effectiveStakingRecord: (_entity, value) => value,
    ownMerchantRead: () => false, assertAdvertisementWrite: () => {},
    pool: {query: async (_sql, args) => [fixtures.filter(item => !args[1] || item.id === args[1]).map(item => ({record_json: structuredClone(item)}))]},
    crypto: {randomUUID: () => 'unused'},
  };
  vm.runInNewContext(helpers + handlers, context);
  await registered.get(method + ' ' + endpoint)({body, user, params: {entity, id}, query}, {status(value) {responseStatus = value; return this;}, json(value) {response = value; return this;}}, error => {failure = error;});
  return {response, status: failure?.status || responseStatus, failure};
}

test('serializer removes nested authentication material while retaining operational employee fields without mutation', () => {
  const value = publicEmployee(staff);
  assert.equal(value.full_name, staff.full_name); assert.equal(value.email, staff.email);
  assert.deepEqual(value.permissions, ['process_orders']); assert.deepEqual(value.metadata, {safe_label: 'retain'});
  for (const field of ['pin', 'pin_hash', 'pin_version', 'password_hash', 'session_token', 'stripe_staff_proof']) assert.equal(Object.hasOwn(value, field), false);
  assert.equal(staff.pin_hash, 'secret-pin-hash');
  const product = {id: 'product-a', metadata: {secret_label: 'not an Employee'}};
  assert.equal(publicEntityRecord('Product', product), product);
});

test('real generic Employee list/filter/get responses remove secrets for owners and Super Admin', async () => {
  for (const user of [{id: 'owner-a', role: 'merchant_owner', profile: {merchant_id: 'merchant-a'}}, {id: 'admin-a', role: 'super_admin'}]) {
    for (const [method, path] of [['GET', '/api/entities/:entity'], ['POST', '/api/entities/:entity/filter'], ['GET', '/api/entities/:entity/:id']]) {
      const result = await request(method, path, {user});
      assert.equal(result.status, 200);
      assert.ok(!JSON.stringify(result.response).includes('secret-'));
      const records = Array.isArray(result.response) ? result.response : [result.response];
      assert.ok(records.length > 0); assert.equal(records[0].full_name, 'Cashier');
      assert.deepEqual([...records[0].permissions], ['process_orders']);
    }
  }
});

test('secret filters and sort keys cannot act as a PIN-hash oracle; tenant access remains enforced', async () => {
  const bySecret = await request('POST', '/api/entities/:entity/filter', {body: {criteria: {pin_hash: 'secret-pin-hash'}}});
  assert.equal(bySecret.response.length, 0);
  const byName = await request('POST', '/api/entities/:entity/filter', {body: {criteria: {full_name: 'Cashier'}, sort: 'pin_hash'}});
  assert.equal(byName.response.length, 1); assert.equal(byName.response[0].id, staff.id);
  const other = await request('GET', '/api/entities/:entity/:id', {id: 'staff-b'});
  assert.equal(other.status, 403);
  const proof = await request('GET', '/api/entities/:entity', {entity: 'StripeStaffSession', user: {role: 'super_admin'}});
  assert.equal(proof.status, 404);
  const map = await request('GET', '/api/entities/:entity', {entity: 'AdminMapLocation', user: {role: 'super_admin'}});
  assert.equal(map.status, 404);
});

test('staff storage errors lose query and cause details before generic logging; safe validation status remains', () => {
  const error = Object.assign(new Error('Query included secret-pin-hash'), {sql: 'INSERT secret-session', cause: {pin: '123456'}});
  const safe = staffWorkflowError(error);
  assert.equal(safe.status, 503); assert.ok(!safe.message.includes('secret-'));
  assert.equal(safe.sql, undefined); assert.equal(safe.cause, undefined);
  const validation = Object.assign(new Error('Choose a six-digit PIN'), {status: 400});
  assert.equal(staffWorkflowError(validation), validation);
});
