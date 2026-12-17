import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,get,list,route,transaction} from './workflow-store.js';

export async function initializeNorthCompensation(){
 await pool.query(`CREATE TABLE IF NOT EXISTS north_ambassador_compensation (
  ambassador_id CHAR(36) PRIMARY KEY,residual_share_bps INT NOT NULL DEFAULT 0,
  upfront_bonus_cents BIGINT NOT NULL DEFAULT 0,enabled BOOLEAN NOT NULL DEFAULT FALSE,
  agreement_reference VARCHAR(250) NULL,version INT NOT NULL DEFAULT 1,
  updated_by CHAR(36) NOT NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 const [columns]=await pool.query("SHOW COLUMNS FROM north_ambassador_compensation LIKE 'upfront_bonus_duc_hundredths'");
 if(!columns.length)await pool.query('ALTER TABLE north_ambassador_compensation ADD COLUMN upfront_bonus_duc_hundredths BIGINT NOT NULL DEFAULT 0');
 await pool.query(`CREATE TABLE IF NOT EXISTS north_default_compensation (
  id TINYINT PRIMARY KEY,residual_share_bps INT NOT NULL DEFAULT 0,upfront_bonus_cents BIGINT NOT NULL DEFAULT 0,
  upfront_bonus_duc_hundredths BIGINT NOT NULL DEFAULT 0,enabled BOOLEAN NOT NULL DEFAULT FALSE,
  version INT NOT NULL DEFAULT 0,updated_by CHAR(36) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await pool.query('INSERT IGNORE INTO north_default_compensation (id) VALUES (1)');
}
const active=a=>a&&!a.is_demo&&!a.demo_session_id&&!a.is_deleted&&!['inactive','disabled','suspended','deleted','archived'].includes(String(a.status||'').toLowerCase());
function decimal(value,label,max){
 if(typeof value!=='string'&&typeof value!=='number')throw fail(400,label+' must be a nonnegative amount with at most two decimal places');
 const s=String(value);if(!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(s))throw fail(400,label+' must be a nonnegative amount with at most two decimal places');
 const [whole,fraction='']=s.split('.'),n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(n)||n>max)throw fail(400,label+' exceeds the allowed maximum');return n;
}
export function validateNorthCompensation(body){
 if(typeof body.enabled!=='boolean')throw fail(400,'Choose whether the compensation terms are enabled');
 if(!Number.isSafeInteger(body.version)||body.version<0)throw fail(400,'A valid compensation version is required');
 if(body.agreement_reference!==undefined&&(typeof body.agreement_reference!=='string'||body.agreement_reference.length>250||/[\x00-\x1f]/.test(body.agreement_reference)))throw fail(400,'Use a short agreement reference without sensitive information');
 return {residual_share_bps:decimal(body.residual_percent,'Residual percentage',10000),upfront_bonus_cents:decimal(body.upfront_bonus_usd,'Upfront USD bonus',100000000),upfront_bonus_duc_hundredths:decimal((body.upfront_bonus_duc===undefined?'0':body.upfront_bonus_duc),'Upfront DUC bonus',100000000000),enabled:body.enabled,agreement_reference:body.agreement_reference?.trim()||null,version:body.version};
}
export function compensationView(row){return {
 configured:!!row,enabled:!!row?.enabled,residual_percent:((row?.residual_share_bps||0)/100).toFixed(2),
 residual_basis:'agency_net_card_residuals',upfront_bonus_usd:((Number(row?.upfront_bonus_cents)||0)/100).toFixed(2),
 upfront_bonus_duc:((Number(row?.upfront_bonus_duc_hundredths)||0)/100).toFixed(2),bonus_currencies:['USD','DUC'],bonus_trigger:'verified_card_batch_threshold',agreement_reference:row?.agreement_reference||'',
 version:Number(row?.version)||0,updated_at:row?.updated_at||null,provider_confirmed:false,payment_executed:false
};}
export function createNorthCompensationRouter({ambassador,noPreview,rootOnly}){
 const r=Router();
 async function defaults(db=pool,lock=false){const [[row]]=await db.query('SELECT * FROM north_default_compensation WHERE id=1'+(lock?' FOR UPDATE':''));if(!row)throw fail(503,'North default terms are unavailable');return row;}
 r.use('/api/public/north-ambassador-offer',(req,res,next)=>{res.set('Cache-Control','no-store');next();});
 r.get('/api/public/north-ambassador-offer',route(async()=>{
  const d=await defaults();return {success:true,offer:{enabled:!!d.enabled,residual_percent:d.enabled?(d.residual_share_bps/100).toFixed(2):null,upfront_bonus_usd:d.enabled?(Number(d.upfront_bonus_cents)/100).toFixed(2):null,upfront_bonus_duc:d.enabled?(Number(d.upfront_bonus_duc_hundredths)/100).toFixed(2):null,residual_basis:'agency_net_card_residuals',qualification:'approved_account_and_verified_card_batches',threshold_usd:1000,version:d.version}};
 }));
 r.post('/api/functions/saveNorthDefaultCompensation',requireAuth,noPreview,rootOnly,route(req=>transaction(pool,async db=>{
  const c=validateNorthCompensation(req.body),old=await defaults(db,true);if(c.version!==Number(old.version))throw fail(409,'Default compensation changed. Refresh before saving');
  await db.query('UPDATE north_default_compensation SET residual_share_bps=?,upfront_bonus_cents=?,upfront_bonus_duc_hundredths=?,enabled=?,version=version+1,updated_by=? WHERE id=1',[c.residual_share_bps,c.upfront_bonus_cents,c.upfront_bonus_duc_hundredths,c.enabled,req.user.id]);
  await audit(db,req,'north.default_compensation.updated','NorthDefaultCompensation','1',{before:compensationView(old),after:compensationView({...c,version:c.version+1}),payout_executed:false});return {success:true};
 })));
 r.post('/api/functions/getNorthAmbassadorCompensation',requireAuth,noPreview,rootOnly,route(async()=>{
  const ambassadors=(await list(pool,'Ambassador')).filter(active),[rows]=await pool.query('SELECT * FROM north_ambassador_compensation');
  const terms=new Map(rows.map(x=>[x.ambassador_id,x])),d=await defaults();
  return {success:true,default_terms:compensationView(d),ambassadors:ambassadors.map(a=>({ambassador_id:a.id,name:a.business_name||a.name||a.id,terms:compensationView(terms.get(a.id)),uses_defaults:!terms.has(a.id),effective_terms:compensationView(terms.get(a.id)||d)}))};
 }));
 r.post('/api/functions/getMyNorthCompensation',requireAuth,noPreview,route(async req=>{
  const a=await ambassador(req),[[row]]=await pool.query('SELECT * FROM north_ambassador_compensation WHERE ambassador_id=?',[a.id]);
  const d=await defaults();return {success:true,uses_defaults:!row,terms:compensationView(row||d)};
 }));
 r.post('/api/functions/saveNorthAmbassadorCompensation',requireAuth,noPreview,rootOnly,route(req=>transaction(pool,async db=>{
  const id=req.body.ambassador_id;if(typeof id!=='string'||!id||id.length>100)throw fail(400,'Choose an ambassador');
  const a=await get(db,'Ambassador',id,true);if(!active(a))throw fail(403,'Compensation requires an active non-demo ambassador');
  const c=validateNorthCompensation(req.body),[[old]]=await db.query('SELECT * FROM north_ambassador_compensation WHERE ambassador_id=? FOR UPDATE',[id]);
  if(c.version!==Number(old?.version||0))throw fail(409,'Compensation changed. Refresh before saving');
  const version=c.version+1;
  await db.query(`INSERT INTO north_ambassador_compensation (ambassador_id,residual_share_bps,upfront_bonus_cents,enabled,agreement_reference,version,updated_by,upfront_bonus_duc_hundredths)
   VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE residual_share_bps=VALUES(residual_share_bps),upfront_bonus_cents=VALUES(upfront_bonus_cents),enabled=VALUES(enabled),agreement_reference=VALUES(agreement_reference),version=VALUES(version),updated_by=VALUES(updated_by),upfront_bonus_duc_hundredths=VALUES(upfront_bonus_duc_hundredths)`,[id,c.residual_share_bps,c.upfront_bonus_cents,c.enabled,c.agreement_reference,version,req.user.id,c.upfront_bonus_duc_hundredths]);
  await audit(db,req,'north.ambassador.compensation.updated','Ambassador',id,{before:compensationView(old),after:compensationView({...c,version}),payout_executed:false,north_terms_changed:false});
  return {success:true,terms:compensationView({...c,version})};
 })));
 return r;
}
