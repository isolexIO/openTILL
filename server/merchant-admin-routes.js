import {assertMerchantGatewaySettingsChange} from './payment-gateway-settings.js';
import {assertDedicatedCurrencyChange} from './merchant-currency-guard.js';
import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
const admins = new Set(['super_admin', 'root_admin', 'admin']);
const merchantRoles = new Set(['merchant_owner', 'merchant_admin', 'merchant_manager']);
const parse = value => typeof value === 'string' ? JSON.parse(value) : (value || {});
const fail = (res, status, error) => res.status(status).json({ success: false, error });
const safeSettings = new Set(['timezone','currency','tax_rate','customer_display','age_verification','kitchen_display','hardware','solana_pay']);
const safeMerchantFields = new Set(['business_name','display_name','phone','website','address','city','state','zip_code']);
function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function authorized(req, id) {
  if (admins.has(req.user.role)) return true;
  const profile = parse(req.user.profile);
  return merchantRoles.has(req.user.role) && String(profile.merchant_id || profile.merchantId || '') === id;
}
router.post('/api/functions/manageMerchantAdmin', requireAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    const action = String(body.action || '');
    const merchantId = String(body.merchant_id || '').trim();
    if (!['get','update'].includes(action)) return fail(res, 400, 'Unsupported action');
    if (!merchantId || merchantId.length > 100) return fail(res, 400, 'Valid merchant_id required');
    if (!authorized(req, merchantId)) return fail(res, 403, 'Merchant administrator permission required');
    if (action === 'get') {
      const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', ['Merchant',merchantId]);
      if (!rows.length) return fail(res, 404, 'Merchant not found');
      return res.json({ success:true, merchant:parse(rows[0].record_json) });
    }
    if (!plainObject(body.data)) return fail(res,400,'data must be an object');
    const data = body.data;
    const changes = {};
    for (const key of safeMerchantFields) if (Object.hasOwn(data,key)) {
      if (typeof data[key] !== 'string' || data[key].length > 500) return fail(res,400,`Invalid ${key}`);
      changes[key] = data[key].trim();
    }
    if (Object.hasOwn(data,'settings')) {
      if (!plainObject(data.settings)) return fail(res,400,'settings must be an object');
      for (const [key,value] of Object.entries(data.settings)) {
        if (!safeSettings.has(key)) continue; // Ignore legacy settings outside this reviewed allowlist.
        if (JSON.stringify(value)?.length > 10000) return fail(res,400,`Invalid ${key} size`);
        if (key === 'tax_rate' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)) return fail(res,400,'tax_rate must be between 0 and 1');
        if (['timezone','currency'].includes(key) && (typeof value !== 'string' || value.length > 100)) return fail(res,400,`Invalid ${key}`);
        if (['customer_display','age_verification','kitchen_display','hardware','solana_pay'].includes(key) && !plainObject(value)) return fail(res,400,`Invalid ${key}`);
      }
      changes.settings = Object.fromEntries(Object.entries(data.settings).filter(([key]) => safeSettings.has(key)));
    }
    if (!Object.keys(changes).length) return fail(res,400,'No supported changes supplied');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE',['Merchant',merchantId]);
      if (!rows.length) { await conn.rollback(); return fail(res,404,'Merchant not found'); }
      const old = parse(rows[0].record_json);
      const updated = { ...old, ...changes, id:merchantId, updated_date:new Date().toISOString() };
      if (changes.settings) updated.settings = { ...(plainObject(old.settings) ? old.settings : {}), ...changes.settings };
      assertDedicatedCurrencyChange(old,updated);
      await assertMerchantGatewaySettingsChange(req,old.settings,updated.settings,conn);
      await conn.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?',[JSON.stringify(updated),'Merchant',merchantId]);
      await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[req.user.id,'merchant_settings_update','Merchant',merchantId,req.ip,JSON.stringify({ fields:Object.keys(changes), settings_fields:Object.keys(changes.settings || {}) })]);
      await conn.commit();
      return res.json({ success:true, merchant:updated });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } catch (error) { next(error); }
});
export default router;
