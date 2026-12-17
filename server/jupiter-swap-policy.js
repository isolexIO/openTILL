import pool from './db.js';
import {audit, fail, parse, transaction} from './workflow-store.js';
import {jupiterURL} from '../shared/wallet-funding.js';

// This singleton is deliberately absent from the generic entity API and merchant settings.
const key = ['WalletSwapPolicy', 'jupiter'];
const initial = Object.freeze({enabled:false, version:0});

async function read(db, lock=false) {
  const [rows] = await db.query(
    'SELECT record_json FROM entity_records WHERE entity_name=? AND id=?'+(lock?' FOR UPDATE':''), key
  );
  if (!rows.length && !lock) return initial;
  const policy = parse(rows[0]?.record_json);
  if (rows.length!==1 || typeof policy?.enabled!=='boolean' || !Number.isSafeInteger(policy?.version) || policy.version<0) {
    throw fail(503,'Jupiter Swap settings unavailable.');
  }
  return {enabled:policy.enabled, version:policy.version};
}

export async function jupiterSwapStatus(db=pool) {
  return {success:true, ...await read(db)};
}

export async function requireJupiterSwap(db=pool) {
  const policy=await read(db);
  if (!policy.enabled) throw fail(403,'Jupiter Swap is currently disabled.','JUPITER_SWAP_DISABLED');
  return policy.version;
}

export async function saveJupiterSwap(req,db=pool) {
  const user=req.user;
  if (!user?.id) throw fail(401,'Sign-in required.');
  const profile=parse(user.profile);
  if (!['super_admin','root_admin'].includes(user.role) || user.status!=='active' ||
      req.actor || req.merchantPreview || req.merchantContext || req.demoSession || req.demo_session || req.is_impersonating ||
      [user,profile].some(u=>u?.is_impersonating || u?.demo_session || u?.demo_session_id || u?.is_demo)) {
    throw fail(403,'Only a live Super Admin can change Jupiter Swap.');
  }
  const {enabled,version,...other}=req.body||{};
  if (typeof enabled!=='boolean' || !Number.isSafeInteger(version) || version<0 || version>=Number.MAX_SAFE_INTEGER || Object.keys(other).length) {
    throw fail(400,'Expected a switch value and the current settings version.');
  }
  return transaction(db,async conn=>{
    await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?) ON DUPLICATE KEY UPDATE id=id',
      [...key,JSON.stringify(initial)]);
    const old=await read(conn,true);
    if (old.version!==version) throw fail(409,'The Jupiter Swap setting changed. Refresh and try again.');
    if (enabled===old.enabled) return {success:true,...old};
    const next={enabled,version:version+1};
    await conn.query('UPDATE entity_records SET record_json=? WHERE entity_name=? AND id=?',[JSON.stringify(next),...key]);
    await audit(conn,req,'jupiter.swap.availability.updated',key[0],key[1],{before:old.enabled,...next});
    return {success:true,...next};
  });
}

// Recheck on navigation, including links rendered before an administrator switched swaps off.
export function openJupiterPair(db=pool) {
  return async (req,res)=>{
    res.set('Cache-Control','private, no-store').set('Referrer-Policy','no-referrer').type('text/plain');
    let url;
    try { url=jupiterURL(req.params.from,req.params.to); }
    catch { return res.status(400).send('Choose a supported token pair.'); }
    try { await requireJupiterSwap(db); }
    catch (e) {
      if (e.code==='JUPITER_SWAP_DISABLED') return res.status(403).send('Jupiter Swap is currently disabled. Return to your wallet.');
      return res.status(503).send('Jupiter Swap is unavailable. Try again later.');
    }
    return res.redirect(302,url);
  };
}
