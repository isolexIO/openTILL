import { Router } from 'express';
import bcrypt from 'bcryptjs';
import pool from './db.js';
import { requireAuth } from './auth.js';
import {publicEmployee, staffWorkflowError} from './employee-public.js';
import {issueStripeStaffProof,revokeStripeStaffProof} from './stripe-staff-proof.js';

const router = Router();
const platformRoles = new Set(['super_admin','root_admin','admin']);
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : (value || {}); } catch { return {}; } };
const attempts = new Map();
const deny = (res, status, error) => res.status(status).json({ success:false, error });

router.post('/api/functions/authenticatePinUser', requireAuth, async (req,res,next) => {
  try {
    const merchantId = String(req.body?.merchant_id || '').trim();
    const pin = String(req.body?.pin || '');
    if (!merchantId || merchantId.length > 100 || !/^\d{6}$/.test(pin)) return deny(res,400,'Merchant ID and six-digit PIN required');
    const profile = parse(req.user.profile);
    const ownMerchant = String(profile.merchant_id || profile.merchantId || req.user.merchant_id || '');
    if (!platformRoles.has(req.user.role) && ownMerchant !== merchantId) return deny(res,403,'Merchant access denied');
    const key = `${req.ip}:${merchantId}`;
    const now = Date.now();
    const recent = (attempts.get(key) || []).filter(t => now-t < 15*60*1000);
    if (recent.length >= 5) return deny(res,429,'Too many PIN attempts. Try again later.');
    recent.push(now); attempts.set(key,recent);
    if (attempts.size > 3000) for (const [k,ts] of attempts) if (!ts.some(t => now-t < 15*60*1000)) attempts.delete(k);
    const [rows] = await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Employee'");
    let match = null;
    for (const row of rows) {
      const employee = {...parse(row.record_json),id:row.id||parse(row.record_json).id};
      if (String(employee.merchant_id) !== merchantId || employee.is_active !== true || typeof employee.pin_hash !== 'string') continue;
      if (await bcrypt.compare(pin, employee.pin_hash)) { match = employee; break; }
    }
    if (!match) return deny(res,401,'Invalid PIN');
    attempts.delete(key);
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.user.id,'staff_pin_verified','Employee',String(match.id),req.ip,JSON.stringify({merchant_id:merchantId})]);
    const safe = publicEmployee(match);
    let stripe_staff_proof=null;
    if(req.body?.station_id){
      try{stripe_staff_proof=await issueStripeStaffProof(req,{merchantId,stationId:req.body.station_id,employee:match,db:pool});}
      catch(error){if(error.status!==403)throw error;}
    }
    return res.json({success:true,user:safe,session_token:null,stripe_staff_proof, note:'Cashier verified within existing authenticated merchant session; no independent access token issued.'});
  } catch (error) { next(staffWorkflowError(error)); }
});
router.post('/api/functions/revokeStripeStaffProof',requireAuth,async(req,res,next)=>{
  try{res.json(await revokeStripeStaffProof(req,{db:pool}));}catch(error){next(staffWorkflowError(error));}
});
export default router;
