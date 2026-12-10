import crypto from 'node:crypto';
import { merchantCurrency, normalizeCurrency } from '../shared/currency.js';
export const parse = value => typeof value === 'string' ? JSON.parse(value) : (value || {});
export const fail = (status, message, code) => Object.assign(new Error(message), {status,code});
export const admins = new Set(['root_admin','super_admin','admin']);
export const fields = (record, names) => Object.fromEntries(names.filter(k=>record[k]!==undefined).map(k=>[k,record[k]]));
export function text(value, max=500) { return typeof value==='string' ? value.trim().slice(0,max) : ''; }
export function scope(req, kind, id) {
  if (!req.user) throw fail(401,'Sign-in required');
  if (admins.has(req.user.role)) return;
  const p=parse(req.user.profile);
  const own = kind==='merchant' ? req.user.merchant_id || p.merchant_id || p.merchantId : p.dealer_id || p.ambassador_id;
  const roles = kind==='merchant' ? ['merchant_owner','merchant_admin','merchant_manager'] : ['ambassador','dealer_admin','dealer_staff'];
  if (!id || String(own||'')!==String(id)||!roles.includes(req.user.role)) throw fail(403,'Account permission required');
}
export async function get(db, entity, id, lock=false) {
  if(typeof id!=='string'||!id||id.length>100)throw fail(400,'Valid record ID required');
  const [rows]=await db.query('SELECT id,record_json FROM entity_records WHERE entity_name=? AND id=?'+(lock?' FOR UPDATE':''),[entity,id]);
  return rows[0] ? {...parse(rows[0].record_json),id:rows[0].id} : null;
}
export async function list(db,entity) {
  const [rows]=await db.query('SELECT id,record_json FROM entity_records WHERE entity_name=? ORDER BY created_at DESC LIMIT 10000',[entity]);
  return rows.map(r=>({...parse(r.record_json),id:r.id}));
}
export async function put(db,entity,record,existing=false) {
  const value={...record,id:record.id||crypto.randomUUID(),updated_date:new Date().toISOString()};
  if (!existing && ['Order','OnlineOrder'].includes(entity)) {
    const merchant = await get(db, 'Merchant', record.merchant_id, true);
    if (!merchant) throw fail(404, 'Merchant not found');
    const currency = merchantCurrency(merchant);
    if (!currency) throw fail(409, 'Set a supported merchant catalog currency before creating an order');
    if (record.currency !== undefined && normalizeCurrency(record.currency) !== currency) throw fail(409, 'The order currency does not match the merchant catalog');
    value.currency = currency;
  }
  if(existing) await db.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?',[JSON.stringify(value),entity,value.id]);
  else { value.created_date ||= value.updated_date; await db.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',[entity,value.id,JSON.stringify(value)]); }
  return value;
}
export async function transaction(pool,work) {
  const db=await pool.getConnection();
  try { await db.beginTransaction();const result=await work(db);await db.commit();return result; }
  catch(e){await db.rollback();throw e;}finally{db.release();}
}
export async function audit(db,req,action,entity,id,details={}) {
  await db.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[req.user?.id||null,action,entity,id,req.ip,JSON.stringify(details)]);
}
export function throttle(limit=60,period=60000){
  const windows=new Map();
  return(req,res,next)=>{const now=Date.now(),key=req.ip||'unknown',w=windows.get(key)||{count:0,until:now+period};if(w.until<=now){w.count=0;w.until=now+period;}w.count++;windows.set(key,w);if(windows.size>10000)for(const[k,v]of windows)if(v.until<=now)windows.delete(k);if(w.count>limit)return res.status(429).json({success:false,error:'Too many requests. Try again shortly.'});next();};
}
export const route = handler => async(req,res,next)=>{try{res.json(await handler(req));}catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message,...(e.code?{code:e.code}:{})});next(e);}};
