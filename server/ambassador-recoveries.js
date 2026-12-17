import {lockedProgress,referralTotals,realMerchant} from './referral-batches.js';
import {processingBonus,processingResidual} from '../shared/referral-gateways.js';
import {createHash} from 'node:crypto';
import {bonusTerms,bonusVersion} from '../shared/ambassador-bonus-terms.js';
import {audit,fail,get,list} from './workflow-store.js';
import {currentAmbassador} from './merchant-ambassador-assignment.js';
import {freshNetworkActor} from './ambassador-network.js';
import {termsHash} from './signup-terms.js';

const digest=createHash('sha256').update(bonusTerms).digest('hex');
export const todayUTC=()=>new Date().toISOString().slice(0,10);
const day=86400000;
function asDay(date){
  if(typeof date!=='string'||!/^20\d\d-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
     new Date(date).toISOString().slice(0,10)!==date)throw fail(400,'Provide a valid UTC date.');
  return Date.parse(date)/day;
}
const iso=n=>new Date(n*day).toISOString().slice(0,10);
export function activity(first,now=todayUTC()){
  if(!first)return {eligible:false,latest_start:null,through:null};
  const n=asDay(first),elapsed=asDay(now)-n;
  if(elapsed<0)throw fail(400,'Future sales cannot establish processing activity.');
  return {eligible:elapsed<90,latest_start:first,through:iso(n+89)};
}
export function triggerDate(first,reason,reported,now=todayUTC()){
  const start=asDay(first),date=asDay(reported);
  if(!['cancelled','inactive'].includes(reason)||date<start)throw fail(400,'Check the reason and processor record date.');
  const event=date+(reason==='inactive'?90:0);
  const anniversary=(Number(first.slice(0,4))+1)+first.slice(4);
  // Clamp Feb 29 to the last calendar day of February in the next year.
  const end=asDay(anniversary.endsWith('-02-29')?anniversary.slice(0,-2)+'28':anniversary);
  if(event>asDay(now))throw fail(409,'The cancellation or 90-day inactivity period has not occurred yet.');
  if(event>=end)throw fail(409,'The trigger falls outside the first 12 months.');
  return iso(event);
}
function cents(n){
  const value=Number(n);
  if(n==null||!Number.isSafeInteger(value))throw fail(409,'Reconcile the residual ledger first.');
  return value;
}
export function offsetPlan(balance,gross){
  const owed=0-cents(balance),value=cents(gross);
  if(owed<0||value<=0)throw fail(409,'Invalid earning or residual balance.');
  const credit=Math.min(owed,value);
  return {credit,net:value-credit,after:credit-owed};
}
export async function initializeRecovery(db){
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_bonus_acceptances (
    ambassador_id VARCHAR(100) NOT NULL,user_id CHAR(36) NOT NULL,terms_hash CHAR(64) NOT NULL,
    terms_version VARCHAR(80) NOT NULL,terms_content TEXT NOT NULL,accepted_at DATETIME(6) NOT NULL,
    PRIMARY KEY(ambassador_id,user_id,terms_hash)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_processing_bonuses (
    payout_id CHAR(36) PRIMARY KEY,ambassador_id VARCHAR(100) NOT NULL,merchant_id VARCHAR(100) NOT NULL UNIQUE,
    processing_start DATE NOT NULL,owner_id CHAR(36) NOT NULL,terms_hash CHAR(64) NOT NULL,
    acceptance_ref VARCHAR(100) NOT NULL,INDEX(ambassador_id,processing_start)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_residual_ledger (
    seq BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,ambassador_id VARCHAR(100) NOT NULL,payout_id CHAR(36) NOT NULL UNIQUE,
    reason VARCHAR(20) NOT NULL,delta_cents BIGINT NOT NULL,balance_cents BIGINT NOT NULL,
    reported_on DATE NULL,triggered_on DATE NULL,statement_ref VARCHAR(200) NULL,notice_ref VARCHAR(200) NULL,
    recorded_by CHAR(36) NOT NULL,created_at DATETIME(6) NOT NULL,INDEX(ambassador_id,seq)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export async function acceptance(db,a){
  if(!a.user_id)return null;
  const [[signed]]=await db.query(`SELECT a.id,a.terms_sha256,v.role,v.title,v.content,v.sha256,DATE_FORMAT(a.accepted_at,'%Y-%m-%d') AS accepted
    FROM signup_terms_acceptances a JOIN signup_terms_versions v ON a.version_id=v.id AND v.role=a.role
    WHERE a.user_id=? AND a.role='ambassador'`,[a.user_id]);
  if(signed?.terms_sha256 && signed.terms_sha256===signed.sha256 && termsHash(signed)===signed.sha256 && signed.content.endsWith(bonusTerms))
    return {ref:signed.id,accepted:signed.accepted};
  const [[row]]=await db.query(`SELECT DATE_FORMAT(accepted_at,'%Y-%m-%d') AS accepted FROM ambassador_bonus_acceptances
    WHERE ambassador_id=? AND user_id=? AND terms_hash=?`,[a.id,a.user_id,digest]);
  return row?{ref:bonusVersion,accepted:row.accepted}:null;
}
export async function acceptBonusTerms(db,req,a){
  const u=await freshNetworkActor(db,req);
  if(!['ambassador','dealer_admin'].includes(u.role)||u.id!==a.user_id||![a.id,a.legacy_dealer_id].filter(Boolean).includes(u.profile.ambassador_id||u.profile.dealer_id))
    throw fail(403,'Only this ambassador can accept the processing bonus terms.');
  if(req.body?.accepted!==true || req.body.terms_hash!==digest || req.body.version!==bonusVersion)
    throw fail(409,'Review the current processing bonus terms before accepting.');
  if(!await acceptance(db,a)){
    await db.query(`INSERT INTO ambassador_bonus_acceptances(ambassador_id,user_id,terms_hash,terms_version,terms_content,accepted_at)
      VALUES(?,?,?,?,?,UTC_TIMESTAMP(6))`,[a.id,u.id,digest,bonusVersion,bonusTerms]);
    await audit(db,req,'ambassador.bonus.terms.accepted','Ambassador',a.id,{version:bonusVersion,hash:digest});
  }
  return {success:true};
}
export async function balanceFor(db,id,lock=false){
  const [[last]]=await db.query('SELECT balance_cents FROM ambassador_residual_ledger WHERE ambassador_id=? ORDER BY seq DESC LIMIT 1'+(lock?' FOR UPDATE':''),[id]);
  const balance=last?cents(last.balance_cents):0;
  if(balance>0)throw fail(409,'Reconcile the residual balance.');
  return balance;
}
// Lock the same account before every entry. The subsequent locking read sees the
// last commit even when the enclosing transaction has an older read snapshot.
async function accountLock(db,a){
  const record=await get(db,'Ambassador',a.id,true);
  if(!record||!a.user_id||record.user_id!==a.user_id||record.is_demo||record.is_deleted||record.demo_session_id||record.status!=='active')
    throw fail(409,'An active, unchanged ambassador account is required.');
  return balanceFor(db,a.id,true);
}
export async function saveBonusBinding(db,req,a,payoutId,now=todayUTC()){
  const {merchant_id,processing_start,processing_verified}=req.body;
  if(processing_verified!==true||typeof merchant_id!=='string'||!merchant_id)throw fail(400,'Verify a new referred merchant and its first settled sale.');
  await accountLock(db,a);
  const agreed=await acceptance(db,a);
  if(!agreed||asDay(processing_start)<asDay(agreed.accepted))throw fail(409,'A prospective processing bonus agreement is required before the first sale.');
  const m=await get(db,'Merchant',merchant_id,true);
  if(!realMerchant(m)||m.id!==merchant_id||m.user_id===a.user_id||
    currentAmbassador(m,await list(db,'Ambassador')).id!==a.id)throw fail(409,'Choose an active merchant attributed to this ambassador.');
  if(!(await lockedProgress(db,m.id,processing_start)).met)throw fail(409,'This merchant needs at least $1,000 in cumulative net settled USD credit/debit batches.');
  const [[prior]]=await db.query("SELECT DATE_FORMAT(MAX(processing_start),'%Y-%m-%d') AS latest FROM ambassador_processing_bonuses WHERE ambassador_id=?",[a.id]);
  if(!activity(processing_start,now).eligible&&!activity(prior?.latest,now).eligible)throw fail(409,'A new processing merchant in the last 90 days is required for new bonuses.');
  try{
    await db.query(`INSERT INTO ambassador_processing_bonuses (payout_id,ambassador_id,merchant_id,processing_start,owner_id,terms_hash,acceptance_ref)
      VALUES(?,?,?,?,?,?,?)`,[payoutId,a.id,m.id,processing_start,a.user_id,digest,agreed.ref]);
  }catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This merchant already has a processing bonus.');throw e;}
}
function ref(s){
  if(typeof s!=='string'||s.trim().length<3||s.length>200||/[\x00-\x1f]/.test(s))throw fail(400,'Provide statement and written notice references without sensitive data.');
  return s.trim();
}
export async function recordRecovery(db,req,a,now=todayUTC()){
  await freshNetworkActor(db,req,true);
  const {payout_id,reason,reported_on,statement_ref,notice_ref,confirmed,confirm_cents}=req.body;
  if(confirmed!==true||typeof payout_id!=='string'||!payout_id||req.body.ambassador_id!==a.id)
    throw fail(400,'Confirm the original bonus, processor evidence and written notice.');
  const proof=ref(statement_ref),notice=ref(notice_ref);
  const before=await accountLock(db,a);
  const [[row]]=await db.query(`SELECT p.amount_cents,p.transfer_id,t.amount_units,t.signature,DATE_FORMAT(b.processing_start,'%Y-%m-%d') AS started
    FROM ambassador_processing_bonuses b JOIN ambassador_usd_payouts p ON p.id=b.payout_id AND p.ambassador_id=b.ambassador_id
    JOIN ambassador_usdc_transfers t ON t.payout_id=p.id AND t.status='paid'
    WHERE b.payout_id=? AND b.ambassador_id=? AND b.owner_id=? AND b.terms_hash=? AND (p.kind='north_bonus' OR p.kind='card_bonus')
    AND p.currency='usd' AND p.status='usdc_paid' FOR UPDATE`,[payout_id,a.id,a.user_id,digest]);
  if(!row||!row.transfer_id||row.signature!==row.transfer_id||cents(row.amount_cents)<=0||
    String(row.amount_cents)!==String(confirm_cents)||String(BigInt(row.amount_cents)*10000n)!==String(row.amount_units))
    throw fail(409,'Only a matching finalized USDC bonus under the accepted terms can be recovered.');
  const trigger=triggerDate(row.started,reason,reported_on,now),delta=-cents(row.amount_cents),after=cents(before+delta);
  try{
    await db.query(`INSERT INTO ambassador_residual_ledger(ambassador_id,payout_id,reason,delta_cents,balance_cents,reported_on,triggered_on,statement_ref,notice_ref,recorded_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6))`,[a.id,payout_id,reason,delta,after,reported_on,trigger,proof,notice,req.user.id]);
  }catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This bonus was already recovered.');throw e;}
  await audit(db,req,'ambassador.bonus.recovered','Ambassador',a.id,{payout_id,reason,trigger,delta,after});
  return {success:true,balance_cents:after};
}
export async function applyCredit(db,req,a,payoutId,gross){
  const before=await accountLock(db,a);
  const {credit,net,after}=offsetPlan(before,gross);
  if(req.body.balance_cents!==before||credit&&req.body.offset_confirmed!==true)
    throw fail(409,'Refresh the balance and confirm the residual credit before posting.');
  if(credit){
    await db.query(`INSERT INTO ambassador_residual_ledger(ambassador_id,payout_id,reason,delta_cents,balance_cents,recorded_by,created_at)
      VALUES(?,?,'residual',?,?,?,UTC_TIMESTAMP(6))`,[a.id,payoutId,credit,after,req.user.id]);
    await audit(db,req,'ambassador.residual.credited','Ambassador',a.id,{payout_id:payoutId,gross,credit,net,after});
  }
  return {credit,net,after};
}

export function projectPayable(p,entry){
  const gross=cents(p.amount_cents);
  if(!entry)return {...p,gross_cents:gross,amount_cents:gross};
  const delta=cents(entry.delta_cents);
  if(entry.payout_id!==p.id||entry.ambassador_id!==p.ambassador_id||
     (processingResidual(p.kind)?entry.reason!=='residual'||delta<=0||delta>gross:
      !processingBonus(p.kind)||delta!==-gross||!['cancelled','inactive'].includes(entry.reason)))
    throw fail(409,'Review this payout and its ledger entry.');
  return {...p,gross_cents:gross,amount_cents:gross-Math.max(delta,0),adjustment_cents:delta,
    adjustment_reason:entry.reason,triggered_on:entry.triggered_on,balance_after_cents:cents(entry.balance_cents)};
}
// Preserve the gross source earning for network attribution. Only the remainder
// is available to the existing vault approval workflow.
export async function payableForTransfer(db,p){
  if(!processingResidual(p?.kind))return p;
  const [[entry]]=await db.query('SELECT * FROM ambassador_residual_ledger WHERE payout_id=? FOR UPDATE',[p.id]);
  const projected=projectPayable(p,entry);
  if(projected.amount_cents<=0 || p.status==='residual_offset')throw fail(409,'No residual remains payable.');
  return projected;
}
export async function paymentRows(db,payouts){
  if(!payouts.length)return [];
  const ids=payouts.map(p=>p.id);
  const [entries]=await db.query("SELECT payout_id,ambassador_id,reason,delta_cents,balance_cents,DATE_FORMAT(triggered_on,'%Y-%m-%d') AS triggered_on FROM ambassador_residual_ledger WHERE payout_id IN (?)",[ids]);
  const [bonuses]=await db.query("SELECT payout_id,ambassador_id,DATE_FORMAT(processing_start,'%Y-%m-%d') AS started FROM ambassador_processing_bonuses WHERE payout_id IN (?)",[ids]);
  const [sources]=await db.query('SELECT payout_id,gateway FROM referral_payment_sources WHERE payout_id IN (?)',[ids]);
  const gateways=new Map(sources.map(s=>[s.payout_id,s.gateway]));
  const byId=new Map(entries.map(e=>[e.payout_id,e]));
  const dates=new Map(bonuses.map(b=>[b.payout_id,b]));
  return payouts.map(p=>{
    const b=dates.get(p.id),row=projectPayable(p,byId.get(p.id));
    if(gateways.has(p.id))row.gateway=gateways.get(p.id);
    if(b?.ambassador_id===p.ambassador_id)row.processing_start=b.started;
    return row;
  });
}
export async function bonusSummary(db,a){
  const consent=await acceptance(db,a);
  const [[start]]=await db.query("SELECT DATE_FORMAT(MAX(processing_start),'%Y-%m-%d') AS latest FROM ambassador_processing_bonuses WHERE ambassador_id=?",[a.id]);
  const [entries]=await db.query(`SELECT l.reason,l.delta_cents,l.balance_cents,DATE_FORMAT(l.triggered_on,'%Y-%m-%d') AS triggered_on,
    DATE_FORMAT(l.created_at,'%Y-%m-%d') AS posted,p.source_reference
    FROM ambassador_residual_ledger l JOIN ambassador_usd_payouts p ON p.id=l.payout_id AND p.ambassador_id=l.ambassador_id
    WHERE l.ambassador_id=? ORDER BY l.seq DESC LIMIT 100`,[a.id]);
  return {version:bonusVersion,terms_hash:digest,terms:bonusTerms,accepted:consent?.accepted||null,
    balance_cents:await balanceFor(db,a.id),activity:activity(start?.latest),entries};
}
export async function adminBonusOptions(db,ambassadors){
  const [rows]=await db.query('SELECT l.ambassador_id,l.balance_cents FROM ambassador_residual_ledger l JOIN (SELECT ambassador_id,MAX(seq) AS seq FROM ambassador_residual_ledger GROUP BY ambassador_id) x ON x.seq=l.seq');
  const balances=new Map(rows.map(r=>[r.ambassador_id,cents(r.balance_cents)]));
  const totals=await referralTotals(db);
  const merchants=[];
  for(const m of await list(db,'Merchant')){
    if(!realMerchant(m))continue;
    const id=currentAmbassador(m,ambassadors).id;
    if(id)merchants.push({ambassador_id:id,net_cents:totals.get(m.id)?.net_cents??0,id:m.id,name:m.business_name||m.name||m.id});
  }
  return {merchants,ambassadors:ambassadors.map(a=>({id:a.id,name:a.business_name||a.name||a.id,balance_cents:balances.get(a.id)||0}))};
}
