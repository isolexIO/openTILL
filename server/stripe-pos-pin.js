import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import {get, put, parse, fail, audit, transaction} from './workflow-store.js';
import {stripeMerchantActor} from './stripe-merchant-payments.js';
import {assertInternationalStripeMerchant} from '../shared/stripe-merchant-policy.js';

const validId = /^[A-Za-z0-9_-]{1,100}$/;
const canAuthorize = employee => employee.role === 'merchant_admin' || (['manager', 'cashier'].includes(employee.role) && Array.isArray(employee.permissions) && employee.permissions.includes('process_orders'));
function pinVersion(employee) {
  const value = employee.pin_version ?? 0;
  if (!Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER) throw fail(409, 'Staff PIN version needs administrator review');
  return value;
}
function safe(employee) {
  return {id: employee.id, name: String(employee.full_name || employee.name || 'Staff member'), role: employee.role, has_pin: typeof employee.pin_hash === 'string', pin_version: pinVersion(employee), can_authorize_stripe: Boolean(canAuthorize(employee))};
}
function body(req, keys) {
  const value = req.body;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw fail(400, 'Unsupported staff PIN setup field');
  return value;
}
async function employees(db, merchantId, lock = false) {
  const [rows] = await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Employee' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?" + (lock ? ' FOR UPDATE' : ''), [merchantId]);
  return rows.map(row => ({...parse(row.record_json), id: row.id})).filter(employee => employee.merchant_id === merchantId);
}
function selfState(req, merchant, records) {
  const linked = records.filter(employee => employee.user_id === req.user.id);
  if (linked.length > 1) throw fail(409, 'Multiple staff records are linked to this owner; contact Super Admin');
  const canCreate = req.user.role === 'merchant_owner' && merchant.user_id === req.user.id && linked.length === 0;
  return {linked: linked[0] || null, canCreate};
}

export function createStripePOSPINService({db, hash = value => bcrypt.hash(value, 12), compare = (value, encoded) => bcrypt.compare(value, encoded), now = () => new Date().toISOString(), authorizeMerchant = merchant => assertInternationalStripeMerchant(merchant), auditPrefix = 'stripe'} = {}) {
  if (!db) throw Error('Database required');
  async function status(req) {
    body(req, ['merchant_id']);
    const mid = stripeMerchantActor(req, {setup: true});
    const merchant = await get(db, 'Merchant', mid);
    await authorizeMerchant(merchant, req, db);
    const records = await employees(db, mid), self = selfState(req, merchant, records);
    return {success: true, employees: records.filter(employee => employee.is_active === true).map(safe), self_employee_id: self.linked?.is_active === true ? self.linked.id : null, can_enroll_self: self.canCreate};
  }
  async function setup(req) {
    const input = body(req, ['merchant_id', 'employee_id', 'pin', 'expected_pin_version']);
    const mid = stripeMerchantActor(req, {setup: true});
    if (typeof input.pin !== 'string' || !/^\d{6}$/.test(input.pin)) throw fail(400, 'Choose a six-digit staff PIN');
    if (typeof input.employee_id !== 'string' || !validId.test(input.employee_id)) throw fail(400, 'Choose an active staff member or your owner profile');
    if (!Number.isSafeInteger(input.expected_pin_version) || input.expected_pin_version < 0) throw fail(400, 'Reload staff PIN settings before saving');
    return transaction(db, async conn => {
      // This merchant lock serializes duplicate-PIN checks and owner self-enrollment.
      const merchant = await get(conn, 'Merchant', mid, true);
      await authorizeMerchant(merchant, req, conn);
      const records = await employees(conn, mid, true), self = selfState(req, merchant, records);
      let employee, created = false;
      if (input.employee_id === 'self') {
        if (self.linked) employee = self.linked;
        else {
          if (!self.canCreate) throw fail(403, 'Only the linked merchant owner can enroll their own POS profile');
          created = true;
          employee = {id: crypto.randomUUID(), merchant_id: mid, user_id: req.user.id, full_name: String(req.user.name || merchant.owner_name || 'Merchant owner').slice(0, 160), role: 'merchant_admin', permissions: [], is_active: true, pin_version: 0, created_date: now(), source: 'owner_pos_pin_enrollment'};
        }
      } else employee = records.find(value => value.id === input.employee_id);
      if (!employee || employee.is_active !== true || employee.merchant_id !== mid) throw fail(404, 'Active staff member not found for this merchant');
      if (input.expected_pin_version !== pinVersion(employee)) throw fail(409, 'Staff PIN settings changed. Reload before saving');
      // Disabled staff hashes also reserve their PIN so reactivation cannot create
      // a collision. Nothing about roles, permissions or account status changes.
      for (const other of records) {
        if (other.id !== employee.id && typeof other.pin_hash === 'string' && await compare(input.pin, other.pin_hash)) throw fail(409, 'That PIN is already assigned in this business. Choose another PIN');
      }
      const pin_hash = await hash(input.pin);
      if (!/^\$2[aby]\$12\$/.test(pin_hash)) throw fail(503, 'Secure PIN hashing is unavailable');
      const updated = {...employee, pin_hash, pin_version: pinVersion(employee) + 1, updated_date: now()};
      delete updated.pin;
      await put(conn, 'Employee', updated, !created);
      await audit(conn, req, created ? auditPrefix+'.pos.owner_pin.enrolled' : auditPrefix+'.pos.staff_pin.reset', 'Employee', updated.id, {merchant_id: mid, pin_version: updated.pin_version, owner_profile_created: created});
      return {success: true, employee: safe(updated), unlock_required: true};
    });
  }
  return {status, setup};
}
