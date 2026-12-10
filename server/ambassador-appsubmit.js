import {configuredNorthMainAgentId} from './north-agent-config.js';
import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,get,list,parse,route,scope,transaction} from './workflow-store.js';
import {parseAppSubmit} from './appsubmit-policy.js';
import {initializeAppSubmitPool,eligibleAmbassador,approveAppSubmit,lockAppSubmitProgram,allocateAppSubmit,assignAvailableProfiles} from './appsubmit-pool.js';
const router=Router(),roots=new Set(['root_admin','super_admin']);
const account=()=>configuredNorthMainAgentId();
export async function initializeAppSubmit(){await pool.query(`CREATE TABLE IF NOT EXISTS ambassador_appsubmit_profiles (
 ambassador_id CHAR(36) PRIMARY KEY,source_id VARCHAR(100) UNIQUE NOT NULL,apply_url VARCHAR(500) NOT NULL,parent_agent_id VARCHAR(100) NOT NULL,
 campaign_name VARCHAR(160) NOT NULL,verification_note VARCHAR(1000) NOT NULL,active BOOLEAN NOT NULL DEFAULT TRUE,
 version INT NOT NULL DEFAULT 1,updated_by CHAR(36) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 const [cols]=await pool.query("SHOW COLUMNS FROM ambassador_usd_payouts LIKE 'appsubmit_source'");if(!cols.length)await pool.query('ALTER TABLE ambassador_usd_payouts ADD COLUMN appsubmit_source VARCHAR(100) NULL');
 await initializeAppSubmitPool();
}
function guard(req,res,next){if(req.merchantPreview||req.merchantContext||req.demoSession||parse(req.user?.profile).is_demo)return res.status(403).json({error:'Exit demo and merchant sessions before managing AppSubmit profiles'});next();}
function root(req){if(!roots.has(req.user?.role))throw fail(403,'Super Admin permission required');}
const active=a=>a&&!a.is_demo&&!a.demo_session_id&&!a.is_deleted&&!['inactive','suspended','disabled','deleted','archived'].includes(a.status);
const view=p=>p?{ambassador_id:p.ambassador_id,source_id:p.source_id,apply_url:p.apply_url,parent_agent_id:p.parent_agent_id,campaign_name:p.campaign_name,active:!!p.active,version:Number(p.version),verification_source:'administrator_attached',provider_verified:false}:null;
router.use('/api/ambassador-appsubmit',requireAuth,guard);
router.post('/api/ambassador-appsubmit/status',route(async req=>{
 const p=parse(req.user.profile),own=p.ambassador_id||p.dealer_id;
 if(!roots.has(req.user.role))scope(req,'dealer',own);
 const requested=req.body?.ambassador_id||own,a=(await list(pool,'Ambassador')).find(a=>a.id===requested||a.legacy_dealer_id===requested);
 if(!active(a)||(!roots.has(req.user.role)&&a.id!==own&&a.legacy_dealer_id!==own))throw fail(403,'Ambassador account permission required');
 const [[profile]]=await pool.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=?',[a.id]);
 const [[approval]]=await pool.query('SELECT ambassador_id FROM north_appsubmit_approvals WHERE ambassador_id=?',[a.id]);
 return {success:true,profile:view(profile),account_id:account(),north_profile_approved:!!approval,assignment_status:profile?'already_attached':eligibleAmbassador(a)&&approval?'waiting_for_profile':'awaiting_approval'};
}));
router.post('/api/ambassador-appsubmit/admin',route(async req=>{
 root(req);
 const ambassadors=(await list(pool,'Ambassador')).filter(active),[profiles]=await pool.query('SELECT * FROM ambassador_appsubmit_profiles');
 const [inventory]=await pool.query('SELECT source_id,apply_url,parent_agent_id,campaign_name,state,ambassador_id,version FROM north_appsubmit_inventory ORDER BY created_at DESC,source_id LIMIT 1000');
 const [approvals]=await pool.query('SELECT ambassador_id FROM north_appsubmit_approvals');
 const approved=new Set(approvals.map(a=>a.ambassador_id));
 const [[totals]]=await pool.query("SELECT COUNT(*) AS total,SUM(state='available' AND ambassador_id IS NULL) AS available_count,SUM(state='assigned') AS assigned_count,SUM(state='paused') AS paused_count FROM north_appsubmit_inventory WHERE parent_agent_id=?",[account()]);
 return {success:true,account_id:account(),inventory,pool_settings:{auto_assign:true,available_count:Number(totals.available_count||0),assigned_count:Number(totals.assigned_count||0),paused_count:Number(totals.paused_count||0),total_count:Number(totals.total),waiting_count:ambassadors.filter(a=>eligibleAmbassador(a)&&approved.has(a.id)&&!profiles.some(p=>p.ambassador_id===a.id)).length},ambassadors:ambassadors.map(a=>({id:a.id,name:a.business_name||a.name||a.id,status:a.status,north_profile_approved:approved.has(a.id),profile:view(profiles.find(p=>p.ambassador_id===a.id))}))};
}));
function poolInput(body){
 let parsed;try{parsed=parseAppSubmit(body.source,account());}catch(e){throw fail(400,e.message);}
 const name=typeof body.campaign_name==='string'?body.campaign_name.trim():'',note=typeof body.verification_note==='string'?body.verification_note.trim():'';
 if(!name||name.length>160||!note||note.length>1000)throw fail(400,'Enter the North campaign name and a verification note without private credentials');
 return {...parsed,name,note};
}
router.post('/api/ambassador-appsubmit/pool-add',route(req=>transaction(pool,async db=>{
 root(req);
 if(req.body.confirmed_created_in_north!==true)throw fail(400,'Confirm this unused campaign profile was created in North under your main agent');
 const program=await lockAppSubmitProgram(db),c=poolInput(req.body);
 const [[attached]]=await db.query('SELECT ambassador_id FROM ambassador_appsubmit_profiles WHERE source_id=?',[c.source_id]);
 if(attached)throw fail(409,'This North profile is already attached to an ambassador');
 try{await db.query(`INSERT INTO north_appsubmit_inventory (source_id,apply_url,parent_agent_id,campaign_name,verification_note,created_by) VALUES (?,?,?,?,?,?)`,[c.source_id,c.apply_url,program.parent_agent_id,c.name,c.note,req.user.id]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This North source is already reserved or in the pool');throw e;}
 await audit(db,req,'north.appsubmit.pool_added','NorthAppSubmit',c.source_id,{parent_agent_id:program.parent_agent_id,administrator_confirmed:true,provider_verified:false});
 const result=await assignAvailableProfiles(db,req,program);
 return {success:true,...result,external_submission:false};
})));
router.post('/api/ambassador-appsubmit/pool-state',route(req=>transaction(pool,async db=>{
 root(req);const program=await lockAppSubmitProgram(db);
 if(!['available','paused'].includes(req.body.state))throw fail(400,'Choose available or paused');
 const [[item]]=await db.query('SELECT * FROM north_appsubmit_inventory WHERE source_id=? FOR UPDATE',[String(req.body.source_id||'')]);
 if(!item||item.parent_agent_id!==program.parent_agent_id)throw fail(404,'North profile not found under this agency');
 if(item.ambassador_id||item.state==='assigned')throw fail(409,'Assigned North sources remain reserved to their original ambassador');
 if(Number(req.body.version)!==Number(item.version))throw fail(409,'Pool entry changed. Refresh before saving');
 await db.query('UPDATE north_appsubmit_inventory SET state=?,version=version+1 WHERE source_id=?',[req.body.state,item.source_id]);
 await audit(db,req,'north.appsubmit.pool_state','NorthAppSubmit',item.source_id,{previous_state:item.state,state:req.body.state});
 const result=req.body.state==='available'?await assignAvailableProfiles(db,req,program):{assigned:0};
 return {success:true,...result};
})));
router.post('/api/ambassador-appsubmit/assign',route(req=>transaction(pool,async db=>{
 root(req);const program=await lockAppSubmitProgram(db);
 await approveAppSubmit(db,req,await get(db,'Ambassador',req.body.ambassador_id,true));
 const result=await allocateAppSubmit(db,req,req.body.ambassador_id,program);
 if(result.assignment_status==='not_eligible')throw fail(409,'Approve an active non-demo ambassador before assigning a North profile');
 return {success:true,assignment_status:result.assignment_status,profile:view(result.profile)};
})));
router.post('/api/ambassador-appsubmit/save',route(req=>transaction(pool,async db=>{
 root(req);const program=await lockAppSubmitProgram(db);
 const a=await get(db,'Ambassador',req.body?.ambassador_id,true);if(!eligibleAmbassador(a))throw fail(403,'Choose an approved active ambassador');
 let parsed;try{parsed=parseAppSubmit(req.body.source,account());}catch(e){throw fail(400,e.message);}
 const name=String(req.body.campaign_name||'').trim(),note=String(req.body.verification_note||'').trim();if(!name||name.length>160||note.length<1||note.length>1000||typeof req.body.active!=='boolean')throw fail(400,'Enter the campaign name, a verification note, and active status');
 const [[old]]=await db.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=? FOR UPDATE',[a.id]);if(Number(req.body.version)!==Number(old?.version||0))throw fail(409,'Profile changed. Refresh before saving');
 if(old&&(old.source_id!==parsed.source_id||old.parent_agent_id!==program.parent_agent_id)){
  const [[bound]]=await db.query("SELECT id FROM entity_records WHERE entity_name='Merchant' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.north_referral_assignment.ambassador_id'))=? LIMIT 1",[a.id]);
  const [[paid]]=await db.query('SELECT id FROM ambassador_usd_payouts WHERE ambassador_id=? AND appsubmit_source IS NOT NULL LIMIT 1',[a.id]);if(bound||paid)throw fail(409,'This profile has attributed merchants or earnings. Reconcile its history before replacing it');
 }
 const [[reserved]]=await db.query('SELECT * FROM north_appsubmit_inventory WHERE source_id=? FOR UPDATE',[parsed.source_id]);
 if(reserved&&(reserved.parent_agent_id!==program.parent_agent_id||(reserved.ambassador_id&&reserved.ambassador_id!==a.id)))throw fail(409,'This North source is reserved to another ambassador or agency');
 if(reserved?.state==='paused')throw fail(409,'Unpause this pool entry before attaching it');
 try{if(old)await db.query('UPDATE ambassador_appsubmit_profiles SET source_id=?,apply_url=?,parent_agent_id=?,campaign_name=?,verification_note=?,active=?,version=version+1,updated_by=? WHERE ambassador_id=?',[parsed.source_id,parsed.apply_url,program.parent_agent_id,name,note,req.body.active,req.user.id,a.id]);else await db.query(`INSERT INTO ambassador_appsubmit_profiles (ambassador_id,source_id,apply_url,parent_agent_id,campaign_name,verification_note,active,version,updated_by) VALUES (?,?,?,?,?,?,?,?,?) `,[a.id,parsed.source_id,parsed.apply_url,program.parent_agent_id,name,note,req.body.active,Number(old?.version||0)+1,req.user.id]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'That AppSubmit profile is already attached to another ambassador');throw e;}
 if(reserved)await db.query("UPDATE north_appsubmit_inventory SET state='assigned',ambassador_id=?,assigned_by=?,assigned_at=COALESCE(assigned_at,CURRENT_TIMESTAMP),version=version+1 WHERE source_id=?",[a.id,req.user.id,parsed.source_id]);
 else await db.query(`INSERT INTO north_appsubmit_inventory (source_id,apply_url,parent_agent_id,campaign_name,verification_note,state,ambassador_id,created_by,assigned_by,assigned_at) VALUES (?,?,?,?,?,'assigned',?,?,?,CURRENT_TIMESTAMP)`,[parsed.source_id,parsed.apply_url,program.parent_agent_id,name,note,a.id,req.user.id,req.user.id]);
 await audit(db,req,'ambassador.appsubmit.attached','Ambassador',a.id,{source_id:parsed.source_id,parent_agent_id:program.parent_agent_id,campaign_name:name,note,active:req.body.active,provider_verified:false});return {success:true};
})));
export default router;

