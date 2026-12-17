import {Router} from 'express';
import bcrypt from 'bcryptjs';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {staffWorkflowError} from './employee-public.js';
import {audit, fail, get, parse, route} from './workflow-store.js';
import {issueStripeStaffProof, requireStripeStaffProof, revokeStripeStaffProof} from './stripe-staff-proof.js';

const stationRoles = new Set(['merchant_owner', 'merchant_admin', 'merchant_manager']);
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const denyPIN = () => fail(401, 'Invalid staff PIN or cashier access unavailable.');
const noStore = (_req, res, next) => {res.set('Cache-Control', 'no-store'); next();};
const staffRoute = handler => route(async req => {
  try {return await handler(req);}
  catch (error) {throw staffWorkflowError(error);}
});

// A staff PIN can only unlock an existing live merchant session. It never
// establishes a platform login, changes the account role or switches tenants.
function liveMerchant(req) {
  const user = req.user, profile = parse(user.profile);
  const mid = user.merchant_id || profile.merchant_id || profile.merchantId;
  if (!user.id || user.status !== 'active' || !stationRoles.has(user.role) ||
      req.actor || req.merchantPreview || req.merchantContext || req.demoSession ||
      user.is_impersonating || user.demo_session || profile.is_demo || profile.demo_session_id ||
      !validId(mid) || [profile.merchant_id, profile.merchantId].some(id => id && id !== mid)) {
    throw fail(403, 'An active merchant station session is required.');
  }
  return mid;
}

// Failed attempts are shared across stations. Changing IPs cannot reset a
// signed-in user's limit and changing accounts cannot reset the site's limit.
function reserveAttempt(attempts, req, merchantId) {
  const now = Date.now(), cutoff = now - 15 * 60 * 1000;
  const keys = [JSON.stringify([merchantId, 'ip', req.ip]), JSON.stringify([merchantId, 'user', req.user.id])];
  const windows = keys.map(key => (attempts.get(key) || []).filter(t => t > cutoff));
  if (windows.some(times => times.length >= 5)) throw fail(429, 'Too many PIN attempts. Try again later.');
  keys.forEach((key, index) => attempts.set(key, [...windows[index], now]));
  if (attempts.size > 3000) {
    for (const [key, times] of attempts) if (times.at(-1) <= cutoff) attempts.delete(key);
  }
  return () => keys.forEach(key => attempts.delete(key));
}

async function registeredStation(db, mid, stationId) {
  const [rows] = await db.query(
    "SELECT id,record_json FROM entity_records WHERE entity_name='Station' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND (id=? OR JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.station_id'))=?) LIMIT 2",
    [mid, stationId, stationId]);
  const station = rows.length === 1 ? {...parse(rows[0].record_json), id: rows[0].id} : null;
  if (!station || !validId(station.id) || station.merchant_id !== mid || station.is_active !== true ||
      (station.id !== stationId && station.station_id !== stationId)) {
    throw fail(403, 'Select an active registered POS station for this merchant.');
  }
  return station.id;
}

export function createStationUnlockRouter(db = pool) {
  const router = Router(), attempts = new Map();
  router.post('/api/functions/unlockPOSStation', noStore, requireAuth, staffRoute(async req => {
    const merchantId = liveMerchant(req);
    const input = req.body;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => !['merchant_id', 'station_id', 'pin'].includes(key)) ||
        !validId(input.merchant_id) || !validId(input.station_id) ||
        typeof input.pin !== 'string' || !/^\d{6}$/.test(input.pin)) {
      throw fail(400, 'Merchant, station and six-digit staff PIN required.');
    }
    if (input.merchant_id !== merchantId) throw fail(403, 'Merchant access denied.');
    const merchant = await get(db, 'Merchant', merchantId);
    if (merchant?.id !== merchantId || merchant.status !== 'active' || merchant.is_demo || merchant.demo_session_id) {
      throw fail(403, 'An active live merchant is required.');
    }
    const stationId = await registeredStation(db, merchantId, input.station_id);
    const clearAttempts = reserveAttempt(attempts, req, merchantId);
    const [rows] = await db.query(
      "SELECT id,record_json FROM entity_records WHERE entity_name='Employee' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?",
      [merchantId]);
    let employee;
    for (const row of rows) {
      const candidate = {...parse(row.record_json), id: row.id};
      if (candidate.merchant_id !== merchantId || candidate.is_active !== true || typeof candidate.pin_hash !== 'string') continue;
      if (await bcrypt.compare(input.pin, candidate.pin_hash)) {
        if (employee) throw denyPIN(); // Never pick a cashier from ambiguous legacy records.
        employee = candidate;
      }
    }
    if (!employee || !validId(employee.id)) throw denyPIN();
    const proof = await issueStripeStaffProof(req, {merchantId, stationId, employee, db});
    if (!proof) throw denyPIN();
    // Re-read the live employee and session after the bcrypt work. A concurrent
    // role change, PIN reset, lock or second unlock must invalidate this result.
    const cashier = await requireStripeStaffProof({...req, body: {staff_proof: proof}}, {merchantId, stationId, db});
    await audit(db, req, 'staff_pin_verified', 'Employee', cashier.employeeId, {merchant_id: merchantId, station_id: stationId});
    clearAttempts();
    return {
      success: true,
      user: {id: cashier.employeeId, merchant_id: merchantId, full_name: String(employee.full_name || employee.name || 'Cashier'),
        role: cashier.role, permissions: cashier.permissions},
      stripe_staff_proof: proof,
    };
  }));
  router.post('/api/functions/revokeStripeStaffProof', noStore, requireAuth, staffRoute(async req => {
    liveMerchant(req);
    return revokeStripeStaffProof(req, {db});
  }));
  return router;
}
export default createStationUnlockRouter();
