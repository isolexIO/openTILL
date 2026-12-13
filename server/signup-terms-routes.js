import { Router } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { signupRoles, getSignupTerms, termsHash, validateTermsDraft } from './signup-terms.js';
import { tokenHash } from './wallet-invitations.js';
const router = Router();
const superadmin = (req, res, next) => {
  if (req.merchantPreview || !['super_admin', 'root_admin'].includes(req.user?.role)) return res.status(403).json({ error: 'Super Admin required' });
  next();
};
router.get('/receipt', requireAuth, async (req, res, next) => {
  try {
    if (req.merchantPreview) return res.status(403).json({ error: 'Exit impersonation to access your signed terms' });
    const id = req.query.user_id || req.user.id;
    if (id !== req.user.id && !['super_admin', 'root_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Super Admin required' });
    const [rows] = await pool.query(`SELECT a.id,a.user_id,a.role,a.version_id,a.wallet_address,a.terms_sha256,
      a.signed_message,a.signature,a.accepted_at,c.message AS challenge_json
      FROM signup_terms_acceptances a LEFT JOIN wallet_challenges c ON c.nonce_hash=a.nonce_hash WHERE a.user_id=?`, [id]);
    if (rows[0]) rows[0].terms = await getSignupTerms(pool, rows[0].role, rows[0].version_id);
    res.set('Cache-Control', 'no-store').json({ acceptance: rows[0] || null });
  } catch (e) { next(e); }
});
router.post('/invitation', async (req, res, next) => {
  try {
    const invitation = req.body?.invitation;
    if (typeof invitation !== 'string' || !/^[a-f0-9]{64}$/.test(invitation)) return res.status(400).json({ error: 'Invalid invitation' });
    const [tokens] = await pool.query('SELECT user_id FROM account_activation_tokens WHERE token_hash=? AND used_at IS NULL AND expires_at>?', [tokenHash(invitation), Date.now()]);
    if (!tokens[0]) return res.status(401).json({ error: 'Invitation expired or already used' });
    const [users] = await pool.query('SELECT role,status FROM users WHERE id=?', [tokens[0].user_id]);
    if (!users[0] || !['active', 'pending'].includes(users[0].status)) return res.status(401).json({ error: 'Account unavailable' });
    const role = users[0].role;
    res.set('Cache-Control', 'no-store').json({ required: Object.hasOwn(signupRoles, role), terms: Object.hasOwn(signupRoles, role) ? await getSignupTerms(pool, role) : null });
  } catch (e) { next(e); }
});
router.put('/admin/:role', requireAuth, superadmin, async (req, res, next) => {
  let conn;
  try {
    const draft = validateTermsDraft(req.params.role, req.body);
    if (typeof req.body.base_version !== 'string') return res.status(400).json({ error: 'Current base_version required' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [current] = await conn.query('SELECT version_id FROM signup_terms_current WHERE role=? FOR UPDATE', [draft.role]);
    if (current[0]?.version_id !== req.body.base_version) { await conn.rollback(); return res.status(409).json({ error: 'Another administrator published changes. Reload before editing.' }); }
    const version = crypto.randomUUID(), sha256 = termsHash(draft);
    await conn.query('INSERT INTO signup_terms_versions (id,role,title,content,sha256,created_by) VALUES (?,?,?,?,?,?)', [version, draft.role, draft.title, draft.content, sha256, req.user.id]);
    await conn.query('UPDATE signup_terms_current SET version_id=? WHERE role=?', [version, draft.role]);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,details) VALUES (?,?,?,?,?)', [req.user.id, 'signup_terms_published', 'SignupTerms', version, JSON.stringify({ role: draft.role, sha256, previous_version: req.body.base_version })]);
    await conn.commit(); res.json(await getSignupTerms(pool, draft.role, version));
  } catch (e) { if (conn) await conn.rollback(); next(e); } finally { conn?.release(); }
});
router.get('/:role', async (req, res, next) => {
  try { res.set('Cache-Control', 'no-store').json(await getSignupTerms(pool, req.params.role, req.query.version)); }
  catch (e) { next(e); }
});
export default router;
