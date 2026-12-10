import {configuredNorthMainAgentId} from './north-agent-config.js';
import pool from './db.js';
import {audit,fail,get,parse,transaction} from './workflow-store.js';
import {parseAppSubmit} from './appsubmit-policy.js';
import {assertNetworkFieldsUnchanged} from './ambassador-network-policy.js';

export const eligibleAmbassador=a=>Boolean(a?.id&&a.status==='active'&&!a.is_demo&&!a.demo_session_id&&!a.is_deleted);

export async function initializeAppSubmitPool(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS north_appsubmit_approvals (
    ambassador_id CHAR(36) PRIMARY KEY,approved_by CHAR(36) NOT NULL,
    approved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS north_appsubmit_inventory (
    source_id VARCHAR(100) PRIMARY KEY,apply_url VARCHAR(500) NOT NULL,
    parent_agent_id VARCHAR(100) NOT NULL,campaign_name VARCHAR(160) NOT NULL,
    verification_note VARCHAR(1000) NOT NULL,state VARCHAR(16) NOT NULL DEFAULT 'available',
    ambassador_id CHAR(36) NULL,version INT NOT NULL DEFAULT 1,
    created_by CHAR(36) NULL,assigned_by CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,assigned_at TIMESTAMP NULL,
    INDEX north_appsubmit_available(parent_agent_id,state,created_at),
    INDEX north_appsubmit_ambassador(ambassador_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  // Existing attachments, including paused ones, remain permanently reserved.
  await db.query(`INSERT IGNORE INTO north_appsubmit_inventory
    (source_id,apply_url,parent_agent_id,campaign_name,verification_note,state,ambassador_id,created_by,assigned_by,assigned_at)
    SELECT source_id,apply_url,parent_agent_id,campaign_name,verification_note,'assigned',ambassador_id,updated_by,updated_by,updated_at
    FROM ambassador_appsubmit_profiles`);
}

export async function approveAppSubmit(db,req,ambassador){
  if(!['root_admin','super_admin'].includes(req.user?.role)||req.merchantPreview||req.merchantContext||req.demoSession||parse(req.user?.profile).is_demo)throw fail(403,'Super Admin approval outside merchant and demo sessions is required');
  if(!eligibleAmbassador(ambassador))throw fail(409,'Approve an active non-demo ambassador first');
  const [added]=await db.query('INSERT IGNORE INTO north_appsubmit_approvals (ambassador_id,approved_by) VALUES (?,?)',[ambassador.id,req.user.id]);
  if(added.affectedRows)await audit(db,req,'ambassador.appsubmit.pool_approved','Ambassador',ambassador.id,{external_submission:false});
}

export async function saveAmbassadorWithAppSubmitApproval(record,req,expectedUpdatedDate){
  if(!['root_admin','super_admin','admin'].includes(req.user?.role)||req.merchantPreview||req.merchantContext||req.demoSession||parse(req.user?.profile).is_demo)throw fail(403,'Administrator permission outside merchant and demo sessions is required');
  return transaction(pool,async db=>{
    const program=await lockAppSubmitProgram(db);
    const old=await get(db,'Ambassador',String(record.id),true);
    assertNetworkFieldsUnchanged(old,record);
    if(old&&(!expectedUpdatedDate||expectedUpdatedDate!==old.updated_date))throw fail(409,'Ambassador changed. Refresh before saving or approving');
    if(!old){
      const [[history]]=await db.query('SELECT source_id FROM north_appsubmit_inventory WHERE ambassador_id=? LIMIT 1',[record.id]);
      if(history)throw fail(409,'This ambassador ID has reserved North profile history and cannot be reused');
    }
    await db.query(`INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)
      ON DUPLICATE KEY UPDATE record_json=VALUES(record_json),updated_at=CURRENT_TIMESTAMP`,['Ambassador',String(record.id),JSON.stringify(record)]);
    if(!eligibleAmbassador(record)){
      const [removed]=await db.query('DELETE FROM north_appsubmit_approvals WHERE ambassador_id=?',[record.id]);
      if(removed.affectedRows)await audit(db,req,'ambassador.appsubmit.pool_approval_revoked','Ambassador',record.id,{existing_profile_reserved:true});
    }else if(!eligibleAmbassador(old)&&['root_admin','super_admin'].includes(req.user?.role)){
      await approveAppSubmit(db,req,record);
      await allocateAppSubmit(db,req,record.id,program);
    }
    return record;
  });
}

export async function deleteAmbassadorWithAppSubmitApproval(id,req,expectedUpdatedDate){
  if(!['root_admin','super_admin','admin'].includes(req.user?.role)||req.merchantPreview||req.merchantContext||req.demoSession||parse(req.user?.profile).is_demo)throw fail(403,'Administrator permission outside merchant and demo sessions is required');
  return transaction(pool,async db=>{
    await lockAppSubmitProgram(db);
    const old=await get(db,'Ambassador',id,true);
    if(!old)throw fail(404,'Record not found');
    if(expectedUpdatedDate!==old.updated_date)throw fail(409,'Ambassador changed. Refresh before deleting');
    const [[history]]=await db.query('SELECT source_id FROM north_appsubmit_inventory WHERE ambassador_id=? LIMIT 1',[id]);
    if(history)throw fail(409,'This ambassador has reserved North profile history. Set the account inactive instead');
    await db.query('DELETE FROM north_appsubmit_approvals WHERE ambassador_id=?',[id]);
    await db.query("DELETE FROM entity_records WHERE entity_name='Ambassador' AND id=?",[id]);
    await audit(db,req,'delete','Ambassador',id,{north_pool_approval_revoked:true});
    return {success:true};
  });
}

export async function lockAppSubmitProgram(db){
  const [[program]]=await db.query('SELECT * FROM north_agent_program WHERE id=1 FOR UPDATE');
  if(!program)throw fail(409,'Configure the parent North agent first');
  if(program.parent_agent_id!==(configuredNorthMainAgentId()))throw fail(409,'Reconcile the North agent and AppSubmit account before assigning profiles');
  return program;
}

// Caller holds the program lock for the whole transaction. All pool/manual writes
// use that same lock, so simultaneous approvals cannot consume the same source.
export async function allocateAppSubmit(db,req,ambassadorId,program){
  const ambassador=await get(db,'Ambassador',ambassadorId,true);
  if(!eligibleAmbassador(ambassador))return {assignment_status:'not_eligible'};
  const [[old]]=await db.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=? FOR UPDATE',[ambassador.id]);
  if(old)return {assignment_status:'already_attached',profile:old};
  const [[approval]]=await db.query('SELECT ambassador_id FROM north_appsubmit_approvals WHERE ambassador_id=?',[ambassador.id]);
  if(!approval)return {assignment_status:'awaiting_approval'};
  const [[candidate]]=await db.query(`SELECT * FROM north_appsubmit_inventory
    WHERE parent_agent_id=? AND state='available' AND ambassador_id IS NULL
    ORDER BY created_at,source_id LIMIT 1 FOR UPDATE`,[program.parent_agent_id]);
  if(!candidate)return {assignment_status:'waiting_for_profile'};
  const parsed=parseAppSubmit(candidate.source_id,program.parent_agent_id);
  if(candidate.apply_url!==parsed.apply_url)throw fail(409,'The stored North source needs administrator reconciliation');
  await db.query(`INSERT INTO ambassador_appsubmit_profiles
    (ambassador_id,source_id,apply_url,parent_agent_id,campaign_name,verification_note,active,version,updated_by)
    VALUES (?,?,?,?,?,?,TRUE,1,?)`,[ambassador.id,parsed.source_id,parsed.apply_url,program.parent_agent_id,candidate.campaign_name,candidate.verification_note,req.user?.id||candidate.created_by]);
  const [claimed]=await db.query(`UPDATE north_appsubmit_inventory SET state='assigned',ambassador_id=?,assigned_by=?,assigned_at=CURRENT_TIMESTAMP,version=version+1
    WHERE source_id=? AND state='available' AND ambassador_id IS NULL`,[ambassador.id,req.user?.id||null,candidate.source_id]);
  if(claimed.affectedRows!==1)throw fail(409,'The North profile was assigned elsewhere. Refresh before retrying');
  await audit(db,req,'ambassador.appsubmit.auto_assigned','Ambassador',ambassador.id,{source_id:candidate.source_id,parent_agent_id:program.parent_agent_id,provider_verified:false,external_submission:false});
  return {assignment_status:'assigned',profile:{...candidate,ambassador_id:ambassador.id,active:true,version:1}};
}

export async function assignAvailableProfiles(db,request,program,limit=25){
    const [available]=await db.query("SELECT source_id FROM north_appsubmit_inventory WHERE parent_agent_id=? AND state='available' AND ambassador_id IS NULL LIMIT 1",[program.parent_agent_id]);
    if(!available.length)return {assigned:0};
    const [rows]=await db.query(`SELECT e.id FROM entity_records e
      JOIN north_appsubmit_approvals approval ON approval.ambassador_id=e.id
      LEFT JOIN ambassador_appsubmit_profiles p ON p.ambassador_id=e.id
      WHERE e.entity_name='Ambassador' AND p.ambassador_id IS NULL
      AND JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.status'))='active'
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.is_demo')),'false') NOT IN ('true','1')
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.is_deleted')),'false') NOT IN ('true','1')
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.demo_session_id')),'') IN ('','null')
      ORDER BY e.created_at,e.id LIMIT 500`);
    let assigned=0;
    for(const row of rows){
      const result=await allocateAppSubmit(db,request,row.id,program);
      if(result.assignment_status==='assigned')assigned++;
      if(result.assignment_status==='waiting_for_profile'||assigned>=Math.min(100,Math.max(1,limit)))break;
    }
    return {assigned};
}

export async function processAppSubmitQueue({dbPool=pool,request={user:null,ip:null},limit=25}={}){
  return transaction(dbPool,async db=>assignAvailableProfiles(db,request,await lockAppSubmitProgram(db),limit));
}

export function startAppSubmitAssignmentWorker(){
  let busy=false;
  const tick=async()=>{if(busy)return;busy=true;try{await processAppSubmitQueue();}catch{console.error('AppSubmit assignment is pending; existing attachments are unchanged.');}finally{busy=false;}};
  const timer=setInterval(tick,15000);timer.unref();void tick();return timer;
}
