import { inviteWallet } from './wallet-invitations.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import pool from './db.js';
import { requireAuth } from './auth.js';
import {publicEmployee, staffWorkflowError} from './employee-public.js';

const router = Router();
const admins = new Set(['super_admin', 'root_admin', 'admin']);
const managers = new Set(['merchant_owner', 'merchant_admin', 'merchant_manager']);
const roles = new Set(['merchant_admin', 'manager', 'cashier', 'kitchen', 'delivery', 'viewer']);
const parse = value => typeof value === 'string' ? JSON.parse(value) : (value || {});
const fail = (res, code, error) => res.status(code).json({ success: false, error });
const safe = publicEmployee;
function canManage(user, merchantId) {
  if (admins.has(user.role)) return true;
  const profile = parse(user.profile);
  return (managers.has(user.role) || (user.role==='staff' && profile.permissions?.includes('manage_users'))) && String(profile.merchant_id || profile.merchantId || '') === merchantId;
}
function validate(data, creating) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Object.assign(new Error('data must be an object'), { status: 400 });
  // PIN is handled separately and hashed before persistence.
  if (Object.hasOwn(data, 'pin') && data.pin !== undefined && data.pin !== '' && !/^\d{6}$/.test(String(data.pin))) throw Object.assign(new Error('PIN must be exactly six digits'), { status: 422 });
  const fields = {};
  for (const key of ['full_name','email','employee_id']) if (Object.hasOwn(data,key)) {
    if (typeof data[key] !== 'string' || data[key].length > 254) throw Object.assign(new Error(`Invalid ${key}`), { status: 400 });
    fields[key] = data[key].trim();
  }
  if (Object.hasOwn(data,'role')) {
    if (!roles.has(data.role)) throw Object.assign(new Error('Invalid staff role'), { status: 400 });
    fields.role = data.role;
  }
  if (Object.hasOwn(data,'is_active')) {
    if (typeof data.is_active !== 'boolean') throw Object.assign(new Error('is_active must be boolean'), { status: 400 });
    fields.is_active = data.is_active;
  }
  if (Object.hasOwn(data,'hourly_rate')) {
    if (!Number.isFinite(data.hourly_rate) || data.hourly_rate < 0 || data.hourly_rate > 10000) throw Object.assign(new Error('Invalid hourly_rate'), { status: 400 });
    fields.hourly_rate = data.hourly_rate;
  }
  if (Object.hasOwn(data,'permissions')) {
    if (!Array.isArray(data.permissions) || data.permissions.length > 100 || !data.permissions.every(x => typeof x === 'string' && /^[a-z_]{1,64}$/.test(x))) throw Object.assign(new Error('Invalid permissions'), { status: 400 });
    fields.permissions = data.permissions;
  }
  if (creating && (!fields.full_name || !fields.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email))) throw Object.assign(new Error('Name and valid email required'), { status: 400 });
  return fields;
}
router.post('/api/functions/manageEmployee', requireAuth, async (req, res, next) => {
  try {
    const { action, merchant_id: rawId, id, data } = req.body || {};
    const merchantId = String(rawId || '').trim();
    if (!merchantId || merchantId.length > 100) return fail(res,400,'Valid merchant_id required');
    if (!canManage(req.user,merchantId)) return fail(res,403,'Merchant manager permission required');
    if (!['list','create','update','invite'].includes(action)) return fail(res,400,'Unsupported action');
    if (action === 'list') {
      const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Employee'");
      const users = rows.map(r => parse(r.record_json)).filter(r => String(r.merchant_id) === merchantId).map(safe);
      return res.json({ success:true, users });
    }
    if(action==='invite'){
      const [rows]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Employee' AND id=?",[String(id||'')]);
      const record=rows[0]&&parse(rows[0].record_json);
      if(!record||record.merchant_id!==merchantId||!record.user_id)return fail(res,404,'Staff account unavailable');
      const [users]=await pool.query('SELECT id,email FROM users WHERE id=? AND status=?',[record.user_id,'pending']);
      if(!users[0])return fail(res,409,'Staff account is already activated or unavailable');
      await inviteWallet(users[0]);return res.json({success:true,invitation_sent:true});
    }
    const fields = validate(data,action === 'create');
    if (data?.pin) return fail(res,422,'Staff use wallet access; PIN enrollment is disabled');
    if (action === 'create' && !Object.keys(fields).length) return fail(res,400,'No staff details provided');
    if (action === 'update' && !Object.keys(fields).length) return fail(res,400,'No supported changes provided');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      let record;
      if (action === 'create') {
        const newId = crypto.randomUUID();
        record = { ...fields, id:newId, merchant_id:merchantId, is_active:fields.is_active ?? false, created_date:new Date().toISOString(), updated_date:new Date().toISOString() };
        const userId=crypto.randomUUID();
        record.user_id=userId;record.is_active=false;record.email=record.email.toLowerCase();
        await conn.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',[userId,record.full_name,record.email,'!wallet-only','staff','pending',JSON.stringify({merchant_id:merchantId,employee_record_id:newId,staff_role:record.role,permissions:record.permissions||[]})]);
        await conn.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('Employee',?,?)",[newId,JSON.stringify(record)]);
      } else {
        if (!id || String(id).length > 100) { await conn.rollback(); return fail(res,400,'Valid employee id required'); }
        const [rows] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Employee' AND id=? FOR UPDATE",[String(id)]);
        if (!rows.length) { await conn.rollback(); return fail(res,404,'Employee not found'); }
        const previous = parse(rows[0].record_json);
        if (String(previous.merchant_id) !== merchantId) { await conn.rollback(); return fail(res,403,'Employee belongs to another merchant'); }
        if(previous.user_id && fields.email && fields.email.toLowerCase()!==previous.email.toLowerCase()){await conn.rollback();return fail(res,422,'Staff email changes require a new account invitation');}
        record = { ...previous, ...fields, id:String(id), merchant_id:merchantId, updated_date:new Date().toISOString() };
        await conn.query("UPDATE entity_records SET record_json=?, updated_at=CURRENT_TIMESTAMP WHERE entity_name='Employee' AND id=?",[JSON.stringify(record),String(id)]);
      }
      if(action==='update'&&record.user_id){
        const [users]=await conn.query('SELECT status,profile FROM users WHERE id=? FOR UPDATE',[record.user_id]);
        if(users[0]){const profile={...parse(users[0].profile),staff_role:record.role,permissions:record.permissions||[]};
          const status=users[0].status==='pending'?'pending':record.is_active?'active':'disabled';
          await conn.query('UPDATE users SET name=?,status=?,profile=? WHERE id=?',[record.full_name,status,JSON.stringify(profile),record.user_id]);}
      }
      await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[req.user.id,`employee_${action}`,'Employee',record.id,req.ip,JSON.stringify({ merchant_id:merchantId, fields:Object.keys(fields).map(k => k === 'pin_hash' ? 'pin_changed' : k) })]);
      await conn.commit();
      let invitationSent=false;
      if(action==='create'){
        try{await inviteWallet({id:record.user_id,email:record.email});invitationSent=true;}
        catch(error){return res.status(503).json({success:false,error:'Employee created but invitation delivery failed. Retry the invitation.',employee:safe(record)});}
      }
      return res.json({ success:true, user:safe(record), employee:safe(record), invitation_sent:invitationSent, pin_enrolled:false });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } catch (error) { next(staffWorkflowError(error)); }
});
export default router;
