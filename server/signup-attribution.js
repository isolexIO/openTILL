import {put} from './workflow-store.js';
import {resolveReferral} from './merchant-referral.js';
import pool from './db.js';
const problem=(message,status=409,code)=>Object.assign(new Error(message),{status,...(code?{code}:{})});
const parse=value=>typeof value==='string'?JSON.parse(value):(value||{});
const truth=value=>value===true||value===1;
export function referralInputs(data={}){
 const result={};
 for(const key of ['dealer_id','referral_code']){
  const value=data[key];
  if(value==null||value==='')continue;
  if(typeof value!=='string'||value.trim().length>100||/[\x00-\x1f\x7f]/.test(value))throw problem('Invalid referral',400);
  const clean=value.trim();
  if(clean&&!/^(undefined|null|nan|\[object object\])$/i.test(clean))result[key]=clean;
 }
 return result;
}
export function activeRecruiter(record){
 return Boolean(record&&['active','approved'].includes(String(record.status||'').toLowerCase())&&!record.is_demo&&!record.demo_session_id&&!record.is_deleted);
}
export function publicNetworkTerms(row){
 return {allow_sub_ambassadors:truth(row?.allow_sub_ambassadors),enabled:truth(row?.enabled),
  commission_bps:Number(row?.commission_bps||0),signup_bonus_cents:String(row?.signup_bonus_cents||'0'),
  autopay_enabled:truth(row?.autopay_enabled),version:Number(row?.version||0),
  agreement_reference:row?.agreement_reference||'',effective_at:row?.effective_at||null};
}
export async function recruitmentPermission(db,ambassador){
 const [[row]]=await db.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=?',[ambassador.id]);
 const terms=publicNetworkTerms(row);
 return {can_recruit_sub_ambassadors:activeRecruiter(ambassador)&&terms.allow_sub_ambassadors,network_terms:terms};
}
export async function initializeReferralAttribution(){
 await pool.query(`CREATE TABLE IF NOT EXISTS signup_referrals (
 user_id CHAR(36) PRIMARY KEY, account_type VARCHAR(32) NOT NULL, account_id VARCHAR(100) NOT NULL,
 referrer_type VARCHAR(16) NOT NULL, referrer_id VARCHAR(100) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 INDEX referrer_accounts(referrer_type,referrer_id,account_type)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export async function signupReferrer(db,data){
 const {dealer_id,referral_code}=referralInputs(data);
 if(!dealer_id && !referral_code)return null;
 if(!referral_code){const ambassador=await resolveReferral(db,{dealer_id});return {type:'Ambassador',id:ambassador.id};}
 const [rows]=await db.query("SELECT entity_name,id,record_json FROM entity_records WHERE entity_name IN ('Merchant','Customer','Ambassador') AND LOWER(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.referral_code')))=LOWER(?)",[referral_code]);
 const matches=rows.filter(row=>{
   const record=typeof row.record_json==='string'?JSON.parse(row.record_json):row.record_json;
   return !record.is_demo&&!record.demo_session_id&&!record.is_deleted&&!['inactive','disabled','archived','suspended','deleted'].includes(String(record.status||'').toLowerCase());
 });
 if(matches.length===0){const a=await resolveReferral(db,{dealer_id,referral_code});return {type:'Ambassador',id:a.id};}
 if(matches.length!==1)throw Object.assign(Error('Ambiguous referral code'),{status:400});
 const [{entity_name:type,id}]=matches;
 if(dealer_id && (type!=='Ambassador'||(await resolveReferral(db,{dealer_id})).id!==id))throw Object.assign(Error('Conflicting referral sources'),{status:400});
 return {type,id};
}
async function subAmbassadorTerms(db,ref,userId,accountId){
 // Match the administrator's terms -> Ambassador lock order. A toggle change
 // cannot race a new recruitment into the previous permission state.
 const [[terms]]=await db.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=? FOR UPDATE',[ref.id]);
 if(!truth(terms?.allow_sub_ambassadors))throw problem('This ambassador is not currently permitted to recruit sub-ambassadors. Ask your referrer to contact Super Admin, or remove this referral and start a new signup.',409,'SUB_AMBASSADORS_DISABLED');
 const [[row]]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? FOR UPDATE",[ref.id]);
 const parent=row?{...parse(row.record_json),id:row.id}:null;
 if(!activeRecruiter(parent))throw problem('The referring ambassador is not active. Ask your referrer to contact Super Admin.',409,'REFERRER_INACTIVE');
 if(parent.id===accountId||parent.user_id===userId)throw problem('An ambassador cannot refer their own account',409,'SELF_REFERRAL');
 const [[owner]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?',[parent.user_id||'']);
 const profile=parse(owner?.profile);
 if(!owner||owner.status!=='active'||!['ambassador','dealer_admin'].includes(owner.role)||profile.is_demo||profile.demo_session_id)throw problem('The referring ambassador must have an active account',409,'REFERRER_INACTIVE');
 // Immutable signup attribution is authoritative; display-only JSON parent
 // fields never authorize a relationship or an earnings claim.
 const seen=new Set([accountId]);let current=parent.id;
 for(let depth=0;current;depth++){
  if(depth>=64||seen.has(current))throw problem('This referral network requires administrator reconciliation before another ambassador can join',409,'REFERRAL_CYCLE');
  seen.add(current);
  const [parents]=await db.query("SELECT account_id,referrer_type,referrer_id FROM signup_referrals WHERE account_type='ambassador' AND account_id=? LIMIT 2 FOR UPDATE",[current]);
  if(parents.length>1)throw problem('This ambassador has conflicting referral attribution. Contact Super Admin.',409,'REFERRAL_CONFLICT');
  current=parents[0]?.referrer_type==='Ambassador'?parents[0].referrer_id:null;
 }
 return publicNetworkTerms(terms);
}
export async function recordAttribution(db,ref,userId,role,accountId,name){
 if(!ref)return null;
 if(!['Ambassador','Merchant','Customer'].includes(ref.type)||!ref.id||!userId||!accountId)throw problem('Invalid referral attribution',400);
 if((ref.type==='Customer'&&ref.id===userId)||ref.id===accountId)throw problem('An account cannot refer itself',409,'SELF_REFERRAL');
 const [existing]=await db.query('SELECT user_id,account_type,account_id,referrer_type,referrer_id FROM signup_referrals WHERE user_id=? OR (account_type=? AND account_id=?) FOR UPDATE',[userId,role,accountId]);
 if(existing.length){
  if(existing.length!==1||existing[0].user_id!==userId||existing[0].account_type!==role||existing[0].account_id!==accountId||existing[0].referrer_type!==ref.type||existing[0].referrer_id!==ref.id)throw problem('The original signup referrer cannot be changed',409,'REFERRAL_CONFLICT');
  return {created:false,network_terms:null};
 }
 const terms=role==='ambassador'&&ref.type==='Ambassador'?await subAmbassadorTerms(db,ref,userId,accountId):null;
 await db.query('INSERT INTO signup_referrals(user_id,account_type,account_id,referrer_type,referrer_id) VALUES(?,?,?,?,?)',[userId,role,accountId,ref.type,ref.id]);
 if(ref.type==='Customer'){
  await db.query("UPDATE entity_records SET record_json=JSON_SET(record_json,'$.ref_conversions',CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.ref_conversions')),0) AS UNSIGNED)+1) WHERE entity_name='Customer' AND id=?",[ref.id]);
 }
 if(role==='merchant_owner' && ref.type==='Merchant')await put(db,'MerchantReferral',{referrer_merchant_id:ref.id,referred_merchant_id:accountId,referred_name:name,status:'pending'});
 return {created:true,network_terms:terms};
}
