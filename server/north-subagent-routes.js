import {configuredNorthMainAgentId} from './north-agent-config.js';
import {initializeNorthCompensation,createNorthCompensationRouter} from './north-compensation.js';
import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,get,list,parse,route,scope,text,throttle,transaction} from './workflow-store.js';
import {safeOnboardingUrl} from './north-config.js';

const rootRoles=new Set(['root_admin','super_admin']);
export const subagentStates=new Set(['requested','awaiting_north','enrollment_ready','north_review','approved','suspended','rejected']);
const agentNumber=value=>{const n=text(value,100);if(!/^\d{1,12}$/.test(n))throw fail(400,'Enter the North-issued agent number');return n;};
function noPreview(req,res,next){if(req.merchantPreview||req.merchantContext||req.demoSession)return res.status(403).json({error:'Exit merchant or demo sessions before managing North sub-agents'});next();}
function rootOnly(req,res,next){if(!rootRoles.has(req.user?.role))return res.status(403).json({error:'Super Admin permission required'});next();}
export async function initializeNorthSubagents(){
 await initializeNorthCompensation();
 await pool.query(`CREATE TABLE IF NOT EXISTS north_agent_program (
  id TINYINT PRIMARY KEY,parent_agent_id VARCHAR(100) NOT NULL,enrollment_url VARCHAR(2000) NULL,
  version INT NOT NULL DEFAULT 1,updated_by CHAR(36) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 // No repository-owned agency is seeded. Operator configuration is explicit.
 const mainAgent=configuredNorthMainAgentId();
 if(mainAgent)await pool.query('INSERT IGNORE INTO north_agent_program (id,parent_agent_id) VALUES (1,?)',[mainAgent]);
 await pool.query(`CREATE TABLE IF NOT EXISTS north_subagent_accounts (
  ambassador_id CHAR(36) PRIMARY KEY,parent_agent_id VARCHAR(100) NOT NULL,
  north_agent_id VARCHAR(100) NULL UNIQUE,state VARCHAR(30) NOT NULL DEFAULT 'requested',
  enrollment_url VARCHAR(2000) NULL,agreement_reference VARCHAR(250) NULL,
  approval_reference VARCHAR(250) NULL,residual_reference VARCHAR(250) NULL,
  direct_residuals_confirmed BOOLEAN NOT NULL DEFAULT FALSE,next_step VARCHAR(1000) NULL,
  requested_by CHAR(36) NULL,requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  approved_at TIMESTAMP NULL,updated_by CHAR(36) NULL,version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 const [modelColumns]=await pool.query("SHOW COLUMNS FROM north_subagent_accounts LIKE 'payout_model'");
 if(!modelColumns.length)await pool.query("ALTER TABLE north_subagent_accounts ADD COLUMN payout_model VARCHAR(30) NOT NULL DEFAULT 'north_direct', ADD COLUMN agency_residuals_confirmed BOOLEAN NOT NULL DEFAULT FALSE");

}
async function program(db=pool,lock=false){const [[p]]=await db.query('SELECT * FROM north_agent_program WHERE id=1'+(lock?' FOR UPDATE':''));if(!p||!configuredNorthMainAgentId()||p.parent_agent_id!==configuredNorthMainAgentId())throw fail(503,'Configure and reconcile the North main agent program first');return p;}
async function ambassador(req,db=pool){
 const profile=parse(req.user.profile),own=req.user.dealer_id||profile.dealer_id||profile.ambassador_id;
 const requested=text(req.body?.ambassador_id||req.body?.dealer_id,100),isRoot=rootRoles.has(req.user.role);
 if(!isRoot)scope(req,'dealer',own);
 const id=isRoot?requested:own;
 const a=(await list(db,'Ambassador')).find(a=>a.id===id||a.legacy_dealer_id===id);
 if(!a)throw fail(404,'Ambassador profile not found');
 if(!isRoot&&requested&&requested!==a.id&&requested!==a.legacy_dealer_id)throw fail(403,'Access only your own North sub-agent profile');
 if(a.is_demo||a.demo_session_id||a.is_deleted||['inactive','disabled','suspended','deleted','archived'].includes(String(a.status||'').toLowerCase()))throw fail(403,'An active non-demo ambassador profile is required');
 return a;
}
const payoutProvider=model=>model==='agency_usdc'?'usdc':model==='north_direct'?'north':null;
export function publicAccount(row,p){
 if(!row)return {state:'not_requested',parent_agent_id:p.parent_agent_id,payout_provider:'usdc',payout_model:'agency_usdc',identity_provider:'stripe',arrangement_needs_reconfirmation:false,agency_residuals_confirmed:false,api_verified:false};
 return {ambassador_id:row.ambassador_id,parent_agent_id:row.parent_agent_id,north_agent_id:row.north_agent_id||null,state:row.state,
  enrollment_url:['enrollment_ready','north_review','approved'].includes(row.state)?row.enrollment_url||p.enrollment_url:null,
  agreement_reference:row.agreement_reference||null,approval_reference:row.approval_reference||null,residual_reference:row.residual_reference||null,
  direct_residuals_confirmed:!!row.direct_residuals_confirmed,next_step:row.next_step||'',requested_at:row.requested_at,approved_at:row.approved_at,
  version:row.version,payout_model:row.payout_model||'north_direct',agency_residuals_confirmed:!!row.agency_residuals_confirmed,payout_provider:payoutProvider(row.payout_model||'north_direct'),identity_provider:'stripe',arrangement_needs_reconfirmation:row.payout_model==='agency_stripe',verification_source:row.approval_reference?'administrator_recorded_north_confirmation':null,api_verified:false};
}
export function validateSubagentReview(body,old,p){
 const state=text(body.state,30);if(!subagentStates.has(state))throw fail(400,'Choose a valid North onboarding status');
 const id=body.north_agent_id?agentNumber(body.north_agent_id):null;
 if(id===p.parent_agent_id)throw fail(400,'Use the sub-agent number, not the parent agent number');
 if(old.approved_at&&id!==old.north_agent_id)throw fail(409,'Reconcile the existing North assignment before changing an approved sub-agent number');
 const agreement=text(body.agreement_reference,250),approval=text(body.approval_reference,250),residual=text(body.residual_reference,250);
 const url=safeOnboardingUrl(text(body.enrollment_url,2000));
 if(state==='enrollment_ready'&&!url&&!p.enrollment_url)throw fail(400,'Assign the official North-hosted enrollment link first');
 const model=body.payout_model||old.payout_model||'agency_usdc';
 // Retain old records for reconciliation; never create or reapprove Stripe payouts.
 if(!['north_direct','agency_usdc'].includes(model)&&!(model==='agency_stripe'&&old.payout_model==='agency_stripe'&&state!=='approved'))throw fail(400,'Select USDC agency payouts or an existing North direct arrangement; legacy Stripe arrangements require reconciliation');
 const previousModel=old.payout_model||'north_direct';
 const payoutChanged=!!(old.payout_model||old.approved_at||old.direct_residuals_confirmed||old.agency_residuals_confirmed)&&model!==previousModel;
 const needsReconciliation=payoutChanged&&(old.approved_at||old.direct_residuals_confirmed||old.agency_residuals_confirmed||previousModel==='agency_stripe');
 const reconciliation=text(body.payout_change_reference,500);
 if(needsReconciliation&&(body.acknowledge_payout_change!==true||!reconciliation))throw fail(409,'Confirm reconciliation of the prior payout arrangement and record its reference before changing payment routing');
 if(state==='approved'&&(!id||!agreement||!approval||!residual||(model==='agency_usdc'?body.agency_residuals_confirmed!==true:body.direct_residuals_confirmed!==true)))throw fail(400,'Record North-issued sub-agent ID, signed agreement, approval and the selected residual arrangement confirmation references');
 return {model,agency:model==='agency_stripe'?!!old.agency_residuals_confirmed:model==='agency_usdc'&&body.agency_residuals_confirmed===true,state,id,agreement,approval,residual,url,direct:model==='north_direct'&&body.direct_residuals_confirmed===true,next:text(body.next_step,1000),previousModel,payoutChanged,reconciliation:needsReconciliation?reconciliation:null};
}
const router=Router();
router.use(createNorthCompensationRouter({ambassador,noPreview,rootOnly}));
router.use('/api/functions/getNorthSubagentStatus',requireAuth,noPreview);
router.post('/api/functions/getNorthSubagentStatus',route(async req=>{const a=await ambassador(req),p=await program();const [[r]]=await pool.query('SELECT * FROM north_subagent_accounts WHERE ambassador_id=?',[a.id]);return {success:true,account:publicAccount(r,p)};}));
router.post('/api/functions/requestNorthSubagentOnboarding',requireAuth,noPreview,throttle(5),route(req=>transaction(pool,async db=>{
 if(!rootRoles.has(req.user.role)&&!['ambassador','dealer_admin'].includes(req.user.role))throw fail(403,'Ambassador account owner permission required');
 if(req.body?.acknowledge_agency_payouts!==true||req.body?.acknowledge_usdc_payouts!==true)throw fail(400,'Acknowledge North approval, USDC agency payouts and Stripe identity-only verification requirements');
 const p=await program(db,true),a=await ambassador(req,db);
 await db.query('INSERT IGNORE INTO north_subagent_accounts (ambassador_id,parent_agent_id,requested_by,payout_model) VALUES (?,?,?,?)',[a.id,p.parent_agent_id,req.user.id,'agency_usdc']);
 await audit(db,req,'north.subagent.onboarding.requested','Ambassador',a.id,{parent_agent_id:p.parent_agent_id,payout_provider:'usdc',identity_provider:'stripe',external_submission:false});
 return {success:true,message:'Internal onboarding request recorded. No North account or residual entitlement has been created.'};
})));
router.post('/api/functions/getNorthAgentProgram',requireAuth,noPreview,rootOnly,route(async()=>{
 const p=await program(),[accounts]=await pool.query('SELECT * FROM north_subagent_accounts ORDER BY requested_at DESC LIMIT 2000');
 const ambassadors=await list(pool,'Ambassador');
 return {success:true,program:{parent_agent_id:p.parent_agent_id,enrollment_url:p.enrollment_url||'',version:p.version,payout_provider:'usdc',identity_provider:'stripe',api_connected:false,api_status:'Production API credentials and provider verification required'},accounts:accounts.map(r=>({...publicAccount(r,p),name:ambassadors.find(a=>a.id===r.ambassador_id)?.business_name||ambassadors.find(a=>a.id===r.ambassador_id)?.name||r.ambassador_id}))};
}));
router.post('/api/functions/saveNorthAgentProgram',requireAuth,noPreview,rootOnly,route(req=>transaction(pool,async db=>{
 const p=await program(db,true);if(Number(req.body.version)!==Number(p.version))throw fail(409,'Agent program changed. Reload before saving');
 const id=agentNumber(req.body.parent_agent_id),url=safeOnboardingUrl(text(req.body.enrollment_url,2000));
 if(id!==p.parent_agent_id){
  const [[a]]=await db.query('SELECT ambassador_id FROM north_subagent_accounts LIMIT 1');
  const [[inventory]]=await db.query('SELECT source_id FROM north_appsubmit_inventory LIMIT 1');
  const [[profile]]=await db.query('SELECT source_id FROM ambassador_appsubmit_profiles LIMIT 1');
  const [[approval]]=await db.query('SELECT ambassador_id FROM north_appsubmit_approvals LIMIT 1');
  if(a||inventory||profile||approval)throw fail(409,'Existing sub-agent and AppSubmit assignments, inventory and approvals must be reconciled before changing the parent agent');
 }
 await db.query('UPDATE north_agent_program SET parent_agent_id=?,enrollment_url=?,version=version+1,updated_by=? WHERE id=1',[id,url,req.user.id]);
 await audit(db,req,'north.agent_program.updated','NorthAgentProgram','1',{parent_agent_id:id,has_enrollment_link:!!url,payout_provider:'usdc',identity_provider:'stripe'});return {success:true};
})));
router.post('/api/functions/reviewNorthSubagent',requireAuth,noPreview,rootOnly,route(req=>transaction(pool,async db=>{
 const p=await program(db,true),id=text(req.body.ambassador_id,100),[[old]]=await db.query('SELECT * FROM north_subagent_accounts WHERE ambassador_id=? FOR UPDATE',[id]);
 if(!old)throw fail(404,'Sub-agent onboarding request not found');
 if(old.parent_agent_id!==p.parent_agent_id)throw fail(409,'North parent assignment requires reconciliation');
 if(Number(req.body.version)!==Number(old.version))throw fail(409,'Sub-agent status changed. Reload before saving');
 const c=validateSubagentReview(req.body,old,p);
 if(c.state==='approved'){const a=await get(db,'Ambassador',id);if(!a||a.is_demo||a.is_deleted||['inactive','disabled','suspended','deleted','archived'].includes(String(a.status||'').toLowerCase()))throw fail(403,'Approve only an active non-demo ambassador');}
 try{await db.query(`UPDATE north_subagent_accounts SET north_agent_id=?,state=?,enrollment_url=?,agreement_reference=?,approval_reference=?,residual_reference=?,direct_residuals_confirmed=?,next_step=?,approved_at=IF(?='approved',COALESCE(approved_at,CURRENT_TIMESTAMP),approved_at),version=version+1,updated_by=? WHERE ambassador_id=?`,[c.id,c.state,c.url,c.agreement||null,c.approval||null,c.residual||null,c.direct,c.next,c.state,req.user.id,id]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This North sub-agent number is already assigned to another ambassador');throw e;}
 await db.query('UPDATE north_subagent_accounts SET payout_model=?,agency_residuals_confirmed=? WHERE ambassador_id=?',[c.model,c.agency,id]);
 await audit(db,req,'north.subagent.reviewed','Ambassador',id,{previous_state:old.state,state:c.state,previous_payout_model:c.previousModel,payout_model:c.model,payout_provider:payoutProvider(c.model),identity_provider:'stripe',payout_changed:c.payoutChanged,payout_change_reference:c.reconciliation,approval_recorded:!!c.approval,api_verified:false});return {success:true};
})));
export default router;

