import { createHash, randomUUID } from 'node:crypto';
import { audit, fail, parse, transaction } from './workflow-store.js';
import { operatorAllowed, requireFlockUser } from './flock-store.js';
import { flockTotals } from './flock-rewards.js';

// Amounts are decimal strings at API and SQL boundaries. Internal limits use
// integer ten-thousandths of DUC and integer lamports. No float comparisons.
export function units(text, scale=4, max=1000000) {
  const match=/^(0|[1-9]\d{0,8})(?:\.(\d+))?$/.exec(String(text));
  if(!match || (match[2]?.length||0)>scale) throw fail(400,'Enter a valid amount within the allowed precision.');
  const amount=BigInt(match[1]+(match[2]||'').padEnd(scale,'0'));
  if(amount>BigInt(max)*10n**BigInt(scale)) throw fail(400,'The requested amount exceeds the limit.');
  return amount;
}
const fmt=(n,scale=4)=>{const s=n.toString().padStart(scale+1,'0');return s.slice(0,-scale)+'.'+s.slice(-scale);};
const lock=async db=>db.query('SELECT id FROM flock_policy WHERE id=1 FOR UPDATE');
const latest=async db=>(await db.query('SELECT * FROM flock_budgets ORDER BY seq DESC LIMIT 1'))[0][0];

export async function initializeFlockPayments(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS flock_budgets (
    seq BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, id CHAR(36) UNIQUE NOT NULL, status VARCHAR(16) NOT NULL,
    vault VARCHAR(44) NOT NULL, source VARCHAR(44) NOT NULL, payer VARCHAR(44) UNIQUE NOT NULL,
    cipher TEXT NOT NULL, policy TEXT NOT NULL, transaction_data TEXT NOT NULL, last_height BIGINT UNSIGNED NOT NULL,
    amount DECIMAL(14,4) NOT NULL, fee_sol DECIMAL(14,9) NOT NULL, daily_duc DECIMAL(14,4) NOT NULL,
    remaining_duc DECIMAL(14,4) NOT NULL, remaining_lamports BIGINT UNSIGNED NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT FALSE, signature VARCHAR(100) UNIQUE, raw_tx TEXT,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await db.query(`CREATE TABLE IF NOT EXISTS flock_awards (
    id CHAR(36) PRIMARY KEY, budget_id CHAR(36) NOT NULL, node_id INT UNSIGNED NOT NULL,
    operator_id CHAR(36) NOT NULL, wallet VARCHAR(44) NOT NULL, amount DECIMAL(14,4) NOT NULL,
    status VARCHAR(16) NOT NULL, approved_by CHAR(36) NOT NULL, signature VARCHAR(100) UNIQUE,
    gross_duc DECIMAL(14,4), fee_lamports BIGINT UNSIGNED, last_height BIGINT UNSIGNED, raw_tx TEXT,
    reserved_at DATETIME(3), paid_at DATETIME(3), created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX(node_id,status), INDEX(budget_id,status,reserved_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

export function budgetView(b) {
  if(!b) return null;
  return {id:b.id,status:b.status,amount:b.amount,fee_sol:b.fee_sol,daily_duc:b.daily_duc,
    remaining_duc:b.remaining_duc,enabled:!!b.enabled,signature:b.signature,vault:b.vault,payer:b.payer};
}
async function owner(db,id,locked=false) {
  const [[user]]=await db.query(`SELECT u.id,u.role,u.status,u.profile,n.status AS node_status FROM flock_nodes n
    JOIN users u ON u.id=n.operator_id WHERE n.id=?`+(locked?' FOR UPDATE':''),[id]);
  if (!operatorAllowed(user)) return {};
  const profile=parse(user.profile);
  const wallet=profile.smpf_wallet_address || profile.solana_wallet_address;
  if(typeof wallet!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return {};
  const [[proof]]=await db.query('SELECT user_id FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ?'+
    (locked?' FOR UPDATE':''),[user.id,wallet]);
  return proof ? {wallet,user} : {};
}

async function summary(db,nodeId,estimate,locked=false) {
  const {wallet,user}=await owner(db,nodeId,locked);
  const [[s]]=await db.query(`SELECT COALESCE(SUM(amount),0) AS approved,
    COALESCE(SUM(IF(status='paid',amount,0)),0) AS paid, MAX(status='review') AS held
    FROM flock_awards WHERE node_id=?`,[nodeId]);
  const approved=units(s.approved,4,999999999),paid=units(s.paid,4,999999999);
  const eligible=estimate?.reward_units || 0n;
  return {approved,paid,eligible,wallet,user,hold:!!s.held || approved>eligible};
}
export async function withPayments(db,snapshot,admin) {
  if(admin) snapshot.budget=budgetView(await latest(db));
  for(const node of snapshot.nodes) {
    const info=await summary(db,node.id,node);
    const {approved,paid,eligible,wallet}=info;
    delete node.reward_units;
    Object.assign(node,{approved_duc:Number(fmt(approved)),paid_duc:Number(fmt(paid)),
      pending_duc:Number(fmt(approved-paid)),available_duc:Number(fmt(eligible>approved ? eligible-approved:0n)),
      wallet_ready:!!wallet,payout_wallet:wallet||null,payout_hold:info.hold});
  }
  return snapshot;
}

export function checkCaps({gross,daily,spent,remaining,fees,feeBalance}) {
  if (![gross,daily,spent,remaining,fees,feeBalance].every(n=>typeof n==='bigint' && n>=0n) || spent>daily)
    throw fail(409,'Inconsistent Flock budget totals.');
  if(gross<=0n||gross>remaining) throw fail(409,'Insufficient Flock budget for this payment including token fees.');
  if(gross>daily) throw fail(409,'The payment including token fees exceeds the daily Flock limit.');
  if(fees<=0n||fees>feeBalance) throw fail(409,'Insufficient Flock fee allocation.');
  if(gross+spent>daily) throw fail(409,'Daily Flock limit reached.','FLOCK_NEXT_DAY');
}

export function assertReview(info,body,amount) {
  if(!info.wallet || info.user?.node_status!=='active' || info.wallet!==body.payout_wallet || info.hold ||
    info.approved!==units(body.previous_approved,4,999999999) || amount<=0n || amount+info.approved>info.eligible)
    throw fail(409,'Refresh the node and verify its wallet and available earnings before approving.');
}

// Bind approval, reservation and funding to the exact journaled data. Never put
// a signed transaction, encrypted key or wallet proof in the audit trail.
const fingerprint = fields => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const approval = a => fingerprint(['flock-approval-v1',a.id,a.budget_id,a.node_id,a.operator_id,a.wallet,a.amount,a.approved_by]);
const reservation = a => fingerprint(['flock-reservation-v1',approval(a),a.signature,a.raw_tx,a.gross_duc,
  String(a.fee_lamports),String(a.last_height)]);
const funding = b => fingerprint(['flock-funding-v1',b.id,b.vault,b.source,b.payer,b.amount,b.fee_sol,b.daily_duc,
  b.signature,b.raw_tx,String(b.last_height)]);
const worker = {ip:null};
async function lastEvent(db,action,id) {
  const [[entry]]=await db.query(`SELECT details FROM audit_logs WHERE action=? AND entity_name='Flock'
    AND record_id=? ORDER BY id DESC LIMIT 1`,[action,id]);
  try { return parse(entry?.details); } catch { return {}; }
}
const recorded = async (db,action,id,expected) => (await lastEvent(db,action,id))?.fingerprint===expected;

async function currentAward(db,a) {
  const estimate=(await flockTotals(db,[a.node_id])).get(a.node_id);
  const info=await summary(db,a.node_id,estimate,true);
  return !info.hold && info.wallet && info.wallet===a.wallet && info.user?.id===a.operator_id &&
    info.user.node_status==='active' && await recorded(db,'flock.reward_approved',a.id,approval(a));
}

async function hold(db,a,reason) {
  const [changed]=await db.query("UPDATE flock_awards SET status='review' WHERE id=? AND budget_id=? AND status=?",
    [a.id,a.budget_id,a.status]);
  if(changed.affectedRows!==1) throw fail(409,'Flock reservation changed.');
  // A signed transaction may already be on chain. Preserve both reservations
  // and stop new sends until the outcome has been reconciled.
  if(a.status==='submitted' || reason==='ledger') {
    await db.query("UPDATE flock_budgets SET enabled=FALSE,status='review' WHERE id=?",[a.budget_id]);
  }
  await audit(db,worker,'flock.reward_review','Flock',a.id,{reason,node_id:a.node_id,budget:a.budget_id});
}

async function ledger(db,b) {
  const [[row]]=await db.query(`SELECT COALESCE(SUM(gross_duc),0) AS reserved,
    COALESCE(SUM(fee_lamports),0) AS fees,
    COALESCE(SUM(IF(reserved_at>=UTC_DATE(),gross_duc,0)),0) AS today,CAST(UTC_DATE() AS CHAR) AS utc_day
    FROM flock_awards WHERE budget_id=? AND reserved_at IS NOT NULL`,[b.id]);
  try {
    const daily=units(b.daily_duc),spent=units(row.today),remaining=units(b.remaining_duc);
    const feeBalance=BigInt(b.remaining_lamports);
    if(remaining+units(row.reserved)!==units(b.amount) || feeBalance+BigInt(row.fees)!==units(b.fee_sol,9,1)
      || !daily || daily>units(b.amount) || spent>daily || !row.utc_day) return null;
    return {daily,spent,remaining,feeBalance,day:row.utc_day};
  } catch { return null; }
}

const permanent = err => [400,403,409,422].includes(err?.status);
function debit(payment,net) {
  const gross=units(payment?.gross_duc);
  if(gross<net || !net || !Number.isSafeInteger(payment.cost_lamports) ||
     !Number.isSafeInteger(payment.last_height) || payment.last_height<=0 || !payment.raw || !payment.signature)
    throw fail(409,'Invalid signed Flock transfer.');
  if(payment.gross_raw!=null || payment.token_fee_raw!=null || payment.decimals!=null) {
    const {decimals,gross_raw,token_fee_raw}=payment;
    if(!Number.isInteger(decimals) || decimals<4 || decimals>9 || !/^\d{1,20}$/.test(gross_raw) || !/^\d{1,20}$/.test(token_fee_raw))
      throw fail(409,'Invalid DUC transfer precision.');
    const scale=10n**BigInt(decimals-4),raw=BigInt(gross_raw);
    if(raw-BigInt(token_fee_raw)!==net*scale || (raw+scale-1n)/scale!==gross)
      throw fail(409,'Inconsistent net DUC or transfer fee.');
  }
  return {gross,fees:BigInt(payment.cost_lamports)};
}

export async function managePayments(pool,req,chain) {
  requireFlockUser(req,true);
  const body=req.body||{}, action=body.action;
  return transaction(pool,async db=>{
    await lock(db);
    const b=await latest(db);
    if(action==='prepare_budget') {
      if(b) {
        const [reserved]=await db.query("SELECT id FROM flock_awards WHERE budget_id=? AND status<>'paid' LIMIT 1",[b.id]);
        if(reserved.length) throw fail(409,'Resolve outstanding rewards before replacing the budget.');
      }
      if(b && !['prepared','failed'].includes(b.status) && !(b.status==='funded'&&units(b.remaining_duc)===0n))
        throw fail(409,'An active or unresolved Flock budget already exists.');
      const amount=units(body.amount), daily=units(body.daily_duc), fees=units(body.fee_sol,9,1);
      if(!amount||!daily||daily>amount||!fees) throw fail(400,'Choose a positive budget, daily cap up to the budget and SOL fee allocation.');
      const id=randomUUID(), input={id,signer:body.signer,amount:fmt(amount),daily_duc:fmt(daily),fee_sol:fmt(fees,9)};
      const prepared=await chain.prepareFlockBudget(input);
      if(b?.status==='prepared') await db.query("UPDATE flock_budgets SET status='cancelled' WHERE id=?",[b.id]);
      await db.query(`INSERT INTO flock_budgets (id,status,vault,source,payer,cipher,policy,transaction_data,last_height,amount,
        fee_sol,daily_duc,remaining_duc,remaining_lamports) VALUES (?,'prepared',?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id,prepared.vault,prepared.source,prepared.payer,prepared.cipher,prepared.policy,prepared.transaction,prepared.last_height,
          input.amount,input.fee_sol,input.daily_duc,input.amount,fees.toString()]);
      await audit(db,req,'flock.budget_prepared','Flock',id,{amount:input.amount,daily:input.daily_duc,fee_sol:input.fee_sol});
      return {success:true,id,transaction:prepared.transaction,policy:prepared.policy,vault:prepared.vault};
    }
    if(!b || ((action!=='approve_reward' || body.id!==undefined) && body.id!==b.id)) throw fail(409,'Refresh the current Flock budget.');
    if(action==='fund_budget') {
      if(b.status!=='prepared') throw fail(409,'This budget is no longer available for signing.');
      const tx=await chain.signFlockBudget({budget:{...b,transaction:b.transaction_data},signed:body.signed});
      await db.query("UPDATE flock_budgets SET status='funding',raw_tx=?,signature=? WHERE id=?",[tx.raw,tx.signature,b.id]);
      await audit(db,req,'flock.budget_signed','Flock',b.id,{signature:tx.signature,
        fingerprint:funding({...b,signature:tx.signature,raw_tx:tx.raw})});
    } else if(action==='autopay'){
      if(typeof body.enabled!=='boolean'||(body.enabled && (b.status!=='funded'||!units(b.remaining_duc)))) throw fail(409,'A finalized, funded budget is required.');
      await db.query('UPDATE flock_budgets SET enabled=? WHERE id=?',[body.enabled,b.id]);
      await audit(db,req,'flock.autopay','Flock',b.id,{enabled:body.enabled});
    } else if(action==='approve_reward'){
      if(!Number.isSafeInteger(body.node_id) || b.status!=='funded') throw fail(409,'A funded budget and active node are required.');
      const id=randomUUID(), amount=units(body.amount);
      const estimate=(await flockTotals(db,[body.node_id])).get(body.node_id);
      const info=await summary(db,body.node_id,estimate,true);
      assertReview(info,body,amount);
      const [[pending]]=await db.query("SELECT COALESCE(SUM(amount),0) AS total FROM flock_awards WHERE budget_id=? AND status='approved'",[b.id]);
      if(amount>units(b.daily_duc)||amount+units(pending.total)>units(b.remaining_duc)) throw fail(409,'Use an amount within the daily limit and available budget.');
      await db.query(`INSERT INTO flock_awards(id,budget_id,node_id,operator_id,wallet,amount,status,approved_by)
        VALUES(?,?,?,?,?,?,'approved',?)`,[id,b.id,body.node_id,info.user.id,info.wallet,fmt(amount),req.user.id]);
      await audit(db,req,'flock.reward_approved','Flock',id,{node_id:body.node_id,amount:fmt(amount),budget:b.id,
        fingerprint:approval({id,budget_id:b.id,node_id:body.node_id,operator_id:info.user.id,
          wallet:info.wallet,amount:fmt(amount),approved_by:req.user.id})});
    } else throw fail(400,'Invalid budget action.');
    return {success:true};
  });
}

export async function reservePayment(pool,chain) {
  return transaction(pool,async db=>{
    await lock(db);
    const b=await latest(db);
    if(!b?.enabled || b.status!=='funded') return;
    const [[inFlight]]=await db.query("SELECT id FROM flock_awards WHERE budget_id=? AND status='submitted' LIMIT 1 FOR UPDATE",[b.id]);
    if(inFlight) return;
    const [[a]]=await db.query(`SELECT * FROM flock_awards WHERE budget_id=? AND status='approved'
      ORDER BY created_at,id LIMIT 1 FOR UPDATE`,[b.id]);
    if(!a) return;
    if(a.signature || a.raw_tx || a.reserved_at || !await currentAward(db,a)) return hold(db,a,'approval');
    const limits=await ledger(db,b);
    if(!limits) return hold(db,a,'ledger');
    const net=units(a.amount);
    if(!net || net>limits.daily || net>limits.remaining || limits.feeBalance<=0n) return hold(db,a,'budget');
    if(net+limits.spent>limits.daily || (await lastEvent(db,'flock.reward_deferred',a.id))?.day===limits.day) return;
    let payment, gross, fees;
    try {
      payment=await chain.buildFlockPayment({budget:{...b,transaction:b.transaction_data},id:a.id,wallet:a.wallet,amount:a.amount});
      ({gross,fees}=debit(payment,net));
      checkCaps({...limits,gross,fees});
    } catch(err) {
      if(err?.code==='FLOCK_NEXT_DAY') {
        // Preserve approval but avoid generating a fresh signature each worker tick.
        await audit(db,worker,'flock.reward_deferred','Flock',a.id,{day:limits.day});
        return;
      }
      if(permanent(err)) return hold(db,a,'transfer');
      throw err;
    }
    // Commit the serialized signature and BOTH reservations before the first
    // broadcast. Retrying can only send these same signed bytes, never a second payment.
    const [reserved]=await db.query(`UPDATE flock_awards SET status='submitted',signature=?,raw_tx=?,gross_duc=?,
      fee_lamports=?,last_height=?,reserved_at=UTC_TIMESTAMP(3)
      WHERE id=? AND budget_id=? AND status='approved' AND signature IS NULL AND reserved_at IS NULL`,
      [payment.signature,payment.raw,fmt(gross),fees.toString(),payment.last_height,a.id,b.id]);
    if(reserved.affectedRows!==1) throw fail(409,'Flock award already reserved.');
    const [charged]=await db.query(`UPDATE flock_budgets SET remaining_duc=remaining_duc-?,remaining_lamports=remaining_lamports-?
      WHERE id=? AND enabled=TRUE AND status='funded' AND remaining_duc>=? AND remaining_lamports>=?`,
      [fmt(gross),fees.toString(),b.id,fmt(gross),fees.toString()]);
    if(charged.affectedRows!==1) throw fail(409,'Flock budget changed.');
    await audit(db,worker,'flock.reward_reserved','Flock',a.id,{node_id:a.node_id,budget:b.id,
      fingerprint:reservation({...a,signature:payment.signature,raw_tx:payment.raw,gross_duc:fmt(gross),
        fee_lamports:fees,last_height:payment.last_height})});
    return true;
  });
}

// RPC status queries can take time. Re-read the locked journal and current
// operator after that wait, immediately before sending the saved bytes.
async function reconcile(pool,chain,b,a) {
  const row=a||b;
  let status;
  try { status=await chain.flockTxStatus(row.signature,row.last_height); }
  catch(err) { if(!permanent(err)) throw err; status='review'; }
  return transaction(pool,async db=>{
    await lock(db);
    const current=await latest(db);
    if(current?.id!==b.id || current.status!==b.status) return;
    if(!a) {
      if(current.signature!==b.signature || !await recorded(db,'flock.budget_signed',b.id,funding(current))) status='review';
      if(status==='pending') {
        try { return await chain.broadcastFlock(current.raw_tx,{...current,transaction:current.transaction_data}); }
        catch(err) { if(!permanent(err)) throw err; status='review'; }
      }
      const next=status==='finalized'?'funded':status==='failed'?'failed':'review';
      await db.query("UPDATE flock_budgets SET status=?,enabled=FALSE,raw_tx=NULL WHERE id=? AND status='funding'",[next,b.id]);
      return;
    }
    const [[award]]=await db.query("SELECT * FROM flock_awards WHERE id=? AND budget_id=? AND status='submitted' FOR UPDATE",[a.id,b.id]);
    if(!award) return;
    if(award.signature!==a.signature || !await recorded(db,'flock.reward_reserved',a.id,reservation(award)))
      return hold(db,award,'reservation');
    if(status==='finalized') {
      await db.query("UPDATE flock_awards SET status='paid',paid_at=UTC_TIMESTAMP(3),raw_tx=NULL WHERE id=? AND status='submitted'",[a.id]);
      return;
    }
    if(status!=='pending') return hold(db,award,'settlement');
    if(!current.enabled) return;
    if(!await currentAward(db,award)) return hold(db,award,'approval');
    if(!await ledger(db,current)) return hold(db,award,'ledger');
    try { return await chain.broadcastFlock(award.raw_tx); }
    catch(err) { if(!permanent(err)) throw err; return hold(db,award,'transfer'); }
  });
}

export async function processFlockPayments(pool,chain) {
  const b=await latest(pool);
  if(!b) return;
  if(b.status==='funding') return reconcile(pool,chain,b);
  if(b.status!=='funded') return;
  const [submitted]=await pool.query("SELECT id,signature,last_height FROM flock_awards WHERE budget_id=? AND status='submitted'",[b.id]);
  for(const a of submitted) await reconcile(pool,chain,b,a);
  if(!submitted.length && b.enabled) await reservePayment(pool,chain);
}
