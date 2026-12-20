import {referralGateways,isReferralGateway,gatewayName,referralThresholdCents} from '../shared/referral-gateways.js';
import {freshNetworkActor} from './ambassador-network.js';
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
 await initializeGatewayTerms(pool);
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
 configured:!!row,enabled:Number(row?.enabled)===1,residual_percent:((row?.residual_share_bps||0)/100).toFixed(2),
 residual_basis:'agency_net_card_residuals',upfront_bonus_usd:((Number(row?.upfront_bonus_cents)||0)/100).toFixed(2),
 upfront_bonus_duc:((Number(row?.upfront_bonus_duc_hundredths)||0)/100).toFixed(2),bonus_currencies:['USD','DUC'],bonus_trigger:'verified_card_batch_threshold',agreement_reference:row?.agreement_reference||'',
 version:Number(row?.version)||0,updated_at:row?.updated_at||null,provider_confirmed:false,payment_executed:false
};}

const providers=referralGateways.map(g=>g.id);
function requireGateway(gateway){
 if(!isReferralGateway(gateway))throw fail(400,'Select a commissionable card gateway. Refresh if this page is out of date.');
 return gateway;
}
// An empty ambassador ID is reserved for the default. A reset retains its
// revision so pending edits from before the reset cannot overwrite it.
export async function initializeGatewayTerms(db){
 await db.query(`CREATE TABLE IF NOT EXISTS card_commission_terms (
  gateway VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ambassador_id VARCHAR(100) NOT NULL, inherits TINYINT NOT NULL DEFAULT 0,
  residual_share_bps INT NOT NULL, upfront_bonus_cents BIGINT NOT NULL,
  upfront_bonus_duc_hundredths BIGINT NOT NULL, enabled BOOLEAN NOT NULL,
  agreement_reference VARCHAR(250) NULL, version INT NOT NULL, updated_by CHAR(36) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY(gateway,ambassador_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await transaction(db,async conn=>{
  const [[legacy]]=await conn.query('SELECT id FROM north_default_compensation WHERE id=1 FOR UPDATE');
  if(!legacy)throw fail(503,'Missing prior card commission settings');
  const [found]=await conn.query("SELECT gateway FROM card_commission_terms WHERE ambassador_id='' FOR UPDATE");
  if(found.length){
   if(!providers.every(g=>found.some(row=>row.gateway===g)))throw fail(503,'Incomplete gateway settings. Check the commission migration.');
   return;
  }
  for(const g of providers){
   await conn.query(`INSERT INTO card_commission_terms
    (gateway,ambassador_id,residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,version,updated_by,updated_at)
    SELECT ?,'',residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,version,updated_by,updated_at
    FROM north_default_compensation WHERE id=1`,[g]);
   await conn.query(`INSERT INTO card_commission_terms
    (gateway,ambassador_id,residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,agreement_reference,version,updated_by,updated_at)
    SELECT ?,ambassador_id,residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,agreement_reference,version,updated_by,updated_at
    FROM north_ambassador_compensation`,[g]);
  }
 });
}
function indexTerms(rows){
 const index=new Map(providers.map(g=>[g,new Map()]));
 for(const row of rows)index.get(row.gateway)?.set(row.ambassador_id,row);
 return (g,id)=>{
  const map=index.get(requireGateway(g)),base=map.get(''),custom=map.get(id);
  if(!base||Number(base.inherits))throw fail(503,'Missing gateway commission settings');
  const uses_defaults=!custom||!!Number(custom.inherits);
  const terms=uses_defaults?base:custom;
  const revision=[g,id,uses_defaults?'default':'individual',terms.version,custom?.version||0].join(':');
  return {base,custom,terms,uses_defaults,revision};
 };
}
function preview(lookup,id,g){
 const {terms,uses_defaults,revision}=lookup(g,id),v=compensationView(terms);
 return {gateway:g,uses_defaults,revision,enabled:v.enabled,residual_percent:v.residual_percent,upfront_bonus_usd:v.upfront_bonus_usd,upfront_bonus_duc:v.upfront_bonus_duc};
}
export async function payoutTerms(db,ambassadors){
 const [rows]=await db.query('SELECT * FROM card_commission_terms WHERE gateway IN (?)',[providers]);
 const lookup=indexTerms(rows);
 return ambassadors.map(a=>({...a,commission_terms:Object.fromEntries(providers.map(g=>[g,preview(lookup,a.id,g)]))}));
}
async function lockTerms(db,g,id){
 requireGateway(g);
 const [rows]=await db.query("SELECT * FROM card_commission_terms WHERE gateway=? AND ambassador_id IN ('',?) ORDER BY ambassador_id FOR UPDATE",[g,id]);
 return indexTerms(rows)(g,id||undefined);
}
export async function reviewedTerms(db,g,id,expected){
 if(!id)throw fail(400,'Choose an ambassador');
 const {terms,revision,uses_defaults}=await lockTerms(db,g,id);
 if(revision!==expected)throw fail(409,'Commission terms changed. Refresh and verify the gateway amounts again.');
 if(!Number(terms.enabled))throw fail(409,'The agreed terms for this ambassador and gateway are disabled.');
 return {...terms,uses_defaults,revision};
}
function publicOffer(row){
 const t=compensationView(row);
 return {gateway:row.gateway,enabled:t.enabled,residual_percent:t.enabled?t.residual_percent:null,
  upfront_bonus_usd:t.enabled?t.upfront_bonus_usd:null,upfront_bonus_duc:t.enabled?t.upfront_bonus_duc:null,
  residual_basis:t.residual_basis,qualification:'approved_account_and_verified_card_batches',
  threshold_usd:referralThresholdCents/100,version:t.version};
}
async function writeTerms(db,req,individual){
 await freshNetworkActor(db,req,true);
 const b=req.body||{},g=requireGateway(b.gateway),id=individual?b.ambassador_id:'';
 if(individual){
  if(typeof id!=='string'||!id.trim()||id!==id.trim()||id.length>100)throw fail(400,'Choose an ambassador');
  const a=await get(db,'Ambassador',id,true);
  if(!active(a)||a.id!==id)throw fail(403,'Compensation requires an active non-demo ambassador');
 }else if(b.ambassador_id||b.inherit)throw fail(400,'Use the individual settings for an ambassador.');
 const {base,custom}=await lockTerms(db,g,id);
 const old=individual?custom:base,version=Number(old?.version||0)+1;
 if(!Number.isSafeInteger(b.version)||b.version!==version-1)throw fail(409,'Commission terms changed. Refresh before saving.');
 if(b.inherit!==undefined&&typeof b.inherit!=='boolean')throw fail(400,'Invalid inheritance choice.');
 if(individual&&(!old||Number(old.inherits)||b.inherit)&&b.default_version!==Number(base.version))
  throw fail(409,'The gateway default changed. Refresh before saving.');
 const inherit=individual&&b.inherit===true;
 if(inherit&&(!old||Number(old.inherits)))throw fail(409,'This ambassador already uses the default.');
 if(!inherit&&b.upfront_bonus_duc===undefined)throw fail(400,'Enter a DUC bonus, or zero.');
 const next=inherit?{...base,agreement_reference:null}:validateNorthCompensation(b);
 await db.query(`INSERT INTO card_commission_terms
  (gateway,ambassador_id,residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,agreement_reference,version,updated_by,inherits)
  VALUES (?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE residual_share_bps=VALUES(residual_share_bps),
  upfront_bonus_cents=VALUES(upfront_bonus_cents),upfront_bonus_duc_hundredths=VALUES(upfront_bonus_duc_hundredths),
  enabled=VALUES(enabled),agreement_reference=VALUES(agreement_reference),version=VALUES(version),updated_by=VALUES(updated_by),inherits=VALUES(inherits)`,
  [g,id,next.residual_share_bps,next.upfront_bonus_cents,next.upfront_bonus_duc_hundredths,next.enabled,individual?next.agreement_reference:null,version,req.user.id,inherit]);
 const after=compensationView({...next,agreement_reference:individual?next.agreement_reference:null,version});
 await audit(db,req,'card.commission.updated',individual?'Ambassador':'CardGateway',id||g,{
  gateway:g,before:compensationView(old),previously_inherited:individual&&(!old||!!Number(old.inherits)),
  after,inherits:inherit,payout_executed:false});
 return {success:true,gateway:g,terms:after,uses_defaults:inherit};
}
export function createNorthCompensationRouter({ambassador,noPreview,rootOnly}){
 const r=Router();
 r.get('/api/public/north-ambassador-offer',(req,res,next)=>{res.set('Cache-Control','no-store');next();},route(async()=>{
  const [rows]=await pool.query("SELECT * FROM card_commission_terms WHERE ambassador_id='' AND gateway IN (?)",[providers]);
  const lookup=indexTerms(rows);
  const offers=providers.map(g=>publicOffer(lookup(g).base));
  // Older clients can only display a single, universal offer.
  const first=offers[0],same=offers.every(o=>['enabled','residual_percent','upfront_bonus_usd','upfront_bonus_duc'].every(k=>o[k]===first[k]));
  return {success:true,offers:offers.filter(o=>o.enabled),offer:same?first:publicOffer({enabled:false})};
 }));
 r.post('/api/functions/getNorthAmbassadorCompensation',requireAuth,noPreview,rootOnly,route(async req=>{
  await freshNetworkActor(pool,req,true);
  const g=requireGateway(req.body?.gateway);
  const ambassadors=(await list(pool,'Ambassador')).filter(active);
  const [rows]=await pool.query('SELECT * FROM card_commission_terms WHERE gateway=?',[g]);
  const lookup=indexTerms(rows);
  return {success:true,gateway:g,name:gatewayName(g),default_terms:compensationView(lookup(g).base),ambassadors:ambassadors.map(a=>{
   const {custom,terms,uses_defaults}=lookup(g,a.id);
   return {ambassador_id:a.id,name:a.business_name||a.name||a.id,terms:{...compensationView(uses_defaults?null:custom),version:Number(custom?.version||0)},uses_defaults,effective_terms:compensationView(terms)};
  })};
 }));
 r.post('/api/functions/getMyNorthCompensation',requireAuth,noPreview,route(async req=>{
  const actor=await freshNetworkActor(pool,req);
  const a=await ambassador({...req,user:actor});
  const [rows]=await pool.query("SELECT * FROM card_commission_terms WHERE ambassador_id IN ('',?) AND gateway IN (?)",[a.id,providers]);
  const lookup=indexTerms(rows);
  const schedules=providers.map(g=>preview(lookup,a.id,g));
  return {success:true,schedules};
 }));
 for(const [name,individual] of [['saveNorthDefaultCompensation',false],['saveNorthAmbassadorCompensation',true]]){
  r.post('/api/functions/'+name,requireAuth,noPreview,rootOnly,route(req=>transaction(pool,db=>writeTerms(db,req,individual))));
 }
 return r;
}

