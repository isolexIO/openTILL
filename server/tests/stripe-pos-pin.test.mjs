import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {createStripePOSPINService} from '../stripe-pos-pin.js';
import {issueStripeStaffProof, requireStripeStaffProof} from '../stripe-staff-proof.js';
import {createPayPalMerchantTools} from '../paypal-merchant-tools.js';

const merchant = {id: 'merchant-a', user_id: 'owner-a', country: 'CA', status: 'active'};
const owner = {id: 'owner-a', role: 'merchant_owner', status: 'active', merchant_id: merchant.id, name: 'Merchant Owner'};
const req = body => ({user: {...owner}, body: {merchant_id: merchant.id, ...body}, ip: '127.0.0.1'});
const employee = extra => ({id: 'employee-a', merchant_id: merchant.id, user_id: 'staff-a', is_active: true, role: 'cashier', permissions: ['process_orders'], full_name: 'Cashier', pin_version: 0, ...extra});
const encoded = '$2b$12$abcdefghijklmnopqrstuu.b3km82dQP2bnv.OMCDDVlB2dB5Ediq';

function database(records = []) {
  let store = new Map([['Merchant:merchant-a', structuredClone(merchant)], ...records.map(([entity, value]) => [`${entity}:${value.id}`, structuredClone(value)])]);
  let old, auditRows = [];
  return {
    get records() { return store; }, get audits() { return auditRows; },
    async getConnection() { return this; }, release() {},
    async beginTransaction() { old = structuredClone(store); },
    async commit() { old = null; },
    async rollback() { if (old) store = old; old = null; },
    async query(sql, args = []) {
      if (sql.startsWith('SELECT status,profile FROM users WHERE id=?')) return [[{status: 'active', profile: {merchant_id: merchant.id}}]];
      if (sql.startsWith('SELECT id,record_json FROM entity_records WHERE entity_name=? AND id=?')) {
        const value = store.get(`${args[0]}:${args[1]}`);
        return [value ? [{id: args[1], record_json: structuredClone(value)}] : []];
      }
      if (sql.startsWith("SELECT id,record_json FROM entity_records WHERE entity_name='Employee'")) {
        return [[...store].filter(([key, value]) => key.startsWith('Employee:') && value.merchant_id === args[0]).map(([, value]) => ({id: value.id, record_json: structuredClone(value)}))];
      }
      if (sql.startsWith('INSERT INTO entity_records')) {
        assert.ok(!store.has(`${args[0]}:${args[1]}`)); store.set(`${args[0]}:${args[1]}`, JSON.parse(args[2])); return [{affectedRows: 1}];
      }
      if (sql.startsWith('UPDATE entity_records SET record_json=')) {
        assert.ok(store.has(`${args[1]}:${args[2]}`)); store.set(`${args[1]}:${args[2]}`, JSON.parse(args[0])); return [{affectedRows: 1}];
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {auditRows.push(args); return [{affectedRows: 1}];}
      throw Error(`Unexpected query: ${sql}`);
    },
  };
}
const service = (db, extra = {}) => createStripePOSPINService({db, hash: async () => encoded, compare: async () => false, ...extra});

test('PayPal permits US owner PIN enrollment only with active USD merchant, Chip and gateway',async()=>{
 const db=database();db.records.set('Merchant:merchant-a',{...merchant,country:'US',currency:'USD'});
 let chip=true,gateway=true;
 const api=createPayPalMerchantTools({db,chipFor:async()=>chip,gatewayFor:async()=>{if(!gateway)throw Object.assign(Error('Gateway disabled'),{status:403});},pinOptions:{hash:async()=>encoded,compare:async()=>false}});
 const setup=req({employee_id:'self',pin:'734269',expected_pin_version:0});
 chip=false;await assert.rejects(api.pinSetup(setup),{status:403});assert.equal(db.records.size,1);
 chip=true;gateway=false;await assert.rejects(api.pinSetup(setup),{status:403});assert.equal(db.records.size,1);
 gateway=true;db.records.set('Merchant:merchant-a',{...merchant,country:'US',currency:'EUR'});
 await assert.rejects(api.pinSetup(setup),{code:'PAYMENT_CURRENCY_UNSUPPORTED'});
 db.records.set('Merchant:merchant-a',{...merchant,country:'US',currency:'USD'});
 const result=await api.pinSetup(setup);
 assert.equal(result.employee.role,'merchant_admin');assert.equal(db.audits[0][1],'paypal.pos.owner_pin.enrolled');
 assert.equal((await api.pinStatus(req({}))).self_employee_id,result.employee.id);
});

test('openTILL PAY allows a US owner to enroll a PIN without changing staff permissions',async()=>{
 const db=database();db.records.set('Merchant:merchant-a',{...merchant,country:'US',currency:'USD'});
 const result=await service(db).setup(req({employee_id:'self',pin:'734269',expected_pin_version:0}));
 assert.equal(result.employee.role,'merchant_admin');assert.equal(result.employee.has_pin,true);
 assert.equal(db.audits[0][1],'stripe.pos.owner_pin.enrolled');
 const stored=db.records.get('Employee:'+result.employee.id);assert.equal(stored.merchant_id,'merchant-a');assert.equal(stored.pin,undefined);assert.match(stored.pin_hash,/^\$2b\$12\$/);
});

test('PayPal online routing preserves Commerce configuration and requires exact version, owner scope and live USD readiness',async()=>{
 const db=database(),original=db.query.bind(db),preference={preferred_card_provider:'north',version:3,company_id:'keep-company',enabled:true};let updates=0,live=true;
 db.query=async(sql,args)=>{
  if(sql.startsWith('SELECT preferred_card_provider,version FROM moonpay_commerce_configs'))return [[{...preference}]];
  if(sql.startsWith("UPDATE moonpay_commerce_configs SET preferred_card_provider='paypal'")){assert.deepEqual(args,[owner.id,merchant.id]);preference.preferred_card_provider='paypal';preference.version++;updates++;return [{affectedRows:1}];}
  return original(sql,args);
 };
 const api=createPayPalMerchantTools({db,configFor:async(mid)=>{assert.equal(mid,merchant.id);return {environment:live?'live':'sandbox',currency:'USD'};}});
 await assert.rejects(api.routing(req({version:2})),{status:409});
 await assert.rejects(api.routing({...req({version:3}),user:{...owner,merchant_id:'foreign'}}),{status:403});
 live=false;await assert.rejects(api.routing(req({version:3})),{status:409});assert.equal(updates,0);
 live=true;await api.routing(req({version:3}));assert.equal(updates,1);assert.equal(preference.company_id,'keep-company');assert.equal(preference.enabled,true);
 assert.deepEqual(await api.routingStatus(req({})),{success:true,provider:'paypal',version:4});
 await assert.rejects(api.routing(req({version:3})),{status:409});
});

test('linked owner can self-enroll a real bcrypt12 PIN without creating or promoting a user account', async () => {
  const db = database(), api = createStripePOSPINService({db});
  const before = await api.status(req({}));
  assert.equal(before.can_enroll_self, true); assert.deepEqual(before.employees, []);
  const result = await api.setup(req({employee_id: 'self', pin: '783951', expected_pin_version: 0}));
  const record = db.records.get('Employee:' + result.employee.id);
  assert.equal(record.user_id, owner.id); assert.equal(record.merchant_id, merchant.id);
  assert.equal(record.role, 'merchant_admin'); assert.deepEqual(record.permissions, []);
  assert.equal(record.pin_version, 1); assert.equal(bcrypt.getRounds(record.pin_hash), 12);
  assert.equal(await bcrypt.compare('783951', record.pin_hash), true);
  assert.equal(Object.hasOwn(record, 'pin'), false);
  assert.equal(Object.hasOwn(result.employee, 'pin_hash'), false);
  assert.ok(!JSON.stringify(db.audits).includes('783951'));
  assert.ok(!JSON.stringify(db.audits).includes(record.pin_hash));
  assert.deepEqual([...db.records.keys()].sort(), ['Employee:' + record.id, 'Merchant:merchant-a'].sort());
  assert.equal((await api.status(req({}))).can_enroll_self, false);
});

test('existing staff reset changes only PIN fields and rejects stale version and duplicate merchant PIN', async () => {
  const original = employee({role: 'viewer', permissions: ['view_reports'], pin_hash: encoded, pin_version: 4});
  const db = database([['Employee', original]]), api = service(db);
  await api.setup(req({employee_id: original.id, pin: '734268', expected_pin_version: 4}));
  const saved = db.records.get('Employee:' + original.id);
  assert.equal(saved.role, 'viewer'); assert.deepEqual(saved.permissions, ['view_reports']);
  assert.equal(saved.user_id, original.user_id); assert.equal(saved.pin_version, 5);
  await assert.rejects(api.setup(req({employee_id: original.id, pin: '734269', expected_pin_version: 4})), {status: 409});
  db.records.set('Employee:disabled-staff', employee({id: 'disabled-staff', pin_hash: encoded, is_active: false}));
  await assert.rejects(service(db, {compare: async () => true}).setup(req({employee_id: original.id, pin: '734269', expected_pin_version: 5})), /already assigned/);
  assert.equal(db.records.get('Employee:' + original.id).pin_version, 5);
});

test('owner scoping, preview/demo restrictions, staff activation and country policy are enforced', async () => {
  const db = database([['Employee', employee()]]), api = service(db);
  const setup = {employee_id: 'employee-a', pin: '734269', expected_pin_version: 0};
  for (const role of ['merchant_admin', 'merchant_manager', 'staff', 'customer', 'admin']) {
    await assert.rejects(api.setup({...req(setup), user: {...owner, role}}), {status: 403});
  }
  await assert.rejects(api.setup({...req(setup), user: {...owner, merchant_id: 'foreign'}}), {status: 403});
  for (const context of [{actor: {}}, {merchantPreview: {}}, {merchantContext: {}}, {demoSession: {}}]) await assert.rejects(api.setup({...req(setup), ...context}), {status: 403});
  await assert.rejects(api.setup({...req(setup), user: {...owner, is_impersonating: true}}), {status: 403});
  db.records.set('Employee:employee-a', employee({is_active: false}));
  await assert.rejects(api.setup(req(setup)), {status: 404});
  db.records.set('Merchant:merchant-a', {...merchant, country: ''});
  await assert.rejects(api.setup(req(setup)), /legal business country/);
  assert.equal(db.audits.length, 0);
});

test('self enrollment cannot manufacture a profile for an unrelated owner or a Super Admin', async () => {
  const db = database(), api = service(db), setup = {employee_id: 'self', pin: '734269', expected_pin_version: 0};
  db.records.set('Merchant:merchant-a', {...merchant, user_id: 'another-owner'});
  await assert.rejects(api.setup(req(setup)), {status: 403});
  await assert.rejects(api.setup({...req(setup), user: {...owner, role: 'super_admin'}}), {status: 403});
  db.records.set('Employee:employee-a', employee());
  const result = await api.setup({...req({...setup, employee_id: 'employee-a'}), user: {...owner, role: 'super_admin'}});
  assert.equal(result.employee.id, 'employee-a');
  assert.equal(db.records.get('Employee:employee-a').role, 'cashier');
});

test('PIN-only input whitelist rejects role/permission changes, invalid PINs and ambiguous owner links', async () => {
  const db = database(), api = service(db);
  const setup = {employee_id: 'self', pin: '734269', expected_pin_version: 0};
  for (const extra of [{role: 'merchant_admin'}, {permissions: ['manage_users']}, {pin_hash: encoded}]) await assert.rejects(api.setup(req({...setup, ...extra})), {status: 400});
  for (const pin of [123456, '12345', '1234567', 'abcdef']) await assert.rejects(api.setup(req({...setup, pin})), {status: 400});
  db.records.set('Employee:a', employee({id: 'a', user_id: owner.id}));
  db.records.set('Employee:b', employee({id: 'b', user_id: owner.id}));
  await assert.rejects(api.setup(req(setup)), /Multiple staff records/);
  assert.equal(db.audits.length, 0);
});

test('reset invalidates an already-issued station proof even if the PIN hash stays the same', async () => {
  process.env.JWT_SECRET = 'unit-test-only-stripe-pin-proof-secret-over-32-chars';
  const staff = employee({pin_hash: encoded, pin_version: 1, updated_date: '2026-12-03T12:00:00.000Z'});
  const db = database([['Employee', staff], ['Station', {id: 'station-a', merchant_id: merchant.id, is_active: true}]]);
  const now = Date.parse('2026-12-03T15:00:00.000Z');
  const proof = await issueStripeStaffProof(req({}), {merchantId: merchant.id, stationId: 'station-a', employee: staff, db, now});
  const proofRequest = req({staff_proof: proof});
  assert.equal((await requireStripeStaffProof(proofRequest, {merchantId: merchant.id, stationId: 'station-a', db, now})).employeeId, staff.id);
  await service(db).setup(req({employee_id: staff.id, pin: '734269', expected_pin_version: 1}));
  await assert.rejects(requireStripeStaffProof(proofRequest, {merchantId: merchant.id, stationId: 'station-a', db, now}), {status: 403});
});
