import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { route, throttle } from './workflow-store.js';
import { posDiningTables } from './pos-tables.js';

const router = Router();
router.post('/api/functions/posDiningTables', requireAuth, throttle(180), route(req=>posDiningTables(pool,req)));
const roles = new Set(['super_admin', 'root_admin', 'admin', 'merchant_admin', 'merchant_owner', 'merchant_manager', 'staff', 'employee', 'cashier']);
const parse = value => { if (!value) return {}; if (typeof value === 'object') return value; try { return JSON.parse(value); } catch { return {}; } };

router.post('/api/functions/createAuditLog', requireAuth, async (req, res, next) => {
  try {
    if (!roles.has(req.user.role)) return res.status(403).json({ success: false, error: 'POS permission required' });
    const body = req.body || {};
    if (body.action_type !== 'age_verification') return res.status(400).json({ success: false, error: 'Unsupported audit event' });
    const meta = body.metadata || {};
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return res.status(400).json({ success: false, error: 'Invalid metadata' });
    const method = String(meta.method || '');
    const requiredAge = Number(meta.required_age);
    const verifiedAge = Number(meta.verified_age);
    if (!['manual_entry', 'visual_check', 'id_scan'].includes(method) || !Number.isInteger(requiredAge) || requiredAge < 1 || requiredAge > 125 || !Number.isInteger(verifiedAge) || verifiedAge < requiredAge || verifiedAge > 125) {
      return res.status(400).json({ success: false, error: 'Invalid age-verification event' });
    }
    const profile = parse(req.user.profile);
    const merchantId = String(profile.merchant_id || profile.merchantId || req.user.merchant_id || '').slice(0, 100);
    if (!merchantId && !['super_admin', 'root_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ success: false, error: 'Merchant assignment required' });
    const details = {
      event: 'age_verification',
      source: 'pos',
      method,
      required_age: requiredAge,
      verified_age: verifiedAge,
      merchant_id: merchantId || null,
      items: Array.isArray(meta.items) ? meta.items.slice(0, 30).map(v => String(v).slice(0, 100)) : [],
      // No date of birth, document number, ID last four, or browser-provided actor identity.
      claimed_verification: true,
      actor_role: req.user.role,
      actor_email: req.user.email
    };
    await pool.query(
      'INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
      [req.user.id, 'age_verification_claimed', 'Merchant', merchantId || null, req.ip, JSON.stringify(details)]
    );
    res.json({ success: true, logged: true });
  } catch (error) { next(error); }
});

export default router;
