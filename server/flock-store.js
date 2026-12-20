import { randomBytes, randomUUID } from 'node:crypto';
import { audit, fail, get, parse, transaction } from './workflow-store.js';
import { digest } from './flock-relay.js';
import { flockTotals } from './flock-rewards.js';

export const lastNode = 20;
const roots = new Set(['super_admin', 'root_admin']);
const operators = new Set(['customer','builder','ambassador','dealer_admin','merchant_owner','merchant_admin','merchant_manager']);
const credential = () => randomBytes(32).toString('base64url');
export const hostname = id => 'node' + id + '.opentill.io';
const utc = d => d ? new Date(d).toISOString() : null;
const validId = id => Number.isSafeInteger(id) && id >= 2 && id <= lastNode;
const capacity = 100;
const online = (relay, row) => !!row.token_hash &&
  relay.live(row.id, row.token_hash) && Date.now() - new Date(row.verified_at).getTime() < 75000;

export async function initializeFlock(db) {
  for (const ddl of [
    `CREATE TABLE IF NOT EXISTS flock_policy (
      id TINYINT PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT FALSE, rate_duc DECIMAL(14,4) NOT NULL DEFAULT 0,
      changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), launched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`,
    'INSERT IGNORE INTO flock_policy(id) VALUES(1)',
    `CREATE TABLE IF NOT EXISTS flock_nodes (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, operator_id CHAR(36) NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'pending',
      token_hash CHAR(64) UNIQUE, code_hash CHAR(64) UNIQUE, expires_at DATETIME(3),
      version VARCHAR(24), last_seen_at DATETIME(3), verified_at DATETIME(3), approved_at DATETIME(3),
      served BIGINT UNSIGNED NOT NULL DEFAULT 0, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      INDEX(operator_id)
    ) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS flock_assignments (
      merchant_id VARCHAR(100) PRIMARY KEY, node_id INT UNSIGNED NULL, assigned_at DATETIME(3) NOT NULL,
      INDEX(node_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS flock_routes (
      merchant_id VARCHAR(100) PRIMARY KEY, node_id INT UNSIGNED NULL, assigned_at DATETIME(3) NOT NULL,
      INDEX(node_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS flock_coverage (
      merchant_id VARCHAR(100) NOT NULL,node_id INT UNSIGNED NOT NULL,
      starts_at DATETIME(3) NOT NULL,ends_at DATETIME(3) NOT NULL, rate_duc DECIMAL(14,4) NOT NULL,
      PRIMARY KEY(node_id,merchant_id,starts_at), INDEX(merchant_id,starts_at,ends_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ]) await db.query(ddl);
}

export function operatorAllowed(row) {
  const p = parse(row?.profile);
  return row?.status === 'active' && operators.has(row.role) && !p.is_demo && !p.demo_session && !p.demo_session_id && !p.is_impersonating;
}

export const validOperatorEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[a-z0-9_+'%-]+(?:\.[a-z0-9_+'%-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value) &&
  !/\.invalid$/i.test(value);

// Only the invitation flow may use this predicate. Pending accounts cannot run nodes.
export function invitedOperatorAllowed(row) {
  return row?.status === 'pending' && row.role === 'customer' && parse(row.profile).flock_signup === true &&
    operatorAllowed({...row,status:'active'});
}

export function requireFlockUser(req, admin = false) {
  const u = req.user;
  const p = parse(u?.profile);
  if (!u || u.status !== 'active' || req.actor || req.merchantContext || req.merchantPreview || req.demoSession ||
      u.is_impersonating || u.demo_session || p.is_demo || p.demo_session_id || p.demo_session ||
      (admin ? !roots.has(u.role) : !operatorAllowed(u)) ||
      (u.role === 'customer' && !req.walletAuth)) throw fail(403,'Sign in with your own authorized account to use Flock.');
}

export function eligibleMerchant(m) {
  return !!m?.id && m.status === 'active' && !m.is_demo && !m.demo_session && !m.is_deleted && !m.deleted_at;
}
export function merchantCard(m) {
  return Object.fromEntries(['id','business_name','display_name'].filter(k =>
    typeof m[k] === 'string' && m[k].length <= 200).map(k => [k,m[k]]));
}
const merchantFields = `m.id, JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.business_name')) business_name,
  JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.display_name')) display_name`;
const eligible = `m.entity_name='Merchant' AND JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.status'))='active'
 AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.is_demo')),'false') IN ('false','0','null')
 AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.demo_session')),'false') IN ('false','0','null')
 AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.is_deleted')),'false') IN ('false','0','null')
 AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.record_json,'$.deleted_at')),'null') IN ('null','')`;
export async function cardsFor(db, id) {
  const [rows] = await db.query(`SELECT ${merchantFields} FROM flock_routes r
    JOIN flock_assignments a ON a.merchant_id=r.merchant_id
    JOIN entity_records m ON m.id=a.merchant_id WHERE r.node_id=? AND a.node_id IS NOT NULL
    AND r.assigned_at>=a.assigned_at AND ${eligible} ORDER BY m.id`, [id]);
  return rows.map(merchantCard);
}

const lock = async db => (await db.query('SELECT * FROM flock_policy WHERE id=1 FOR UPDATE'))[0][0];
const nodeColumns = `SELECT n.*,u.email,u.status AS owner_status,u.profile,u.role,
  (SELECT COUNT(*) FROM flock_assignments a WHERE a.node_id=n.id) AS home_count
  FROM flock_nodes n JOIN users u ON u.id=n.operator_id`;
const ownerOK = r => operatorAllowed({ ...r, status: r.owner_status });
const approvedNode = n => !!n && validId(n.id) && n.status==='active' && !!n.approved_at && ownerOK(n);
const serving = (relay,n) => approvedNode(n) && online(relay,n);

export function allocate(nodes, merchants) {
  const available = nodes.filter(n => n.healthy && n.status === 'active')
    .map(n => ({ id:n.id, count:Number(n.merchant_count) }));
  const assigned = [];
  for (const merchant of merchants) {
    available.sort((a,b) => a.count-b.count || a.id-b.id);
    if (!available.length || available[0].count >= capacity) break;
    assigned.push([merchant.id,available[0].id]);
    available[0].count++;
  }
  return assigned;
}

const entryFields = `a.merchant_id,a.node_id AS home,a.assigned_at AS home_since,
  r.node_id AS node,r.assigned_at AS route_since,m.id AS eligible_id`;
const entryTables = `FROM flock_assignments a
  LEFT JOIN flock_routes r ON r.merchant_id=a.merchant_id
  LEFT JOIN entity_records m ON m.id=a.merchant_id AND ${eligible}`;
const current = entry => !!entry.route_since && entry.route_since >= entry.home_since;

// The policy lock serializes assignment, route changes, proofs and rate changes.
// Temporary routes never overwrite home assignments. Reserve healthy homes first,
// retain existing failovers next, then distribute the remaining displaced shops.
async function refreshRoutes(db, relay) {
  const [nodes] = await db.query(nodeColumns + ' ORDER BY n.id');
  const [rows] = await db.query(`SELECT ${entryFields} ${entryTables} ORDER BY a.assigned_at,a.merchant_id`);
  const available = new Map();
  for (const n of nodes) {
    if (!serving(relay,n)) continue;
    const ms=relay.latency?.(n.id);
    available.set(n.id,{id:n.id,count:0,temp:0,ms:Number.isFinite(ms) && ms>=0 ? ms : Infinity});
  }
  const routes=new Map();
  function place(entry,host) {
    if (host) {
      host.count++;
      if (host.id!==entry.home) host.temp++;
    }
    routes.set(entry.merchant_id,{home:entry.home,node:host?.id ?? null});
  }
  const displaced=[];
  for (const entry of rows) {
    const home=available.get(entry.home);
    if (!entry.eligible_id || !entry.home) place(entry,null);
    else if (home && home.count<capacity) place(entry,home);
    else displaced.push(entry);
  }
  const waiting=[];
  for (const entry of displaced) {
    const existing=available.get(entry.node);
    if (current(entry) && existing && existing.count<capacity) place(entry,existing);
    else waiting.push(entry);
  }
  for (const entry of waiting) {
    const candidates=[...available.values()].filter(host=>host.count<capacity);
    const best=Math.min(...candidates.map(host=>host.ms));
    const nearby=candidates.filter(host=>host.ms<=best+50);
    nearby.sort((a,b)=>a.count-b.count || a.ms-b.ms || a.id-b.id);
    place(entry,nearby[0]);
  }
  const changed=rows.filter(entry=>!current(entry) || entry.node!==routes.get(entry.merchant_id).node);
  if (changed.length) {
    const [[{now}]]=await db.query('SELECT UTC_TIMESTAMP(3) AS now');
    await db.query(`INSERT INTO flock_routes (merchant_id,node_id,assigned_at) VALUES ?
      ON DUPLICATE KEY UPDATE node_id=VALUES(node_id),assigned_at=VALUES(assigned_at)`,
      [changed.map(entry=>[entry.merchant_id,routes.get(entry.merchant_id).node,now])]);
  }
  return {nodes,available,routes};
}

// Keep frequent authenticated reads independent of the size of an operator's profile.
const healthFields=`n.id,n.status,n.approved_at,n.token_hash,n.verified_at,
  u.status AS owner_status,u.role,JSON_OBJECT('is_demo',JSON_EXTRACT(u.profile,'$.is_demo'),
    'demo_session',JSON_EXTRACT(u.profile,'$.demo_session'),
    'demo_session_id',JSON_EXTRACT(u.profile,'$.demo_session_id'),
    'is_impersonating',JSON_EXTRACT(u.profile,'$.is_impersonating')) AS profile`;
// Public summary is read-only. It must never rebalance merchants or expose individual hosts.
export async function publicNodeCounts(db, relay) {
  const [rows] = await db.query(`SELECT ${healthFields} FROM flock_nodes n JOIN users u ON u.id=n.operator_id
    WHERE n.status='active' AND n.approved_at IS NOT NULL`);
  const approved = rows.filter(approvedNode);
  return {
    approved_nodes: approved.length,
    online_nodes: approved.filter(node => online(relay, node)).length,
  };
}

async function checkRoute(db,relay,merchantId) {
  // Read both candidates and the route in one snapshot, including during
  // concurrent changes to a merchant's permanent assignment.
  const [nodes]=await db.query(`SELECT ${entryFields},${healthFields} ${entryTables}
    LEFT JOIN flock_nodes n ON n.id IN (a.node_id,r.node_id)
    LEFT JOIN users u ON u.id=n.operator_id WHERE a.merchant_id=?`,[merchantId]);
  const entry=nodes[0];
  if (!entry?.home || !entry.eligible_id) return {nodes,route:{home:null,node:null}};
  if (!current(entry)) return null;
  const healthy=id=>serving(relay,nodes.find(n=>n.id===id));
  if (entry.node && !healthy(entry.node)) return null;
  if (entry.node!==entry.home && healthy(entry.home)) return null;
  if (!entry.node && relay.peers?.size!==0) {
    // A full or partially unavailable fleet must not serialize every API call
    // behind the writer lock. Check at most 19 nodes and their indexed counts.
    const [others]=await db.query(`SELECT ${healthFields} FROM flock_nodes n JOIN users u ON u.id=n.operator_id
      WHERE n.status='active' AND n.approved_at IS NOT NULL AND n.id<>?
      AND (SELECT COUNT(*) FROM flock_routes r WHERE r.node_id=n.id)<?`,[entry.home,capacity]);
    if (others.some(n=>serving(relay,n))) return null;
  }
  return {nodes,route:{home:entry.home,node:entry.node}};
}

// A missing, stale or failed route and a recovered home repair immediately,
// without waiting for the periodic sweep. Pass a pool or an open transaction.
export async function effectiveEntry(db,relay,merchantId) {
  const main={home:null,node:null};
  if (typeof merchantId!=='string' || !merchantId || merchantId.length>100) return main;
  const checked=await checkRoute(db,relay,merchantId);
  if (checked) return checked.route;
  const repair=async conn=>{
    await lock(conn);
    // A concurrent request may already have repaired all affected merchants.
    const fresh=await checkRoute(conn,relay,merchantId);
    if (fresh) return fresh;
    const {nodes,routes}=await refreshRoutes(conn,relay);
    const route=routes.get(merchantId);
    if (route) return {nodes,route};
    // SQL collation may match an older mixed-case identifier.
    const refreshed=await checkRoute(conn,relay,merchantId);
    if (!refreshed) throw fail(503,'The merchant route is changing. Retry in a moment.');
    return refreshed;
  };
  for (let attempt=0;attempt<2;attempt++) {
    const {nodes,route}=await (typeof db.getConnection==='function' ? transaction(db,repair) : repair(db));
    // A peer may have dropped while the database write committed.
    if (!route.node || serving(relay,nodes.find(n=>n.id===route.node))) return route;
  }
  throw fail(503,'The merchant route is changing. Retry in a moment.');
}

async function balance(db, relay, policy, includeExisting) {
  const {nodes,available}=await refreshRoutes(db,relay);
  if (!available.size) return 0;
  const [merchants] = await db.query(`SELECT m.id FROM entity_records m LEFT JOIN flock_assignments a
    ON a.merchant_id=m.id WHERE ${eligible} AND a.merchant_id IS NULL
    ${includeExisting ? '' : 'AND m.created_at >= ?'} ORDER BY m.created_at,m.id LIMIT 1900`,
    includeExisting ? [] : [policy.launched_at]);
  const choices = allocate(nodes.map(n=>({...n,healthy:available.has(n.id),
    merchant_count:Math.max(Number(n.home_count),available.get(n.id)?.count||0)})), merchants);
  if (choices.length) {
    const [[{now}]]=await db.query('SELECT UTC_TIMESTAMP(3) AS now');
    const values=choices.map(([merchant,id])=>[merchant,id,now]);
    await db.query('INSERT INTO flock_assignments(merchant_id,node_id,assigned_at) VALUES ?',[values]);
    await db.query('INSERT INTO flock_routes(merchant_id,node_id,assigned_at) VALUES ?',[values]);
  }
  return choices.length;
}
export async function autoBalance(pool, relay) {
  relay.sweep();
  return transaction(pool, async db => balance(db, relay, await lock(db), false));
}

// Refresh only the visible nodes. This read never acquires a policy lock,
// rebalances merchants or recomputes reward totals.
export async function resourceOverview(db,relay,req,admin) {
  requireFlockUser(req,admin);
  const [rows]=await db.query('SELECT id,token_hash FROM flock_nodes'+(admin?'':' WHERE operator_id=?')+' ORDER BY id',
    admin?[]:[req.user.id]);
  return {success:true,nodes:rows.map(row=>({id:row.id,resources:relay.resources(row.id,row.token_hash)}))};
}

export async function overview(db, relay, req, admin) {
  requireFlockUser(req,admin);
  const snapshot=async conn=>{
    const policy=await lock(conn);
    const {nodes,available,routes}=await refreshRoutes(conn,relay);
    const rows=nodes.filter(r=>admin || r.operator_id===req.user.id);
    const [merchants]=admin ? await conn.query(`SELECT ${merchantFields},a.node_id FROM entity_records m
      LEFT JOIN flock_assignments a ON m.id=a.merchant_id WHERE ${eligible} ORDER BY business_name, m.id`) : [[]];
    return {policy,rows,available,routes,merchants,full:nodes.some(n=>n.id>=lastNode)};
  };
  const {policy,rows,available,routes,merchants,full}=typeof db.getConnection==='function' ? await transaction(db,snapshot) : await snapshot(db);
  const totals = await flockTotals(db, rows.map(r=>r.id));
  const nodes = rows.map(r=>({
    id:r.id,hostname:hostname(r.id),status:r.status,enrolled:!!r.token_hash,
    resources:relay.resources?.(r.id,r.token_hash) ?? null,
    healthy:ownerOK(r) && online(relay,r),last_seen_at:utc(r.last_seen_at),verified_at:utc(r.verified_at),
    version:r.version,home_count:Number(r.home_count),merchant_count:available.get(r.id)?.count||0,temp_count:available.get(r.id)?.temp||0,
    served:Number(r.served),created_at:utc(r.created_at),
    processing_cents:0,transactions:0,reward_duc:0,...totals.get(r.id),...(admin && {operator_email:r.email})
  }));
  for (const node of nodes) Object.defineProperty(node,'reward_units',{value:totals.get(node.id)?.reward_units||0n,configurable:true});
  const result = {success:true,nodes,rate_duc:Number(policy.rate_duc),rewards_enabled:!!policy.enabled,auto_balance:true};
  if (!admin) result.add_node_blocker=additionBlocker(rows,full);
  if (admin) {
    result.merchants = merchants.map(m => ({id:m.id,name:m.business_name||m.display_name||m.id,
      node_id:m.node_id,effective_node_id:routes.get(m.id)?.node ?? null}));
  }
  return result;
}

export function validateRate({rate_duc, enabled}) {
  if (typeof enabled !== 'boolean' || typeof rate_duc !== 'number' || !Number.isFinite(rate_duc) ||
    rate_duc < 0 || rate_duc > 1000000 || (enabled && rate_duc===0) ||
    !/^\d+(\.\d{1,4})?$/.test(String(rate_duc))) throw fail(400,'Enter a valid DUC rate with up to four decimal places.');
  return rate_duc.toFixed(4);
}

// Both allocation paths hold the same policy row until the insert commits.
async function nextNodeId(db) {
  const [[{ highest }]]=await db.query('SELECT COALESCE(MAX(id),1) highest FROM flock_nodes');
  if (highest>=lastNode) throw fail(409,'All 19 Flock node names are reserved.');
  return Number(highest)+1;
}

function additionBlocker(owned, full) {
  if (owned.some(n=>n.status==='pending')) return 'Finish setup and wait for approval of your pending node before adding another.';
  if (!owned.some(n=>n.status==='active' && n.approved_at)) return 'You need an active, approved node before you can add another.';
  return full ? 'All 19 Flock node names are reserved.' : null;
}

export async function addOperatorNode(pool,req) {
  requireFlockUser(req);
  const body=req.body || {};
  if (body.action!=='add_node' || !validId(body.after_node_id) ||
      Object.keys(body).some(k=>!['action','session_id','after_node_id'].includes(k)))
    throw fail(400,'Refresh the dashboard and use Add node.');
  return transaction(pool,async db=>{
    if (!await lock(db)) throw fail(503,'Node allocation is temporarily unavailable.');
    if (!await operatorMembership(db,req,true)) throw fail(403,'Connect the assigned operator wallet.');
    const [owned]=await db.query('SELECT id,status,approved_at FROM flock_nodes WHERE operator_id=? ORDER BY id FOR UPDATE',[req.user.id]);
    // Reject stale tabs and repeated requests even if the new node was already approved.
    if (owned.at(-1)?.id!==body.after_node_id) throw fail(409,'Your node list changed. Refresh before adding another.');
    const blocked=additionBlocker(owned,false);
    if (blocked) throw fail(409,blocked);
    const id=await nextNodeId(db);
    await db.query('INSERT INTO flock_nodes (id,operator_id) VALUES (?,?)',[id,req.user.id]);
    await audit(db,req,'flock.add_node','Flock',String(id),{operator_id:req.user.id,hostname:hostname(id)});
    return {success:true,node_id:id,hostname:hostname(id)};
  });
}

export async function manageFlock(pool, relay, req) {
  requireFlockUser(req,true);
  const body=req.body || {}, {action,node_id:id}=body;
  if (action === 'overview') return overview(pool,relay,req,true);
  const result=await transaction(pool, async db=>{
    const policy=await lock(db);
    let recordId=id, details={};
    if(action==='create'){
      const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
      if (!validOperatorEmail(email)) throw fail(400,'Enter a valid operator email address.');
      const [[operator]]=await db.query('SELECT id,status,role,profile,email FROM users WHERE email=? FOR UPDATE',[email]);
      if (operator && (!operatorAllowed(operator) || operator.email.toLowerCase()!==email))
        throw fail(400,invitedOperatorAllowed(operator) ? 'Resend the invitation for the existing pending node.' :
          'Choose a new email or an active non-admin merchant, customer, ambassador or builder account.');
      recordId=await nextNodeId(db);
      const operatorId=operator?.id || randomUUID();
      if (!operator) {
        await db.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',
          [operatorId,'Flock operator',email,'!wallet-only','customer','pending',JSON.stringify({flock_signup:true})]);
      }
      await db.query('INSERT INTO flock_nodes (id,operator_id) VALUES (?,?)',[recordId,operatorId]);
      details={operator_id:operatorId,hostname:hostname(recordId),invited_account:!operator};
    } else if(action==='rate'){
      const rate=validateRate(body);
      await db.query('UPDATE flock_policy SET enabled=?,rate_duc=?,changed_at=UTC_TIMESTAMP(3) WHERE id=1',[body.enabled,rate]);
      recordId='network';details={enabled:body.enabled,rate_duc:rate};
    } else if(action==='rebalance'){
      details={assigned:await balance(db,relay,policy,true)};recordId='network';
    } else if(action==='status'||action==='assign'){
      if (!validId(id) && !(action==='assign' && id===null)) throw fail(400,'Invalid node.');
      const [[node]]=id === null ? [[]] : await db.query(nodeColumns+' WHERE n.id=?',[id]);
      if (id!==null && !node) throw fail(404,'Node not found.');
      if(action==='status'){
        if(!['active','paused'].includes(body.status)) throw fail(400,'Invalid node status.');
        if(body.status==='active' && (!ownerOK(node)||!online(relay,node))) throw fail(409,'Connect the node and wait for a successful hosting check before approval.');
        if(body.status==='paused') {
          await db.query("UPDATE flock_nodes SET status='paused',approved_at=NULL,verified_at=NULL,code_hash=NULL,expires_at=NULL WHERE id=?",[id]);
        } else if(node.status!=='active') {
          await db.query("UPDATE flock_nodes SET status='active',approved_at=UTC_TIMESTAMP(3) WHERE id=?",[id]);
        }
        details={status:body.status};
      } else {
        const merchant=await get(db,'Merchant',body.merchant_id,true);
        if(!eligibleMerchant(merchant)) throw fail(400,'Choose an active, non-demo merchant.');
        if(node && !serving(relay,node)) throw fail(409,'Choose a healthy approved node.');
        const {routes,available}=await refreshRoutes(db,relay);
        const previous=routes.get(merchant.id);
        if(node && previous?.home!==id && (node.home_count>=capacity ||
          (previous?.node!==id && available.get(id)?.count>=capacity))) throw fail(409,'Choose a node with fewer than 100 merchants.');
        await db.query(`INSERT INTO flock_assignments (merchant_id,node_id,assigned_at) VALUES (?,?,UTC_TIMESTAMP(3))
          ON DUPLICATE KEY UPDATE node_id=VALUES(node_id),assigned_at=VALUES(assigned_at)`,[merchant.id,id]);
        recordId=merchant.id;details={previous:previous?.home??null,node_id:id};
      }
      await refreshRoutes(db,relay);
    } else throw fail(400,'Unknown network action.');
    await audit(db,req,'flock.'+action,'Flock',String(recordId),details);
    return {success:true,...(action==='create' && {hostname:hostname(recordId),node_id:recordId}),...(action==='rebalance' && details)};
  });
  if(action==='status' && body.status==='paused') relay.close(id);
  return result;
}

export async function issueCode(pool, relay, req) {
  requireFlockUser(req);
  const id=req.body.node_id;
  if (!validId(id)) throw fail(400,'Invalid node.');
  const code=credential();
  const expires=new Date(Date.now()+600000);
  await transaction(pool,async db=>{
    await lock(db);
    if (!await operatorMembership(db,req,true)) throw fail(403,'Connect the assigned operator wallet.');
    const [result]=await db.query(`UPDATE flock_nodes SET token_hash=NULL,code_hash=?,expires_at=?,last_seen_at=NULL,
      verified_at=NULL,approved_at=NULL,version=NULL,status=IF(status='paused','paused','pending')
      WHERE id=? AND operator_id=?`, [digest(code),expires,id,req.user.id]);
    if(result.affectedRows!==1) throw fail(403,'This node is not assigned to you.');
    await refreshRoutes(db,relay);
    await audit(db,req,'flock.issue_code','Flock',String(id));
  });
  relay.close(id);
  return {success:true,code,expires_at:expires.toISOString()};
}

const validSecret = value => typeof value==='string' && /^[\w-]{43}$/.test(value);
export async function enroll(pool, code, replaceHostname) {
  const invalid=()=>fail(403,'Invalid or expired enrollment code.');
  if(!validSecret(code)) throw invalid();
  return transaction(pool,async db=>{
    const [[node]]=await db.query(`SELECT n.id,u.status,u.profile,u.role FROM flock_nodes n
      JOIN users u ON u.id=n.operator_id WHERE n.code_hash=? AND n.expires_at>UTC_TIMESTAMP(3) FOR UPDATE`,[digest(code)]);
    if(!node || !operatorAllowed(node)) throw invalid();
    const assignedHostname=hostname(node.id);
    if(replaceHostname!==undefined && replaceHostname!==assignedHostname) throw invalid();
    const token=credential();
    await db.query('UPDATE flock_nodes SET code_hash=NULL, expires_at=NULL, token_hash=? WHERE id=?',[digest(token),node.id]);
    return {hostname:assignedHostname,token};
  });
}

export async function authenticateAgent(db, token, version) {
  const invalid=()=>fail(401,'Node enrollment required.');
  if(!validSecret(token)) throw invalid();
  const fingerprint=digest(token);
  const [[row]]=await db.query(`SELECT n.id,u.status,u.role,u.profile FROM flock_nodes n
    JOIN users u ON u.id=n.operator_id WHERE n.token_hash=?`,[fingerprint]);
  if(!row || !operatorAllowed(row)) throw invalid();
  if(typeof version!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)) throw fail(400,'Invalid runner version.');
  return {id:row.id,fingerprint,version};
}

export function proofFor(pool,{id,fingerprint,version}) {
  return {
    async cards() {
      const [[node]]=await pool.query(nodeColumns+' WHERE n.id=? AND n.token_hash=?',[id,fingerprint]);
      return node?.status==='active' && node.approved_at && ownerOK(node) ? cardsFor(pool,id) : [];
    },
    confirm:previous=>transaction(pool,async db=>{
      const policy=await lock(db);
      const [[node]]=await db.query(nodeColumns+' WHERE n.id=? AND n.token_hash=?',[id,fingerprint]);
      if(!node || !ownerOK(node)) throw fail(403,'Node unavailable.');
      const [[{now}]]=await db.query('SELECT UTC_TIMESTAMP(3) AS now');
      const last=node.verified_at;
      if(node.status==='active' && node.approved_at && last && previous?.timestamp===last.getTime() &&
           now>last && now-last<=75000 && previous.ids.length) {
        const rate=policy.enabled?policy.rate_duc:'0.0000';
        const [hosted]=await db.query(`SELECT r.merchant_id,r.assigned_at FROM flock_routes r
          JOIN flock_assignments a ON a.merchant_id=r.merchant_id
          JOIN entity_records m ON a.merchant_id=m.id WHERE r.node_id=? AND a.node_id IS NOT NULL
          AND r.assigned_at>=a.assigned_at AND r.merchant_id IN (?) AND ${eligible}`,
          [id,previous.ids]);
        // Extend adjacent windows in place. No time before assignment, approval
        // or the current rate is credited, and intervals never extend into the future.
        for (const a of hosted) {
          const start=new Date(Math.max(last,a.assigned_at,policy.changed_at,node.approved_at));
          if(start>=now) continue;
          const [updated]=await db.query(`UPDATE flock_coverage SET ends_at=?
            WHERE node_id=? AND merchant_id=? AND ends_at=? AND rate_duc=?`,[now,id,a.merchant_id,start,rate]);
          if(!updated.affectedRows) await db.query(`INSERT INTO flock_coverage
            (node_id,merchant_id,starts_at,ends_at,rate_duc) VALUES (?,?,?,?,?)`,[id,a.merchant_id,start,now,rate]);
        }
      }
      await db.query('UPDATE flock_nodes SET verified_at=?,last_seen_at=?,version=? WHERE id=? AND token_hash=?',
        [now,now,version,id,fingerprint]);
      return now.getTime();
    })
  };
}

export async function operatorMembership(db, req, lockWallet=false) {
  if (!operatorAllowed(req.user) || req.actor || req.merchantPreview || req.merchantContext || req.demoSession ||
      req.user.is_impersonating || req.user.demo_session || !req.loginWallet) return false;
  const [rows] = await db.query(`SELECT n.id FROM flock_nodes n JOIN users u ON u.id=n.operator_id
    WHERE n.operator_id=? AND u.status='active' AND u.role=? LIMIT 1`+(lockWallet?' FOR UPDATE':''),[req.user.id,req.user.role]);
  if (!rows.length) return false;
  // Keep wallet lookup separate to support existing MySQL collations.
  const [linked] = await db.query('SELECT 1 FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ? LIMIT 1'+
    (lockWallet?' FOR UPDATE':''),[req.user.id,req.loginWallet]);
  return linked.length>0;
}
