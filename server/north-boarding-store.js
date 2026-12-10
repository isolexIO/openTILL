import {configuredNorthMainAgentId} from './north-agent-config.js';
import pool from './db.js';
import {audit,fail,get,put,transaction} from './workflow-store.js';
import {resolveReferral,assignedNorthAgent} from './merchant-referral.js';
import {appSubmitAssignment} from './appsubmit-policy.js';

const changes=new Set(['state','application_status','underwriting_status','enrollment_url','provider_mid','local_mid_linked','last_checked_at','last_error_code','sent_attempted','validation_attempted','submit_attempted']);
export const defaultBoardingSettings=()=>({id:1,enabled:false,environment:'sandbox',plan_id:'',approval_reference:'',version:0});
export async function initializeNorthBoarding(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS north_boarding_settings (
    id TINYINT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT FALSE,environment VARCHAR(16) NOT NULL DEFAULT 'sandbox',
    plan_id VARCHAR(150) NULL,approval_reference VARCHAR(250) NULL,version INT NOT NULL DEFAULT 0,
    updated_by CHAR(36) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query('INSERT IGNORE INTO north_boarding_settings (id) VALUES (1)');
  await db.query(`CREATE TABLE IF NOT EXISTS north_boarding_applications (
    id CHAR(36) PRIMARY KEY,merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    environment VARCHAR(16) NOT NULL,external_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    agent_id VARCHAR(100) NOT NULL,plan_id VARCHAR(150) NOT NULL,snapshot_json JSON NOT NULL,
    consent_by CHAR(36) NOT NULL,consent_at DATETIME(3) NOT NULL,auto_submit_authorized BOOLEAN NOT NULL DEFAULT FALSE,
    state VARCHAR(40) NOT NULL,application_status VARCHAR(100) NULL,underwriting_status VARCHAR(100) NULL,
    enrollment_url VARCHAR(2000) NULL,provider_mid VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
    local_mid_linked BOOLEAN NOT NULL DEFAULT FALSE,sent_attempted BOOLEAN NOT NULL DEFAULT FALSE,
    validation_attempted BOOLEAN NOT NULL DEFAULT FALSE,submit_attempted BOOLEAN NOT NULL DEFAULT FALSE,
    last_checked_at DATETIME(3) NULL,last_error_code VARCHAR(80) NULL,
    created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE KEY north_boarding_merchant_environment (merchant_id,environment),
    UNIQUE KEY north_boarding_mid_environment (environment,provider_mid),INDEX north_boarding_poll (state,last_checked_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
const nullable=value=>value==null||value===''?null:String(value);
export const boardingSnapshotKeys=['merchant_id','merchant_ambassador_id','merchant_dealer_id','ambassador_id','parent_agent_id','north_agent_id','appsubmit_source'];
export function sameBoardingSnapshot(a,b){return boardingSnapshotKeys.every(k=>nullable(a?.[k])===nullable(b?.[k]));}
export function createNorthBoardingStore(db=pool,{transactional=false}={}){
  return {
    transact:work=>transactional?work(createNorthBoardingStore(db,{transactional:true})):transaction(db,c=>work(createNorthBoardingStore(c,{transactional:true}))),
    async settings(lock=false){const [[r]]=await db.query('SELECT * FROM north_boarding_settings WHERE id=1'+(lock?' FOR UPDATE':''));return r||defaultBoardingSettings();},
    async saveSettings(value,actor){await db.query('UPDATE north_boarding_settings SET enabled=?,environment=?,plan_id=?,approval_reference=?,version=version+1,updated_by=? WHERE id=1',[value.enabled,value.environment,value.plan_id||null,value.approval_reference||null,actor]);},
    async user(id,lock=false){const [[user]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return user||null;},
    merchant:(id,lock=false)=>get(db,'Merchant',id,lock),
    async assertNoExistingNorthAccount(merchantId){
      const [[config]]=await db.query('SELECT * FROM north_merchant_configs WHERE scope_key=?'+(transactional?' FOR UPDATE':''),[merchantId]);
      const [[attempt]]=await db.query('SELECT id FROM north_payment_attempts WHERE config_scope=? LIMIT 1',[merchantId]);
      if(config?.merchant_mid||config?.enabled||config?.onboarding_status==='approved'||attempt)throw fail(409,'This merchant already has a North account or payment history. Reconcile the existing account instead of creating another application');
    },
    async snapshot(merchant,{persist=false}={}){
      const ambassador=await resolveReferral(db,{dealer_id:merchant.ambassador_id||merchant.dealer_id,referral_code:merchant.ambassador_id&&merchant.dealer_id?merchant.dealer_id:null});
      if(ambassador&&(ambassador.status!=='active'||ambassador.is_demo||ambassador.is_deleted))throw fail(409,'An active approved ambassador is required for automated boarding');
      const [[program]]=await db.query('SELECT * FROM north_agent_program WHERE id=1'+(transactional?' FOR UPDATE':''));
      if(!program?.parent_agent_id||String(program.parent_agent_id)!==(configuredNorthMainAgentId()))throw fail(409,'Confirm the North parent agent before automated boarding');
      let profile=null,account=null;
      if(ambassador){
        const [[p]]=await db.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=?'+(transactional?' FOR UPDATE':''),[ambassador.id]);profile=p;
        const [[a]]=await db.query('SELECT * FROM north_subagent_accounts WHERE ambassador_id=?'+(transactional?' FOR UPDATE':''),[ambassador.id]);account=a;
      }
      const assignment=profile?appSubmitAssignment(ambassador,program,profile):assignedNorthAgent(merchant,ambassador,program,account);
      const old=merchant.north_referral_assignment;
      if(old&&['ambassador_id','parent_agent_id','north_agent_id','appsubmit_source'].some(k=>nullable(old[k])!==nullable(assignment[k])))throw fail(409,'North referral assignment changed; reconcile it before boarding');
      if(persist&&!old)await put(db,'Merchant',{...merchant,north_referral_assignment:{...assignment,recorded_at:new Date().toISOString()}},true);
      return {merchant_id:merchant.id,merchant_ambassador_id:nullable(merchant.ambassador_id),merchant_dealer_id:nullable(merchant.dealer_id),...assignment};
    },
    async application(merchantId,environment,lock=false){const [[r]]=await db.query('SELECT * FROM north_boarding_applications WHERE merchant_id=? AND environment=?'+(lock?' FOR UPDATE':''),[merchantId,environment]);return r||null;},
    async applicationById(id,lock=false){const [[r]]=await db.query('SELECT * FROM north_boarding_applications WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return r||null;},
    async applications({poll=false}={}){const [rows]=await db.query('SELECT * FROM north_boarding_applications'+(poll?" WHERE state NOT IN ('creating','sending','validating','submitting','mid_linked','blocked') AND (last_checked_at IS NULL OR last_checked_at<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 5 MINUTE)) ORDER BY COALESCE(last_checked_at,created_at) LIMIT 20":' ORDER BY created_at DESC LIMIT 500'));return rows;},
    async insert(row){await db.query(`INSERT INTO north_boarding_applications
      (id,merchant_id,environment,external_key,agent_id,plan_id,snapshot_json,consent_by,consent_at,auto_submit_authorized,state)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,[row.id,row.merchant_id,row.environment,row.external_key,row.agent_id,row.plan_id,JSON.stringify(row.snapshot_json),row.consent_by,row.consent_at,row.auto_submit_authorized,row.state]);},
    async patch(id,values){const keys=Object.keys(values);if(!keys.length)return;if(keys.some(k=>!changes.has(k)))throw Error('Invalid boarding update');await db.query('UPDATE north_boarding_applications SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?',[...keys.map(k=>values[k]),id]);},
    async bindMid(row,mid){
      const [[used]]=await db.query('SELECT merchant_id FROM north_boarding_applications WHERE environment=? AND provider_mid=? AND id<>? LIMIT 1 FOR UPDATE',[row.environment,mid,row.id]);
      if(used)throw fail(409,'North MID is already attached to another application');
      if(row.environment==='production'){
        const [[existing]]=await db.query('SELECT * FROM north_merchant_configs WHERE scope_key=? FOR UPDATE',[row.merchant_id]);
        const [[other]]=await db.query('SELECT scope_key FROM north_merchant_configs WHERE merchant_mid=? AND scope_key<>? LIMIT 1 FOR UPDATE',[mid,row.merchant_id]);
        if(other)throw fail(409,'North MID is already assigned to another merchant');
        if(existing?.merchant_mid&&existing.merchant_mid!==mid)throw fail(409,'Existing North MID must be reconciled before replacement');
        if(existing&&existing.environment!=='production')throw fail(409,'Existing North environment must be reconciled before MID linking');
        if(!existing?.merchant_mid){
          const [[attempt]]=await db.query('SELECT id FROM north_payment_attempts WHERE config_scope=? LIMIT 1',[row.merchant_id]);
          if(attempt||existing?.enabled)throw fail(409,'Existing payments must be reconciled before MID linking');
          if(existing)await db.query('UPDATE north_merchant_configs SET merchant_mid=?,onboarding_status=?,version=version+1 WHERE scope_key=?',[mid,'approved',row.merchant_id]);
          else await db.query("INSERT INTO north_merchant_configs (scope_key,merchant_mid,environment,currency,enabled,certified,onboarding_status) VALUES (?,?,'production','USD',FALSE,FALSE,'approved')",[row.merchant_id,mid]);
        }
      }
      await this.patch(row.id,{provider_mid:mid,local_mid_linked:true,state:'mid_linked',last_error_code:null});
    },
    audit:(req,action,id,details)=>audit(db,req,action,'NorthBoardingApplication',id,details)
  };
}
