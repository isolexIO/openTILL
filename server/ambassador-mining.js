import { Router } from 'express';
import { execFile } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { fail, route, throttle, transaction, parse, get, audit } from './workflow-store.js';

const router = Router();
const worker = fileURLToPath(new URL('./mining-worker.php', import.meta.url));
const active = new Set();
export function checkAmbassador(req, res, next) {
  if (!['ambassador', 'dealer_admin'].includes(req.user.role) || req.merchantContext || req.user.demo_session)
    return res.status(403).json({ error: 'Ambassador sign-in required' });
  next();
}
const base = '/api/ambassador/mining';
router.use(base, requireAuth, checkAmbassador, throttle(90));
export async function initializeMining() {
  await pool.query(`CREATE TABLE IF NOT EXISTS ambassador_mining_routes (
    id CHAR(36) PRIMARY KEY, owner_id CHAR(36) NOT NULL, details JSON NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX owner_history(owner_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
async function owned(db, owner, id, lock = false) {
  const [rows] = await db.query('SELECT details FROM ambassador_mining_routes WHERE owner_id=? AND id=?' + (lock ? ' FOR UPDATE' : ''), [owner,id]);
  if (!rows.length) throw fail(404,'Route not found');
  return parse(rows[0].details);
}
router.get(base, route(async req => {
  const [rows] = await pool.query("SELECT id, created_at, JSON_LENGTH(details,'$.stops') AS stops FROM ambassador_mining_routes WHERE owner_id=? ORDER BY created_at DESC,id DESC LIMIT 100", [req.user.id]);
  return {routes:rows};
}));
router.get(base+'/:id', route(req => owned(pool, req.user.id, req.params.id)));
router.post(base+'/:id/visit', route(req => transaction(pool, async db => {
  const item = await owned(db, req.user.id, req.params.id, true);
  const stop = item.stops.find(s => s.business_key === req.body.key);
  if (!stop) throw fail(404,'Stop not found');
  stop.visited ||= new Date().toISOString();
  await db.query('UPDATE ambassador_mining_routes SET details=? WHERE id=? AND owner_id=?',[JSON.stringify(item),item.id,req.user.id]);
  return item;
})));
router.post(base+'/:id/lead', route(req => transaction(pool, async db => {
  const item = await owned(db, req.user.id, req.params.id, true);
  const stop = item.stops.find(s => s.business_key === req.body?.key);
  if (!stop) throw fail(404,'Stop not found');
  const profile = parse(req.user.profile);
  const dealerId = profile.dealer_id || profile.ambassador_id;
  if (!dealerId) throw fail(403,'Ambassador account is missing its lead workspace');
  // Stable across retries and routes, distinct for every ambassador workspace.
  const id = 'mining-' + createHash('sha256').update(JSON.stringify([dealerId,stop.business_key])).digest('hex');
  const now = new Date().toISOString();
  const lead = {id, dealer_id:dealerId, business_name:stop.name, status:'new', source:'mining',
    mining_business_key:stop.business_key, mining_route_id:item.id, phone:stop.phone || '',
    address:stop.address || '', website:stop.website || '', business_type:stop.category || 'other',
    notes:stop.address || '', created_date:now, updated_date:now};
  try {
    await db.query("INSERT INTO entity_records(entity_name,id,record_json) VALUES('Lead',?,?)",[id,JSON.stringify(lead)]);
    await audit(db,req,'lead.create','Lead',id,{source:'mining',route_id:item.id});
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const existing = await get(db,'Lead',id,true);
    if (existing?.dealer_id !== dealerId || existing.mining_business_key !== stop.business_key) throw fail(409,'Lead conflict');
  }
  stop.lead_id=id;
  await db.query('UPDATE ambassador_mining_routes SET details=? WHERE owner_id=? AND id=?',[JSON.stringify(item),req.user.id,item.id]);
  return item;
})));
async function plan(input) {
  const data = await new Promise((resolve,reject) => {
    const child = execFile('/usr/local/php7.4/bin/php',[worker],{timeout:160000,maxBuffer:1024*1024},(err,stdout) => err ? reject(fail(503,'Map lookup timed out. Try again.')) : resolve(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
  let result;
  try { result=JSON.parse(data); } catch { throw fail(503,'Map lookup failed. Try again.'); }
  if (!result.route) throw fail(422,result.error || 'No eligible stops');
  return result;
}
router.post(base, throttle(8), route(async req => {
  const owner=req.user.id;
  const {location,origin,radius,days,category,loop,source,includeUnvisited}=req.body;
  if (!Number.isFinite(radius)||radius<0.5||radius>25||!Number.isInteger(days)||days<1||days>365||
      !['all','food','retail','services'].includes(category)||typeof loop!=='boolean') throw fail(400,'Invalid route settings');
  if (origin ? (!Number.isFinite(origin.lat)||Math.abs(origin.lat)>85||!Number.isFinite(origin.lon)||Math.abs(origin.lon)>180) :
      (typeof location!=='string'||location.trim().length<3||location.length>160)) throw fail(400,'Choose a starting location');
  if (active.has(owner)||active.size>=8) throw fail(429,'A route is being planned. Try again shortly.');
  active.add(owner);
  try {
    const places=source ? (await owned(pool,owner,source)).stops.filter(s=>s.visited || includeUnvisited===true) : undefined;
    const [rows]=await pool.query('SELECT details,created_at FROM ambassador_mining_routes WHERE owner_id=?',[owner]);
    const cutoff=Date.now()-days*86400000;
    const recent=rows.flatMap(r=>parse(r.details).stops.filter(s=>new Date(r.created_at).getTime()>=cutoff || Date.parse(s.visited)>=cutoff));
    const {route:planned,origin:start}=await plan({location,origin,radius,category,loop,places,recent});
    const item={id:randomUUID(),origin:start,loop,...planned};
    await pool.query('INSERT INTO ambassador_mining_routes(id,owner_id,details) VALUES(?,?,?)',[item.id,owner,JSON.stringify(item)]);
    return item;
  } finally { active.delete(owner); }
}));
export default router;
