import { sendWalletInvitation } from './wallet-invitations.js';
import {safeOperationalError} from './security-logging.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import pool from './db.js';
import { requireAuth, requireAdmin } from './auth.js';

const router = Router();
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const expiryMs = 24 * 60 * 60 * 1000;

const sendInvitation = sendWalletInvitation;

router.post('/api/admin/ambassadors/:id/invite', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const [records] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? LIMIT 1", [req.params.id]);
    if (!records.length) return res.status(404).json({error:'Ambassador not found'});
    const ambassador = typeof records[0].record_json === 'string' ? JSON.parse(records[0].record_json) : records[0].record_json;
    if (!ambassador.user_id) return res.status(409).json({error:'Ambassador is not linked to an account'});
    const [users] = await pool.query('SELECT id,email,status FROM users WHERE id=? LIMIT 1', [ambassador.user_id]);
    const user = users[0];
    if (!user || user.status !== 'pending') return res.status(409).json({error:'Account is not pending activation'});
    const token = crypto.randomBytes(32).toString('hex');
    const id = crypto.randomUUID();
    const expires = Date.now() + expiryMs;
    await pool.query('INSERT INTO account_activation_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)', [id,user.id,hash(token),expires]);
    try {
      const base = process.env.PUBLIC_APP_URL || 'https://main.opentill.io';
      const url = new URL('/Login', base);
      url.hash = new URLSearchParams({invite:token}).toString();
      await sendInvitation(user.email, url.toString());
    } catch (error) {
      await pool.query('DELETE FROM account_activation_tokens WHERE id=?', [id]);
      console.error('Activation email failed:', safeOperationalError(error));
      return res.status(503).json({error:'Invitation email could not be delivered'});
    }
    await pool.query('DELETE FROM account_activation_tokens WHERE user_id=? AND id<>?', [user.id,id]);
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.user.id,'ambassador_invitation_sent','Ambassador',req.params.id,req.ip,JSON.stringify({recipient:user.email})]);
    res.json({success:true,message:'Invitation sent'});
  } catch(error) { next(error); }
});

router.get(['/ActivateAccount','/ActivateAccount.html'], (req,res) => res.redirect('/Login#invite='+encodeURIComponent(String(req.query.token||''))));

// OPENTILL_CREATE_DEALER_ADMIN_V1
// Super Admin action to provision a pending Ambassador administrator and send setup email.
router.post('/api/functions/createDealerAdminUser', requireAuth, requireAdmin, async (req, res, next) => {
  const ambassadorId = String(req.body?.dealer_id || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const fullName = String(req.body?.full_name || 'Ambassador Admin').trim();
  if (!ambassadorId || ambassadorId.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !fullName || fullName.length > 160) {
    return res.status(400).json({ success: false, error: 'Valid Ambassador ID, email and name required' });
  }
  let userId;
  let tokenId;
  let token;
  let createdUser = false;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT id, record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? FOR UPDATE", [ambassadorId]);
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, error: 'Ambassador not found' });
    }
    const ambassador = typeof rows[0].record_json === 'string' ? JSON.parse(rows[0].record_json) : rows[0].record_json;
    if (ambassador.user_id) {
      const [users] = await conn.query('SELECT id,email,status,role FROM users WHERE id=? FOR UPDATE', [ambassador.user_id]);
      if (!users.length || users[0].email !== email || users[0].role !== 'ambassador') {
        await conn.rollback();
        return res.status(409).json({ success: false, error: 'Ambassador already has a different linked owner account. Review it before creating another.' });
      }
      if (users[0].status !== 'pending') {
        await conn.rollback();
        return res.status(409).json({ success: false, error: 'Account is already activated. Use normal sign-in or password recovery.' });
      }
      userId = users[0].id;
    } else {
      const [existing] = await conn.query('SELECT id FROM users WHERE email=? LIMIT 1', [email]);
      if (existing.length) {
        await conn.rollback();
        return res.status(409).json({ success: false, error: 'Email is already associated with an account. No account was changed.' });
      }
      userId = crypto.randomUUID();
      const disabledPassword = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12);
      await conn.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)', [userId,fullName,email,disabledPassword,'ambassador','pending',JSON.stringify({ ambassador_id: ambassadorId })]);
      ambassador.user_id = userId;
      ambassador.owner_email = email;
      ambassador.owner_name = ambassador.owner_name || fullName;
      ambassador.updated_date = new Date().toISOString();
      await conn.query("UPDATE entity_records SET record_json=? WHERE entity_name='Ambassador' AND id=?", [JSON.stringify(ambassador), ambassadorId]);
      createdUser = true;
    }
    token = crypto.randomBytes(32).toString('hex');
    tokenId = crypto.randomUUID();
    const expires = Date.now() + expiryMs;
    await conn.query('INSERT INTO account_activation_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)', [tokenId,userId,hash(token),expires]);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.user.id,'ambassador_admin_invite_requested','Ambassador',ambassadorId,req.ip,JSON.stringify({recipient:email})]);
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally { conn.release(); }
  try {
    const base = process.env.PUBLIC_APP_URL || 'https://main.opentill.io';
    const url = new URL('/Login', base);
    url.hash = new URLSearchParams({invite:token}).toString();
    await sendInvitation(email, url.toString());
    await pool.query('DELETE FROM account_activation_tokens WHERE user_id=? AND id<>?', [userId,tokenId]);
    return res.json({ success: true, message: 'Ambassador administrator invitation sent', user: { id: userId, email, role: 'ambassador', status: 'pending' } });
  } catch (err) {
    await pool.query('DELETE FROM account_activation_tokens WHERE id=?', [tokenId]).catch(() => {});
    console.error('Ambassador admin invitation delivery failed:', safeOperationalError(err));
    return res.status(503).json({ success: false, error: 'Invitation email could not be delivered. Account remains pending; retry sending the invitation.' });
  }
});

export default router;
