import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import pool from './db.js';

const secret = () => {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to a random value of at least 32 characters');
  }
  return process.env.JWT_SECRET;
};
const impersonationRoles = new Set(['super_admin','root_admin']);
export function signMerchantPreviewToken(admin, merchantId, mode = 'read_only') {
  if (!impersonationRoles.has(admin.role)) throw new Error('Super Admin required');
  return jwt.sign({ sub: admin.id, typ: 'merchant_preview', merchant_id: String(merchantId), mode, jti: crypto.randomUUID() }, secret(), { expiresIn: '15m', issuer: 'opentill-smpf', audience: 'merchant-preview' });
}
export function signToken(user, verifiedWallet = null, flock = null) {
  const claims = { sub: user.id, role: user.role, email: user.email };
  if (flock) claims.flock = flock;
  if (verifiedWallet) claims.wallet_auth = verifiedWallet;
  return jwt.sign(claims, secret(), { expiresIn: process.env.JWT_EXPIRES_IN || '12h', issuer: 'opentill-smpf' });
}
export async function optionalAuth(req, _res, next) {
  req.walletAuth = null;
  req.loginWallet = null;
  try {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      let payload;
      let preview = false;
      try {
        payload = jwt.verify(header.slice(7), secret(), { issuer: 'opentill-smpf', audience: 'merchant-preview' });
        preview = payload.typ === 'merchant_preview';
        if (!preview) throw new Error('Invalid preview token');
      } catch {
        payload = jwt.verify(header.slice(7), secret(), { issuer: 'opentill-smpf' });
        if (payload.typ) throw new Error('Unexpected token type');
      }
      const [rows] = await pool.query('SELECT id,name,email,role,status,profile,created_at FROM users WHERE id=? LIMIT 1', [payload.sub]);
      if (rows[0] && rows[0].status === 'active') {
        if (!preview) {
          req.user = rows[0];
          req.flockBinding = payload.flock || null;
          if (payload.role === req.user.role && typeof payload.wallet_auth === 'string') req.loginWallet = payload.wallet_auth;
          if (payload.role === 'customer' && req.user.role === 'customer' && typeof payload.wallet_auth === 'string') {
            req.walletAuth = payload.wallet_auth;
          }
        }
        else if (impersonationRoles.has(rows[0].role) && typeof payload.merchant_id === 'string' && payload.merchant_id.length <= 100) {
          const [merchants] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', ['Merchant', payload.merchant_id]);
          if (merchants.length) {
            const [revoked] = await pool.query('SELECT record_id FROM audit_logs WHERE action=? AND record_id=? LIMIT 1', ['merchant_session_stopped', payload.jti]);
            if (revoked.length) throw new Error('Merchant session revoked');
            const raw = typeof merchants[0].record_json === 'string' ? JSON.parse(merchants[0].record_json) : merchants[0].record_json;
            if (!['disabled','deleted','cancelled'].includes(String(raw.status || '').toLowerCase())) {
              req.actor = { id: rows[0].id, email: rows[0].email, role: rows[0].role };
              req.merchantContext = { merchant_id: payload.merchant_id, mode: payload.mode === 'full' ? 'full' : 'read_only', session_id: payload.jti, is_demo: raw.is_demo === true };
              req.user = { ...rows[0], role: 'merchant_admin', merchant_id: payload.merchant_id, profile: JSON.stringify({ merchant_id: payload.merchant_id }), is_impersonating: true, original_admin_id: rows[0].id, original_admin_email: rows[0].email, merchant_name: raw.business_name || raw.display_name || 'Merchant' };
              req.merchantPreview = true;
              req.user.demo_session = raw.is_demo === true && payload.mode === 'full';
            }
          }
        }
      }
    }
  } catch { /* invalid/expired token is treated as unauthenticated */ }
  next();
}
export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign-in required' });
  next();
}
export function requireAdmin(req, res, next) {
  if (!req.user || !['super_admin','root_admin','admin'].includes(req.user.role)) return res.status(403).json({ error: 'Platform administrator permission required' });
  next();
}
export function publicUser(row) {
  if (!row) return null;
  let profile = row.profile;
  if (typeof profile === 'string') { try { profile = JSON.parse(profile); } catch { profile = {}; } }
  // Profile metadata must never override trusted authentication fields.
  const safeProfile = profile && typeof profile === 'object' && !Array.isArray(profile) ? { ...profile } : {};
  delete safeProfile.flock_operator;
  for (const key of ['id', 'name', 'full_name', 'email', 'role', 'status', 'password', 'password_hash', 'created_date', 'created_at']) delete safeProfile[key];
  return {
    ...safeProfile,
    id: row.id,
    name: row.name,
    full_name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    created_date: row.created_at,
    is_impersonating: row.is_impersonating === true,
    demo_session: row.is_impersonating === true && row.demo_session === true,
    ...(row.is_impersonating === true
      ? { merchant_id: row.merchant_id, merchant_name: row.merchant_name }
      : {})
  };
}
