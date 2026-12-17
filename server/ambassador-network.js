import {randomUUID} from 'node:crypto';
import pool from './db.js';
import {audit, fail, get, parse, transaction} from './workflow-store.js';
import {activeNetworkMember, networkAwards, normalizeNetworkTerms, publicNetworkTerms, networkSourceKinds, networkSourceStatuses} from './ambassador-network-policy.js';

const roots = new Set(['super_admin','root_admin']);
export function assertNetworkContext(req, admin=false) {
  const p=parse(req.user?.profile);
  if (!req.user || req.actor || req.user.is_impersonating || req.user.demo_session || req.merchantPreview || req.merchantContext || req.demoSession || p.is_demo || p.demo_session_id) throw fail(403,'Exit preview and demo sessions before managing ambassador networks');
  if (admin ? !roots.has(req.user.role) : !roots.has(req.user.role) && !['ambassador','dealer_admin'].includes(req.user.role)) throw fail(403,admin?'Super Admin permission required':'Ambassador owner permission required');
}
export async function freshNetworkActor(db, req, admin=false) {
  assertNetworkContext(req,admin);
  const [[u]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?',[req.user.id]);
  if (!u || u.status!=='active' || u.role!==req.user.role) throw fail(403,'Active account permission required');
  assertNetworkContext({...req,user:{...u,profile:parse(u.profile)}},admin);
  return {...u,profile:parse(u.profile)};
}

export async function initializeAmbassadorNetwork(db=pool) {
  // Financial terms use microsecond cutovers. New earning timestamps must have
  // the same precision so a payable created later in that second is not lost.
  const [[precision]]=await db.query("SELECT DATETIME_PRECISION AS precision_value FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ambassador_usd_payouts' AND COLUMN_NAME='created_at'");
  if(Number(precision?.precision_value)!==6)await db.query('ALTER TABLE ambassador_usd_payouts MODIFY created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)');
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_network_program(id INT PRIMARY KEY, started_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB`);
  await db.query('INSERT IGNORE INTO ambassador_network_program(id) VALUES(1)');
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_network_terms(
    ambassador_id VARCHAR(100) PRIMARY KEY, allow_sub_ambassadors BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE, commission_bps INT NOT NULL DEFAULT 0, signup_bonus_cents BIGINT NOT NULL DEFAULT 0,
    autopay_enabled BOOLEAN NOT NULL DEFAULT FALSE, agreement_reference VARCHAR(200) NOT NULL DEFAULT '', version INT NOT NULL DEFAULT 0,
    effective_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_by CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_network_terms_history(
    ambassador_id VARCHAR(100) NOT NULL, version INT NOT NULL, allow_sub_ambassadors BOOLEAN NOT NULL, enabled BOOLEAN NOT NULL,
    commission_bps INT NOT NULL, signup_bonus_cents BIGINT NOT NULL, autopay_enabled BOOLEAN NOT NULL,
    agreement_reference VARCHAR(200) NOT NULL, effective_at DATETIME(6) NOT NULL, updated_by CHAR(36) NOT NULL,
    PRIMARY KEY(ambassador_id,version), INDEX effective_terms(ambassador_id,effective_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_network_batches(
    id CHAR(36) PRIMARY KEY, trigger_source VARCHAR(32) NOT NULL, awards_count INT NOT NULL DEFAULT 0,
    total_cents BIGINT NOT NULL DEFAULT 0, status VARCHAR(32) NOT NULL DEFAULT 'queued', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_network_awards(
    id CHAR(36) PRIMARY KEY, parent_id VARCHAR(100) NOT NULL, child_id VARCHAR(100) NOT NULL, source_payout_id CHAR(36) NOT NULL,
    kind VARCHAR(40) NOT NULL, amount_cents BIGINT NOT NULL, source_amount_cents BIGINT NOT NULL, commission_bps INT NULL,
    terms_version INT NOT NULL, status VARCHAR(32) NOT NULL DEFAULT 'queued', payout_id CHAR(36) UNIQUE NOT NULL,
    batch_id CHAR(36) NOT NULL, award_key CHAR(64) UNIQUE NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX network_parent(parent_id,created_at), INDEX network_source(source_payout_id), INDEX network_batch(batch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS ambassador_network_sources(
    source_payout_id CHAR(36) PRIMARY KEY, parent_id VARCHAR(100) NULL, outcome VARCHAR(40) NOT NULL,
    awards_count INT NOT NULL DEFAULT 0, processed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

async function member(db,id,lock=false) {
  const record=await get(db,'Ambassador',id,lock);
  if (!record?.user_id) return {record,user:null};
  const [[u]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?',[record.user_id]);
  return {record,user:u?{...u,profile:parse(u.profile)}:null};
}

export async function networkRelationshipAcyclic(db,parentId,childId) {
  const seen=new Set([childId]); let current=parentId;
  for(let depth=0;depth<64;depth++) {
    if(seen.has(current))return false;
    seen.add(current);
    const [rows]=await db.query("SELECT referrer_id FROM signup_referrals WHERE account_type='ambassador' AND account_id=? AND referrer_type='Ambassador'",[current]);
    if(!rows.length)return true;
    if(rows.length!==1||!rows[0].referrer_id)return false;
    current=rows[0].referrer_id;
  }
  return false;
}

// Caller first holds ambassador_usdc_config. Both the manual and automated
// payment paths must validate the original funded earning, not just a queued total.
export async function assertNetworkPayable(db,payout) {
  if(!['sub_ambassador_commission','sub_ambassador_bonus'].includes(payout.kind))return;
  const [[award]]=await db.query('SELECT * FROM ambassador_network_awards WHERE payout_id=?',[payout.id]);
  if(!award||award.parent_id!==payout.ambassador_id||String(award.amount_cents)!==String(payout.amount_cents))throw fail(409,'Network award does not match the payable');
  const [[terms]]=await db.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=? FOR UPDATE',[award.parent_id]);
  const [[source]]=await db.query('SELECT * FROM ambassador_usd_payouts WHERE id=? FOR UPDATE',[award.source_payout_id]);
  if(!terms?.enabled||!source||!networkSourceKinds.has(source.kind)||!['usdc_paid','transferred'].includes(source.status)||source.ambassador_id!==award.child_id||source.currency!=='usd'||!source.funding_reference||!source.reviewed_by||String(source.amount_cents)!==String(award.source_amount_cents))throw fail(409,'The underlying sub-ambassador earnings must be paid and agreed compensation must remain enabled');
  const [refs]=await db.query("SELECT user_id,referrer_id FROM signup_referrals WHERE account_type='ambassador' AND account_id=? AND referrer_type='Ambassador'",[award.child_id]);
  const parent=await member(db,award.parent_id,true), child=await member(db,award.child_id,true);
  if(refs.length!==1||refs[0].referrer_id!==award.parent_id||!activeNetworkMember(parent.record,parent.user)||!activeNetworkMember(child.record,child.user)||refs[0].user_id!==child.user.id||parent.user.id===child.user.id||!await networkRelationshipAcyclic(db,award.parent_id,award.child_id))throw fail(409,'The original ambassador referral relationship needs review');
  const [[shared]]=await db.query('SELECT COUNT(*) AS shared FROM ambassador_usdc_wallets a JOIN ambassador_usdc_wallets b ON BINARY a.wallet=BINARY b.wallet WHERE a.ambassador_id=? AND b.ambassador_id=?',[award.parent_id,award.child_id]);
  if(Number(shared.shared))throw fail(409,'Parent and sub-ambassador cannot share a payout wallet');
}

export function createAmbassadorNetwork({db=pool}={}) {
  async function saveTerms(req) {
    assertNetworkContext(req,true);
    const input=normalizeNetworkTerms(req.body || {}), id=String(req.body?.ambassador_id || '');
    if (!id || id.length>100) throw fail(400,'Select an ambassador');
    return transaction(db,async conn=>{
      await freshNetworkActor(conn,req,true);
      // Serialize settings with automatic/manual payout reservations, then signup attribution.
      await conn.query('SELECT id FROM ambassador_usdc_config WHERE id=1 FOR UPDATE');
      await conn.query('INSERT IGNORE INTO ambassador_network_terms(ambassador_id) VALUES(?)',[id]);
      const [[old]]=await conn.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=? FOR UPDATE',[id]);
      if (Number(old.version)!==req.body.expected_version) throw fail(409,'Network terms changed. Refresh before saving');
      const {record,user}=await member(conn,id,true);
      if (!activeNetworkMember(record,user)) throw fail(409,'An active, non-demo ambassador owner is required');
      const version=Number(old.version)+1;
      await conn.query(`UPDATE ambassador_network_terms SET allow_sub_ambassadors=?,enabled=?,commission_bps=?,signup_bonus_cents=?,autopay_enabled=?,agreement_reference=?,version=?,effective_at=CURRENT_TIMESTAMP(6),updated_by=? WHERE ambassador_id=?`,[input.allow_sub_ambassadors,input.enabled,input.commission_bps,input.signup_bonus_cents,input.autopay_enabled,input.agreement_reference,version,req.user.id,id]);
      await conn.query(`INSERT INTO ambassador_network_terms_history(ambassador_id,version,allow_sub_ambassadors,enabled,commission_bps,signup_bonus_cents,autopay_enabled,agreement_reference,effective_at,updated_by) SELECT ambassador_id,version,allow_sub_ambassadors,enabled,commission_bps,signup_bonus_cents,autopay_enabled,agreement_reference,effective_at,updated_by FROM ambassador_network_terms WHERE ambassador_id=?`,[id]);
      const [[saved]]=await conn.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=?',[id]);
      await audit(conn,req,'ambassador.network.terms_saved','Ambassador',id,{before:publicNetworkTerms(old),after:publicNetworkTerms(saved),expense_model:'additional_platform_expense',retroactive:false});
      return {success:true,terms:publicNetworkTerms(saved)};
    });
  }
  async function ownId(conn,req) {
    const actor=await freshNetworkActor(conn,req);
    const id=actor.profile.ambassador_id || actor.profile.dealer_id;
    if (!id) throw fail(403,'An ambassador owner account is required');
    const [rows]=await conn.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND (id=? OR JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.legacy_dealer_id'))=?)",[id,id]);
    if (rows.length!==1) throw fail(403,'A unique ambassador account is required');
    const record={...parse(rows[0].record_json),id:rows[0].id};
    if (!activeNetworkMember(record,actor)) throw fail(403,'Active ambassador owner permission required');
    return record.id;
  }
  async function status(req) {
    const id=await ownId(db,req);
    const [[terms]]=await db.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=?',[id]);
    const [awards]=await db.query(`SELECT a.id,a.child_id,a.kind,a.amount_cents,a.source_amount_cents,a.commission_bps,a.terms_version,a.batch_id,a.created_at,p.status,p.transfer_id FROM ambassador_network_awards a JOIN ambassador_usd_payouts p ON p.id=a.payout_id WHERE a.parent_id=? ORDER BY a.created_at DESC LIMIT 200`,[id]);
    const [[counts]]=await db.query("SELECT COUNT(*) AS total FROM signup_referrals WHERE referrer_type='Ambassador' AND referrer_id=? AND account_type='ambassador'",[id]);
    return {success:true,terms:publicNetworkTerms(terms || {ambassador_id:id}),awards,total_recruits:Number(counts.total)};
  }
  async function admin(req) {
    await freshNetworkActor(db,req,true);
    const [ambassadors]=await db.query("SELECT e.id,JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.name')) AS name,JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.status')) AS status FROM entity_records e WHERE e.entity_name='Ambassador' ORDER BY e.created_at DESC LIMIT 1000");
    const [terms]=await db.query('SELECT * FROM ambassador_network_terms ORDER BY updated_at DESC LIMIT 1000');
    const [awards]=await db.query(`SELECT a.*,p.status AS payout_status,p.transfer_id FROM ambassador_network_awards a JOIN ambassador_usd_payouts p ON p.id=a.payout_id ORDER BY a.created_at DESC LIMIT 500`);
    const [batches]=await db.query(`SELECT b.*,COALESCE(s.paid_count,0) AS paid_count,COALESCE(s.review_count,0) AS review_count FROM ambassador_network_batches b LEFT JOIN (SELECT a.batch_id,SUM(p.status='usdc_paid') AS paid_count,SUM(p.status IN ('usdc_needs_review','reversed_or_partial')) AS review_count FROM ambassador_network_awards a JOIN ambassador_usd_payouts p ON p.id=a.payout_id GROUP BY a.batch_id) s ON s.batch_id=b.id ORDER BY b.created_at DESC LIMIT 100`);
    return {success:true,ambassadors,terms:terms.map(publicNetworkTerms),awards,batches};
  }
  return {saveTerms,status,admin};
}

// Only already reviewed, funded original earnings can generate a direct-parent award.
// The source receipt and both payables are committed together; source/award keys are unique.
export async function buildNetworkBatch({db=pool,req={user:null,ip:null},limit=100}={}) {
  if (!Number.isInteger(limit) || limit<1 || limit>250) throw fail(400,'Batch limit must be between 1 and 250');
  const conn=await db.getConnection(); let locked=false;
  try {
    const [[lock]]=await conn.query("SELECT GET_LOCK('opentill-network-accrual-v1',0) AS acquired");
    locked=Number(lock.acquired)===1;
    if (!locked) return {success:true,busy:true,awards_count:0};
    await conn.beginTransaction();
    if (req.user) await freshNetworkActor(conn,req,true);
    await conn.query('SELECT id FROM ambassador_usdc_config WHERE id=1 FOR UPDATE');
    const [sources]=await conn.query(`SELECT p.* FROM ambassador_usd_payouts p JOIN ambassador_network_program g ON g.id=1 LEFT JOIN ambassador_network_sources n ON n.source_payout_id=p.id WHERE (n.source_payout_id IS NULL OR n.outcome IN ('held_relationship','shared_wallet')) AND p.created_at>=g.started_at AND p.kind IN ('platform_commission','chip_commission','north_residual','north_bonus','card_residual','card_bonus') AND p.status IN ('reviewed','usdc_prepared','usdc_submitted','usdc_paid','transferred') ORDER BY COALESCE(n.processed_at,'1970-01-01'),p.created_at,p.id LIMIT ? FOR UPDATE`,[limit]);
    const batchId=randomUUID(); let count=0,total=0;
    for (const source of sources) {
      const [refs]=await conn.query("SELECT * FROM signup_referrals WHERE account_type='ambassador' AND account_id=? AND referrer_type='Ambassador' FOR UPDATE",[source.ambassador_id]);
      let outcome='no_unique_parent', parentId=null, awards=[];
      if (refs.length===1 && refs[0].referrer_id!==source.ambassador_id) {
        parentId=refs[0].referrer_id;
        // Frozen terms at the earning date prevent later edits from changing accrued obligations.
        const [[terms]]=await conn.query('SELECT * FROM ambassador_network_terms_history WHERE ambassador_id=? AND effective_at<=(SELECT created_at FROM ambassador_usd_payouts WHERE id=?) ORDER BY version DESC LIMIT 1',[parentId,source.id]);
        const parent=await member(conn,parentId,true), child=await member(conn,source.ambassador_id,true);
        outcome='held_relationship';
        const eligible=activeNetworkMember(parent.record,parent.user) && activeNetworkMember(child.record,child.user) && parent.user.id!==child.user.id && refs[0].user_id===child.user.id && await networkRelationshipAcyclic(conn,parentId,source.ambassador_id);
        if (eligible) {
          const [[shared]]=await conn.query('SELECT COUNT(*) AS shared FROM user_wallets a JOIN user_wallets b ON BINARY a.wallet_address=BINARY b.wallet_address WHERE a.user_id=? AND b.user_id=?',[parent.user.id,child.user.id]);
          const [[first]]=await conn.query("SELECT id FROM ambassador_usd_payouts WHERE ambassador_id=? AND kind IN ('platform_commission','chip_commission','north_residual','north_bonus','card_residual','card_bonus') ORDER BY created_at,id LIMIT 1",[source.ambassador_id]);
          outcome=Number(shared.shared)>0?'shared_wallet':!terms?.enabled?'no_effective_terms':'below_minimum';
          if (!Number(shared.shared)) awards=networkAwards({source,parentId,childId:source.ambassador_id,terms,firstEarning:first?.id===source.id});
        }
      }
      for (const award of awards) {
        const [[exists]]=await conn.query('SELECT id FROM ambassador_network_awards WHERE award_key=?',[award.award_key]);
        if (exists) continue;
        if (!count) await conn.query('INSERT INTO ambassador_network_batches(id,trigger_source) VALUES(?,?)',[batchId,req.user?'admin':'scheduled']);
        const id=randomUUID(), payoutId=randomUUID();
        await conn.query(`INSERT INTO ambassador_usd_payouts(id,ambassador_id,kind,source_key,source_reference,amount_cents,agency_net_cents,share_bps,terms_version,funding_reference,reviewed_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,[payoutId,parentId,award.kind,award.award_key,'subamb:'+source.id,award.amount_cents,award.source_amount_cents,award.commission_bps,award.terms_version,source.funding_reference,source.reviewed_by]);
        await conn.query(`INSERT INTO ambassador_network_awards(id,parent_id,child_id,source_payout_id,kind,amount_cents,source_amount_cents,commission_bps,terms_version,payout_id,batch_id,award_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,[id,parentId,source.ambassador_id,source.id,award.kind,award.amount_cents,award.source_amount_cents,award.commission_bps,award.terms_version,payoutId,batchId,award.award_key]);
        await audit(conn,req,'ambassador.network.award_batched','Ambassador',parentId,{award_id:id,payout_id:payoutId,source_payout_id:source.id,child_id:source.ambassador_id,amount_cents:award.amount_cents,terms_version:award.terms_version,expense_model:'additional_platform_expense'});
        count++;total+=award.amount_cents;outcome='batched';
      }
      await conn.query('INSERT INTO ambassador_network_sources(source_payout_id,parent_id,outcome,awards_count) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE outcome=VALUES(outcome),awards_count=VALUES(awards_count),processed_at=CURRENT_TIMESTAMP',[source.id,parentId,outcome,awards.length]);
    }
    if (count) await conn.query('UPDATE ambassador_network_batches SET awards_count=?,total_cents=? WHERE id=?',[count,total,batchId]);
    await conn.commit();
    return {success:true,batch_id:count?batchId:null,awards_count:count,total_cents:total,processed_sources:sources.length};
  } catch(error) {await conn.rollback();throw error;}
  finally {if(locked)await conn.query("SELECT RELEASE_LOCK('opentill-network-accrual-v1')").catch(()=>{});conn.release();}
}
