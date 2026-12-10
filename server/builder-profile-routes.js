import { Router } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { getPublicBuilderProfile } from './public-builder-profile.js';
import { route, throttle } from './workflow-store.js';

const router = Router();
router.get('/api/public/builders/:id', throttle(120), (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, route(req => getPublicBuilderProfile(pool, req.params.id)));
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const admins = new Set(['super_admin', 'root_admin', 'admin']);
const email = value => String(value || '').trim().toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
const fields = ['full_name','company_name','bio','website','github_url','twitter_url','support_email','payout_method','solana_wallet_address'];
function clean(body) {
  const result = {};
  for (const field of fields) if (Object.hasOwn(body, field)) {
    if (typeof body[field] !== 'string') throw Object.assign(new Error(`Invalid ${field}`), { status: 400 });
    result[field] = body[field].trim().slice(0, ['bio'].includes(field) ? 2000 : 300);
  }
  if (result.support_email !== undefined && !validEmail(email(result.support_email))) throw Object.assign(new Error('Valid support email required'), { status: 400 });
  if (result.payout_method !== undefined && !['stripe_connect','solana'].includes(result.payout_method)) throw Object.assign(new Error('Unsupported payout method'), { status: 400 });
  for (const field of ['website','github_url','twitter_url']) if (result[field]) {
    try { const url = new URL(result[field]); if (!['https:', 'http:'].includes(url.protocol)) throw Error(); }
    catch { throw Object.assign(new Error(`Invalid ${field} URL`), { status: 400 }); }
  }
  if (result.solana_wallet_address && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(result.solana_wallet_address)) throw Object.assign(new Error('Invalid Solana address format'), { status: 400 });
  return result;
}
const failure = (res, error, next) => error.status ? res.status(error.status).json({success:false,error:error.message}) : next(error);
router.post('/api/functions/createBuilderProfile', requireAuth, async (req,res,next) => {
  try {
    const actorEmail = email(req.user.email);
    if (!validEmail(actorEmail)) return res.status(403).json({success:false,error:'Authenticated email required'});
    const data = clean(req.body || {});
    if (!data.full_name || !data.company_name || !data.support_email) return res.status(400).json({success:false,error:'Required profile fields missing'});
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT id,record_json FROM entity_records WHERE entity_name=? FOR UPDATE', ['Builder']);
      if (rows.some(row => email(parse(row.record_json).user_email) === actorEmail || String(parse(row.record_json).user_id || '') === String(req.user.id))) {
        await conn.rollback(); return res.status(409).json({success:false,error:'Builder profile already exists'});
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const record = { ...data, id, user_id: req.user.id, user_email: actorEmail, status:'pending', created_date:now, updated_date:now };
      await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['Builder',id,JSON.stringify(record)]);
      const [accounts]=await conn.query('SELECT role,profile FROM users WHERE id=? FOR UPDATE',[req.user.id]);
      const profile={...(parse(accounts[0]?.profile)||{}),builder_id:id};
      if(['customer','builder'].includes(accounts[0]?.role))await conn.query('UPDATE users SET role=?,profile=? WHERE id=?',['builder',JSON.stringify(profile),req.user.id]);
      await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address) VALUES (?,?,?,?,?)', [req.user.id,'create','Builder',id,req.ip]);
      await conn.commit();
      return res.status(201).json({success:true,builder:record});
    } catch(error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } catch(error) { return failure(res,error,next); }
});
router.post('/api/functions/updateBuilderProfile', requireAuth, async(req,res,next) => {
  try {
    const id = String(req.body?.builder_id || '');
    if (!id || id.length > 100) return res.status(400).json({success:false,error:'builder_id required'});
    const data = clean(req.body || {});
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE',['Builder',id]);
      if (!rows.length) { await conn.rollback(); return res.status(404).json({success:false,error:'Builder not found'}); }
      const record = parse(rows[0].record_json);
      const owner = String(record.user_id || '') === String(req.user.id) || (record.user_email && email(record.user_email) === email(req.user.email));
      if (!owner && !admins.has(req.user.role)) { await conn.rollback(); return res.status(403).json({success:false,error:'Not authorized'}); }
      const updated = {...record,...data,id,updated_date:new Date().toISOString()};
      await conn.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?',[JSON.stringify(updated),'Builder',id]);
      await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[req.user.id,'update','Builder',id,req.ip,JSON.stringify({fields:Object.keys(data)})]);
      await conn.commit();
      return res.json({success:true,builder:updated});
    } catch(error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } catch(error) { return failure(res,error,next); }
});
export default router;
