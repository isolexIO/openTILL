import { Router } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import { requireAuth } from './auth.js';

// Separate, opt-in pairing workflow. Does not change existing device session behavior.
const router = Router();
const adminRoles = new Set(['super_admin','root_admin','admin']);
const types = new Set(['customer_display','kitchen_display','mobile']);
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : (value || {}); } catch { return {}; } };
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const error = (res,status,message) => res.status(status).json({success:false,error:message});
const expiry = 5 * 60 * 1000;
const sessionLife = 12 * 60 * 60 * 1000;
const attempts = new Map();
const now = () => new Date().toISOString();
function validSession(item,token){
 if(!item||item.status!=='paired'||!Number.isFinite(Date.parse(item.expires_at))||
  Date.parse(item.expires_at)<=Date.now()||!/^[a-f0-9]{64}$/.test(token)||
  !/^[a-f0-9]{64}$/.test(String(item.token_hash||'')))return false;
 return crypto.timingSafeEqual(Buffer.from(hash(token),'hex'),Buffer.from(item.token_hash,'hex'));
}

function owns(req,merchantId) {
 if (req.merchantContext) return req.merchantContext.mode === 'full' && String(req.merchantContext.merchant_id) === merchantId;
 const p=parse(req.user.profile);
 return adminRoles.has(req.user.role) || String(req.user.merchant_id || p.merchant_id || p.merchantId || '')===merchantId;
}
async function read(id) {
 const [rows]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='DevicePairing' AND id=?",[id]);
 return rows[0] ? parse(rows[0].record_json) : null;
}
async function save(item) {
 await pool.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('DevicePairing',?,?) ON DUPLICATE KEY UPDATE record_json=VALUES(record_json),updated_at=CURRENT_TIMESTAMP",[item.id,JSON.stringify(item)]);
}
async function audit(req,action,id,details) {
 await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.actor?.id || req.user?.id || null,action,'DevicePairing',id,req.ip,JSON.stringify({...details, impersonation_session_id:req.merchantContext?.session_id || null})]);
}
router.post('/api/functions/createDevicePairing',requireAuth,async(req,res,next)=>{
 try {
  const merchantId=String(req.body?.merchant_id || '').trim();
  const stationId=String(req.body?.station_id || '').trim();
  const deviceType=String(req.body?.device_type || '').trim();
  if(!merchantId || merchantId.length>100 || !stationId || stationId.length>100 || !types.has(deviceType)) return error(res,400,'Valid merchant, station and display type required');
  if(!owns(req,merchantId)) return error(res,403,'Merchant access denied');
  const [stations]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Station'");
  if(!stations.some(row=>{const s=parse(row.record_json);return String(s.merchant_id)===merchantId && (String(s.id)===stationId || String(s.station_id)===stationId)})) return error(res,404,'Station not found for merchant');
  const id=crypto.randomUUID(), code=crypto.randomBytes(24).toString('base64url');
  await save({id,merchant_id:merchantId,station_id:stationId,device_type:deviceType,code_hash:hash(code),status:'pending',created_by:req.user.id,created_date:now(),expires_at:new Date(Date.now()+expiry).toISOString()});
  await audit(req,'device_pairing_created',id,{merchant_id:merchantId,device_type:deviceType});
  res.status(201).json({success:true,pairing_id:id,pairing_code:code,expires_in_seconds:300});
 } catch(e){next(e)}
});
router.post('/api/functions/claimDevicePairing',async(req,res,next)=>{
 try {
  const id=String(req.body?.pairing_id || ''),code=String(req.body?.pairing_code || '');
  if(!/^[a-f0-9-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{32}$/.test(code)) return error(res,400,'Invalid pairing request');
  const key=hash(String(req.ip || 'unknown')); const current=Date.now();
  const recent=(attempts.get(key)||[]).filter(t=>current-t<15*60*1000);
  if(recent.length>=10) return error(res,429,'Too many pairing attempts');
  recent.push(current);attempts.set(key,recent);
  if(attempts.size>5000) for(const [k,v] of attempts) if(v.every(t=>current-t>=15*60*1000)) attempts.delete(k);
  // Lock row to ensure one-time claim under concurrent requests.
  const connection=await pool.getConnection();
  let response;
  try {
   await connection.beginTransaction();
   const [rows]=await connection.query("SELECT record_json FROM entity_records WHERE entity_name='DevicePairing' AND id=? FOR UPDATE",[id]);
   const item=rows[0] ? parse(rows[0].record_json) : null;
   const supplied=hash(code);
   if(!item || item.status!=='pending' || Date.parse(item.expires_at)<current || typeof item.code_hash!=='string' || !crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(item.code_hash))) {
    await connection.rollback();return error(res,403,'Pairing code invalid or expired');
   }
   const token=crypto.randomBytes(32).toString('hex');
   item.status='paired';item.code_hash=null;item.token_hash=hash(token);item.paired_at=now();item.expires_at=new Date(current+sessionLife).toISOString();
   await connection.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name='DevicePairing' AND id=?",[JSON.stringify(item),id]);
   await connection.commit();
   response={success:true,pairing_id:id,device_token:token,merchant_id:item.merchant_id,station_id:item.station_id,device_type:item.device_type,expires_at:item.expires_at};
  } catch(e){await connection.rollback();throw e} finally {connection.release()}
  res.json(response);
 } catch(e){next(e)}
});
// Heartbeats never write a stale pairing snapshot back to the database.
// A conditional JSON update prevents an in-flight heartbeat from undoing revocation.
router.post('/api/functions/devicePairingHeartbeat',async(req,res,next)=>{
 try {
  res.set('Cache-Control','no-store');
  const id=String(req.body?.pairing_id||''),token=String(req.get('x-device-token')||'');
  if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
   return error(res,401,'Device authentication required');
  const connection=await pool.getConnection();
  try {
   await connection.beginTransaction();
   const [rows]=await connection.query("SELECT record_json FROM entity_records WHERE entity_name='DevicePairing' AND id=? FOR UPDATE",[id]);
   const item=rows.length?parse(rows[0].record_json):null;
   if(!validSession(item,token)){
    await connection.rollback();return error(res,401,'Device session invalid or expired');
   }
   item.last_heartbeat=now();
   await connection.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name='DevicePairing' AND id=?",[JSON.stringify(item),id]);
   await connection.commit();
   return res.json({success:true,status:'online',merchant_id:item.merchant_id,
    station_id:item.station_id,device_type:item.device_type,expires_at:item.expires_at});
  }catch(e){await connection.rollback();throw e}finally{connection.release()}
 }catch(e){next(e)}
});
// Atomic credential rotation. The previous token becomes invalid at commit.
// A device must renew before expiration; expired sessions require re-pairing.
router.post('/api/functions/renewDevicePairing',async(req,res,next)=>{
 try {
  res.set('Cache-Control','no-store');
  const id=String(req.body?.pairing_id||''),token=String(req.get('x-device-token')||'');
  if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
   return error(res,401,'Device authentication required');
  const connection=await pool.getConnection();
  try {
   await connection.beginTransaction();
   const [rows]=await connection.query("SELECT record_json FROM entity_records WHERE entity_name='DevicePairing' AND id=? FOR UPDATE",[id]);
   const item=rows.length?parse(rows[0].record_json):null;
   if(!validSession(item,token)){
    await connection.rollback();return error(res,401,'Device session invalid or expired');
   }
   const replacement=crypto.randomBytes(32).toString('hex');
   item.token_hash=hash(replacement);
   item.expires_at=new Date(Date.now()+sessionLife).toISOString();
   item.last_heartbeat=now();item.last_renewed_at=now();
   await connection.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name='DevicePairing' AND id=?",[JSON.stringify(item),id]);
   await connection.commit();
   return res.json({success:true,pairing_id:id,device_token:replacement,
    expires_at:item.expires_at,device_type:item.device_type});
  }catch(e){await connection.rollback();throw e}finally{connection.release()}
 }catch(e){next(e)}
});
// Read-only paired display preferences, scoped to the pairing's merchant and type.
// Caller supplies only pairing ID and the device token, never a merchant selector.
router.get('/api/functions/pairedDisplayConfig',async(req,res,next)=>{
 try{
  res.set('Cache-Control','no-store');
  const id=String(req.query?.pairing_id||'');
  const token=String(req.get('x-device-token')||'');
  if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
   return error(res,401,'Device authentication required');
  const item=await read(id);
  const digest=hash(token);
  if(!item||item.status!=='paired'||!Number.isFinite(Date.parse(item.expires_at))||
   Date.parse(item.expires_at)<=Date.now()||
   !['kitchen_display','customer_display'].includes(item.device_type)||
   !/^[a-f0-9]{64}$/.test(String(item.token_hash||''))||
   !crypto.timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(item.token_hash,'hex')))
   return error(res,401,'Device session invalid or expired');
  const configId=`${item.merchant_id}__${item.device_type}`;
  const [rows]=await pool.query(
   'SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1',
   ['ChipDisplayConfig',configId]);
  const record=rows.length?parse(rows[0].record_json):{};
  if(rows.length&&(String(record.merchant_id)!==String(item.merchant_id)||
    String(record.chip_id)!==String(item.device_type)))
   return error(res,409,'Display configuration scope mismatch');
  return res.json({success:true,device_type:item.device_type,
   preferences:{display_name:typeof record.display_name==='string'?record.display_name:'',
    show_order_notes:record.show_order_notes===true,
    sound_alerts:record.sound_alerts===true}});
 }catch(e){next(e);}
});
// Device identity is resolved only from a valid pairing token, never URL parameters.
router.get('/api/functions/pairedDisplayIdentity',async(req,res,next)=>{
 try {
  res.set('Cache-Control','no-store');
  const id=String(req.query?.pairing_id||''),token=String(req.get('x-device-token')||'');
  if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
   return error(res,401,'Device authentication required');
  const item=await read(id),digest=hash(token);
  if(!item||item.status!=='paired'||item.device_type!=='customer_display'||
   !Number.isFinite(Date.parse(item.expires_at))||Date.parse(item.expires_at)<=Date.now()||
   !/^[a-f0-9]{64}$/.test(String(item.token_hash||''))||
   !crypto.timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(item.token_hash,'hex')))
   return error(res,401,'Device session invalid or expired');
  return res.json({success:true,merchant_id:item.merchant_id,station_id:item.station_id,
   device_type:item.device_type,expires_at:item.expires_at});
 }catch(e){next(e)}
});
router.post('/api/functions/revokeDevicePairing',requireAuth,async(req,res,next)=>{
 try {
  const id=String(req.body?.pairing_id || ''),item=await read(id);
  if(!item) return error(res,404,'Pairing not found');
  if(!owns(req,String(item.merchant_id))) return error(res,403,'Merchant access denied');
  item.status='revoked';item.code_hash=null;item.token_hash=null;item.revoked_at=now();await save(item);
  await audit(req,'device_pairing_revoked',id,{merchant_id:item.merchant_id});
  res.json({success:true});
 } catch(e){next(e)}
});
export default router;
