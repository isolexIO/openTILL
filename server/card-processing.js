import crypto from 'node:crypto';
import pool from './db.js';
import {audit,fail,get,parse,transaction} from './workflow-store.js';
import {cardActor,cardAdmin,getCardGateways,requireCardGateway} from './card-gateways.js';
import {resolveReferral} from './merchant-referral.js';
import {validateApplication,validateReview,strictKeys,recordId,versionNumber} from '../shared/card-gateway-policy.js';
import {assertInternationalStripeMerchant} from '../shared/stripe-merchant-policy.js';

const superRole=u=>['root_admin','super_admin'].includes(u.role);
const ambassadorRole=u=>['ambassador','dealer_admin'].includes(u.role);
export async function initializeCardProcessing(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS card_processing_applications (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    provider VARCHAR(30) NOT NULL,kind VARCHAR(30) NOT NULL,
    merchant_id VARCHAR(100) NULL,ambassador_id VARCHAR(100) NULL,
    submitted_by CHAR(36) NOT NULL,details JSON NOT NULL,
    contact_consent_at DATETIME NOT NULL,status VARCHAR(30) NOT NULL DEFAULT 'submitted',
    review_note VARCHAR(500) NOT NULL DEFAULT '',version INT UNSIGNED NOT NULL DEFAULT 1,
    active_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX card_app_submitter(submitted_by,created_at),INDEX card_app_merchant(merchant_id),INDEX card_app_queue(status,created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS card_terminal_preferences (
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    provider VARCHAR(30) NULL,version INT UNSIGNED NOT NULL DEFAULT 1,
    updated_by CHAR(36) NOT NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
async function freshActor(req,db,lock=false){
  cardActor(req);const [[u]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?'+(lock?' FOR UPDATE':''),[req.user.id]);
  cardActor({...req,user:u});return u;
}
async function ownAmbassador(db,user){
  const p=parse(user.profile),link=p.ambassador_id||p.dealer_id;let rows=[];
  if(typeof link==='string'&&link)[rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? LIMIT 1",[link]);
  if(!rows.length)[rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.user_id'))=? LIMIT 2",[user.id]);
  if(!rows.length&&typeof link==='string'&&link)[rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.legacy_dealer_id'))=? LIMIT 2",[link]);
  if(rows.length!==1)throw fail(403,'A uniquely linked ambassador profile is required');
  const a={...parse(rows[0].record_json),id:rows[0].id};
  if(a.user_id&&a.user_id!==user.id||a.is_demo||a.is_deleted||!['active','approved'].includes(a.status))throw fail(403,'An approved ambassador account is required');
  return a;
}
async function ownMerchant(db,user,id,{write=false,allowAmbassador=false,lock=false}={}){
  const p=parse(user.profile),own=p.merchant_id||p.merchantId;
  const a=allowAmbassador&&ambassadorRole(user)?await ownAmbassador(db,user):null;
  if(!superRole(user)&&!a&&(!(write?['merchant_owner','merchant_admin']:['merchant_owner','merchant_admin','merchant_manager']).includes(user.role)||own!==id))throw fail(403,'Merchant account permission required');
  const m=await get(db,'Merchant',id,lock);
  if(!m||m.status!=='active'||m.is_demo||m.demo_session_id)throw fail(404,'Active live merchant not found');
  if(a){const ref=await resolveReferral(db,{dealer_id:m.ambassador_id||m.dealer_id});if(!ref||ref.id!==a.id)throw fail(403,'This merchant is not referred by your ambassador account');}
  return m;
}
function applicationActiveKey(b,actorId,merchantId){return crypto.createHash('sha256').update(JSON.stringify([b.provider,b.kind,merchantId||actorId,b.kind==='ambassador_dealer'?'dealer':merchantId||[b.details.legal_name.toLowerCase(),b.details.email.toLowerCase()]])).digest('hex');}
function applicationView(r){return {id:r.id,provider:r.provider,kind:r.kind,merchant_id:r.merchant_id,ambassador_id:r.ambassador_id,details:parse(r.details),status:r.status,review_note:r.review_note||'',version:Number(r.version),created_at:r.created_at,updated_at:r.updated_at,provider_submitted:false};}
export async function submitCardApplication(req,db=pool){
  cardActor(req);const b=validateApplication(req.body);
  return transaction(db,async conn=>{
    const u=await freshActor(req,conn,true);await requireCardGateway(b.provider,conn);
    let ambassador=null,merchant=null;
    if(b.kind==='ambassador_dealer'){
      if(!ambassadorRole(u)||b.merchant_id)throw fail(403,'Use your own ambassador account to request dealer signup');
      ambassador=await ownAmbassador(conn,u);
    }else if(b.merchant_id){
      merchant=await ownMerchant(conn,u,b.merchant_id,{write:true,allowAmbassador:true,lock:true});
      ambassador=await resolveReferral(conn,{dealer_id:merchant.ambassador_id||merchant.dealer_id});
    }else if(ambassadorRole(u))ambassador=await ownAmbassador(conn,u);
    else if(!superRole(u))throw fail(403,'A linked merchant account or approved ambassador is required');
    const activeKey=applicationActiveKey(b,u.id,merchant?.id);
    const [[existing]]=await conn.query('SELECT * FROM card_processing_applications WHERE active_key=? FOR UPDATE',[activeKey]);
    if(existing){if(existing.submitted_by!==u.id&&!superRole(u))throw fail(409,'An application is already open for this merchant. Contact Super Admin.');return {success:true,already_submitted:true,application:applicationView(existing)};}
    const id=crypto.randomUUID();
    await conn.query('INSERT INTO card_processing_applications (id,provider,kind,merchant_id,ambassador_id,submitted_by,details,contact_consent_at,active_key) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(),?)',[id,b.provider,b.kind,merchant?.id||null,ambassador?.id||null,u.id,JSON.stringify(b.details),activeKey]);
    await audit(conn,req,'card.application.submitted','CardProcessingApplication',id,{provider:b.provider,kind:b.kind,merchant_id:merchant?.id||null,ambassador_id:ambassador?.id||null});
    return {success:true,provider_submitted:false,application:applicationView({id,...b,merchant_id:merchant?.id||null,ambassador_id:ambassador?.id||null,status:'submitted',version:1})};
  });
}
export async function listCardApplications(req,db=pool){
  strictKeys(req.body||{},['merchant_id','page','status','provider']);const u=await freshActor(req,db);const b=req.body||{};
  const page=b.page??1;if(!Number.isSafeInteger(page)||page<1||page>10000)throw fail(400,'Invalid page');
  const where=[],values=[];
  if(b.merchant_id){const id=recordId(b.merchant_id);await ownMerchant(db,u,id,{allowAmbassador:true});where.push('merchant_id=?');values.push(id);if(!superRole(u)&&ambassadorRole(u)){where.push('submitted_by=?');values.push(u.id);}}
  else if(!superRole(u)){if(!ambassadorRole(u))throw fail(403,'A merchant ID is required');await ownAmbassador(db,u);where.push('submitted_by=?');values.push(u.id);}
  if(b.provider!==undefined){
    if(!superRole(u)||!['cardpointe','shift4'].includes(b.provider))throw fail(403,'Invalid administrator provider filter');
    where.push('provider=?');values.push(b.provider);
  }
  if(b.status){if(!['submitted','in_review','needs_information','handed_off','closed'].includes(b.status))throw fail(400,'Invalid application status');where.push('status=?');values.push(b.status);}
  const [rows]=await db.query('SELECT * FROM card_processing_applications'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET '+((page-1)*50),values);
  return {success:true,applications:rows.slice(0,50).map(r=>({...applicationView(r),can_edit:r.submitted_by===u.id})),page,has_more:rows.length>50};
}
export async function reviewCardApplication(req,db=pool){
  cardAdmin(req);const b=validateReview(req.body);
  return transaction(db,async conn=>{
    const u=await freshActor(req,conn,true);cardAdmin({...req,user:u});
    const [[r]]=await conn.query('SELECT * FROM card_processing_applications WHERE id=? FOR UPDATE',[b.id]);
    if(!r)throw fail(404,'Application not found');if(Number(r.version)!==b.version)throw fail(409,'Application changed. Refresh before reviewing.');
    if(r.status==='closed')throw fail(409,'This request is closed; the applicant may submit a new request.');
    await conn.query('UPDATE card_processing_applications SET status=?,review_note=?,version=version+1,active_key=IF(?=\'closed\',NULL,active_key) WHERE id=?',[b.status,b.note,b.status,b.id]);
    await audit(conn,req,'card.application.reviewed','CardProcessingApplication',b.id,{before:r.status,status:b.status,version:b.version+1});
    return {success:true,application:applicationView({...r,status:b.status,review_note:b.note,version:b.version+1})};
  });
}
export async function updateCardApplication(req,db=pool){
  cardActor(req);strictKeys(req.body,['id','version','details','contact_consent']);const b=req.body;recordId(b.id);versionNumber(b.version);
  return transaction(db,async conn=>{
    const u=await freshActor(req,conn,true);
    const [[r]]=await conn.query('SELECT * FROM card_processing_applications WHERE id=? FOR UPDATE',[b.id]);
    if(!r||r.submitted_by!==u.id)throw fail(404,'Your application was not found');
    if(Number(r.version)!==b.version||!['submitted','needs_information'].includes(r.status))throw fail(409,'This application changed or is already being processed. Refresh its status.');
    if(r.merchant_id)await ownMerchant(conn,u,r.merchant_id,{write:true,allowAmbassador:true});
    else if(ambassadorRole(u))await ownAmbassador(conn,u);else if(!superRole(u))throw fail(403,'Application access denied');
    const revised=validateApplication({provider:r.provider,kind:r.kind,merchant_id:r.merchant_id,details:b.details,contact_consent:b.contact_consent});
    const activeKey=applicationActiveKey(revised,r.submitted_by,r.merchant_id);
    const [[duplicate]]=await conn.query('SELECT * FROM card_processing_applications WHERE active_key=? FOR UPDATE',[activeKey]);
    if(duplicate&&duplicate.id!==r.id)throw fail(409,'An open request already uses this business and contact. Review that request instead.');
    await conn.query("UPDATE card_processing_applications SET details=?,active_key=?,status='submitted',version=version+1,contact_consent_at=UTC_TIMESTAMP() WHERE id=?",[JSON.stringify(revised.details),activeKey,r.id]);
    await audit(conn,req,'card.application.revised','CardProcessingApplication',r.id,{version:b.version+1});
    return {success:true,application:applicationView({...r,details:revised.details,status:'submitted',version:b.version+1})};
  });
}
export async function getCardTerminalSetup(req,db=pool){
  strictKeys(req.body,['merchant_id']);const id=recordId(req.body.merchant_id),u=await freshActor(req,db);await ownMerchant(db,u,id);
  const [[r]]=await db.query('SELECT provider,version FROM card_terminal_preferences WHERE merchant_id=?',[id]);
  return {success:true,merchant_id:id,provider:r?.provider||null,version:Number(r?.version||0),can_manage:superRole(u)||['merchant_owner','merchant_admin'].includes(u.role),...(await getCardGateways(db))};
}
export async function saveCardTerminalSetup(req,db=pool){
  cardActor(req);strictKeys(req.body,['merchant_id','provider','version']);const b=req.body,id=recordId(b.merchant_id);versionNumber(b.version);
  if(b.provider!==null&&!['shift4','north','cardpointe','stripe'].includes(b.provider))throw fail(400,'Choose a supported terminal provider');
  return transaction(db,async conn=>{
    const u=await freshActor(req,conn,true);await ownMerchant(conn,u,id,{write:true,lock:true});
    if(b.provider==='stripe')assertInternationalStripeMerchant(await get(conn,'Merchant',id));
    if(b.provider)await requireCardGateway(b.provider,conn);
    const [[old]]=await conn.query('SELECT provider,version FROM card_terminal_preferences WHERE merchant_id=? FOR UPDATE',[id]);
    if(Number(old?.version||0)!==b.version)throw fail(409,'Terminal preference changed. Refresh before saving.');
    await conn.query('INSERT INTO card_terminal_preferences (merchant_id,provider,updated_by) VALUES (?,?,?) ON DUPLICATE KEY UPDATE provider=VALUES(provider),updated_by=VALUES(updated_by),version=version+1',[id,b.provider,u.id]);
    await audit(conn,req,'card.terminal.preference.updated','Merchant',id,{provider:b.provider,version:b.version+1});
    return {success:true,provider:b.provider,version:b.version+1};
  });
}
