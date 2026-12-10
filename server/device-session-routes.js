import { Router } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
const adminRoles = new Set(['super_admin', 'root_admin', 'admin']);
const parse = v => { try { return typeof v === 'string' ? JSON.parse(v) : (v || {}); } catch { return {}; } };
const fail = (res, status, error) => res.status(status).json({ success:false, error });
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 100;
const deviceTypes = new Set(['pos','mobile','customer_display','kitchen_display','customer','kitchen']);
const MAX_AGE_MS = 30 * 60 * 1000;

function authorized(req, merchantId) {
  const profile = parse(req.user.profile);
  return adminRoles.has(req.user.role) || String(req.user.merchant_id || profile.merchant_id || profile.merchantId || '') === merchantId;
}
async function getSession(id) {
  const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='DeviceSession' AND id=? LIMIT 1", [id]);
  return rows[0] ? parse(rows[0].record_json) : null;
}
async function saveSession(session) {
  await pool.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('DeviceSession',?,?) ON DUPLICATE KEY UPDATE record_json=VALUES(record_json),updated_at=CURRENT_TIMESTAMP", [session.id, JSON.stringify(session)]);
}
function ownsSession(req, session) {
  return authorized(req, String(session.merchant_id)) && (adminRoles.has(req.user.role) || String(session.user_id) === String(req.user.id));
}

router.post('/api/functions/registerDeviceSession', requireAuth, async (req,res,next) => {
  try {
    const merchantId = String(req.body?.merchant_id || '').trim();
    const stationId = req.body?.station_id == null ? null : String(req.body.station_id).trim();
    const deviceType = String(req.body?.device_type || '').trim();
    if (!validId(merchantId) || (stationId && !validId(stationId)) || !deviceTypes.has(deviceType)) return fail(res,400,'Invalid merchant, station, or device type');
    if (!authorized(req,merchantId)) return fail(res,403,'Merchant access denied');
    const [merchants] = await pool.query("SELECT id FROM entity_records WHERE entity_name='Merchant' AND id=? LIMIT 1", [merchantId]);
    if (!merchants.length) return fail(res,404,'Merchant not found');
    if (stationId) {
      const [stations] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Station'");
      const exists = stations.some(row => { const s=parse(row.record_json); return String(s.merchant_id)===merchantId && (String(s.station_id)===stationId || String(s.id)===stationId); });
      if (!exists) return fail(res,404,'Station not found for merchant');
    }
    const id = crypto.randomUUID();
    const sessionId = crypto.randomBytes(32).toString('hex');
    const now = new Date().toISOString();
    const session = { id, session_id:sessionId, merchant_id:merchantId, station_id:stationId, device_type:deviceType, device_name:String(req.body?.device_name || 'POS Device').slice(0,100), station_name:String(req.body?.station_name || '').slice(0,100), user_id:String(req.user.id), status:'online', last_heartbeat:now, created_date:now, updated_date:now };
    await saveSession(session);
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.user.id,'device_session_registered','DeviceSession',id,req.ip,JSON.stringify({merchant_id:merchantId,device_type:deviceType})]);
    return res.status(201).json({ success:true, session_id:sessionId, session });
  } catch(error) { next(error); }
});

async function update(req,res,next,disconnect) {
  try {
    const sessionId = String(req.body?.session_id || '').trim();
    if (!/^[a-f0-9]{64}$/.test(sessionId)) return fail(res,400,'Invalid session ID');
    const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='DeviceSession'");
    const session = rows.map(row=>parse(row.record_json)).find(s=>s.session_id===sessionId);
    if (!session) return fail(res,404,'Session not found');
    if (!ownsSession(req,session)) return fail(res,403,'Session access denied');
    if (session.status !== 'online') return fail(res,409,'Session is not active');
    if (!disconnect && Date.now() - Date.parse(session.last_heartbeat || session.created_date) > MAX_AGE_MS) return fail(res,410,'Session expired; register again');
    const now = new Date().toISOString();
    session.status = disconnect ? 'offline' : 'online';
    session.last_heartbeat = now;
    session.updated_date = now;
    if (disconnect) session.disconnected_date = now;
    await saveSession(session);
    return res.json({ success:true, session_id:sessionId, status:session.status });
  } catch(error) { next(error); }
}
router.post('/api/functions/updateDeviceHeartbeat',requireAuth,(req,res,next)=>update(req,res,next,false));
router.post('/api/functions/disconnectDeviceSession',requireAuth,(req,res,next)=>update(req,res,next,true));
export default router;
