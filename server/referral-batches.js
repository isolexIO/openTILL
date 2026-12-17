import {createHash,randomUUID} from 'node:crypto';
import {audit,fail,get,list,parse} from './workflow-store.js';
import {freshNetworkActor} from './ambassador-network.js';
import {currentAmbassador} from './merchant-ambassador-assignment.js';
import {isReferralGateway,processingBonus,processingResidual,referralGateways,referralThresholdCents} from '../shared/referral-gateways.js';

const providers=referralGateways.map(p=>p.id);
const iso=()=>new Date().toISOString().slice(0,10);
export function realMerchant(m){
  return m?.status==='active'&&!m.is_deleted&&!m.is_demo&&!m.demo_session_id&&!m.is_test&&
    !['test','demo','sandbox'].includes(String(m.environment||'').toLowerCase());
}
export async function initializeReferralBatches(db){
  await db.query(`CREATE TABLE IF NOT EXISTS referral_card_batches (
    id CHAR(36) PRIMARY KEY, merchant_id VARCHAR(100) NOT NULL, gateway VARCHAR(30) NOT NULL,
    statement_hash CHAR(64) NOT NULL, settled_on DATE NOT NULL, net_cents BIGINT NOT NULL,
    reviewed_by CHAR(36) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(gateway,statement_hash), INDEX(merchant_id,settled_on)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS referral_payment_sources (
    payout_id CHAR(36) PRIMARY KEY, merchant_id VARCHAR(100) NOT NULL, gateway VARCHAR(30) NOT NULL,
    batch_cents BIGINT NOT NULL, source_hash CHAR(64) NOT NULL UNIQUE, INDEX(merchant_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

export function verifiedBatch(input,now=iso()){
  const fields=['merchant_id','gateway','reference','settled_on','net_usd','verified','currency','tender','environment','status'];
  if(!input||Object.keys(input).some(k=>!fields.includes(k))||
    input.verified!==true||input.currency!=='USD'||input.tender!=='credit_debit'||input.environment!=='live'||
    input.status!=='settled'||!isReferralGateway(input.gateway))
    throw fail(400,'Confirm a settled live USD credit/debit batch from an eligible processor.');
  const {merchant_id,gateway,reference,settled_on,net_usd}=input;
  if(typeof merchant_id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(merchant_id))throw fail(400,'Select a merchant.');
  if(typeof reference!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{3,79}$/.test(reference)||/\d{13,}/.test(reference))
    throw fail(400,'Use a unique processor batch reference, 4–80 characters, without card or bank numbers.');
  if(typeof settled_on!=='string'||!/^20\d\d-\d\d-\d\d$/.test(settled_on)||settled_on>now||
    !Number.isFinite(Date.parse(settled_on))||new Date(settled_on).toISOString().slice(0,10)!==settled_on)
    throw fail(400,'Enter the actual UTC settlement date through today.');
  const match=typeof net_usd==='string'&&/^(-?)(0|[1-9]\d{0,9})(?:\.(\d{1,2}))?$/.exec(net_usd);
  if(!match)throw fail(400,'Enter the net USD batch amount to the cent.');
  const cents=(match[1]?-1:1)*(Number(match[2])*100+Number((match[3]||'').padEnd(2,'0')));
  if(!cents)throw fail(400,'Enter a nonzero net amount.');
  return {merchant_id,gateway,settled_on,cents,hash:createHash('sha256').update(reference.toLowerCase()).digest('hex')};
}

export function progress(cents){
  const n=Number(cents);
  if(!Number.isSafeInteger(n)||cents==null)throw fail(409,'Check the processor totals.');
  return {net_cents:n,met:n>=referralThresholdCents,remaining_cents:Math.max(0,referralThresholdCents-n)};
}
// Writers and payout checks acquire the same merchant lock before locking its batches.
export async function lockedProgress(db,id,since='2000-01-01'){
  const [rows]=await db.query(`SELECT net_cents,gateway FROM referral_card_batches
    WHERE merchant_id=? AND settled_on BETWEEN ? AND UTC_DATE() AND gateway IN (?) FOR UPDATE`,[id,since,providers]);
  return {...progress(rows.reduce((sum,r)=>sum+Number(r.net_cents),0)),gateways:[...new Set(rows.filter(r=>Number(r.net_cents)>0).map(r=>r.gateway))]};
}

export async function referralTotals(db){
  const [rows]=await db.query(`SELECT merchant_id,SUM(net_cents) AS cents FROM referral_card_batches
    WHERE gateway IN (?) AND settled_on<=UTC_DATE() GROUP BY merchant_id`,[providers]);
  return new Map(rows.map(r=>[r.merchant_id,progress(r.cents)]));
}

export async function recordBatch(db,req){
  await freshNetworkActor(db,req,true);
  const b=verifiedBatch(req.body);
  const m=await get(db,'Merchant',b.merchant_id,true);
  if(!realMerchant(m)||m.id!==b.merchant_id)throw fail(409,'Select an active live merchant.');
  const [refs]=await db.query("SELECT DATE_FORMAT(created_at,'%Y-%m-%d') AS started,referrer_type,referrer_id FROM signup_referrals WHERE account_type='merchant_owner' AND account_id=? FOR UPDATE",[m.id]);
  const assigned=currentAmbassador(m,await list(db,'Ambassador'));
  if(refs.length>1||assigned.conflict||(!assigned.id&&!['Customer','Merchant'].includes(refs[0]?.referrer_type)))
    throw fail(409,'Reconcile the merchant referral first.');
  if(refs[0]?.started>b.settled_on||String(m.created_date||'').slice(0,10)>b.settled_on)
    throw fail(400,'Batches must settle on or after the merchant referral.');
  const id=randomUUID();
  try{
    await db.query('INSERT INTO referral_card_batches (id,merchant_id,gateway,statement_hash,settled_on,net_cents,reviewed_by) VALUES (?,?,?,?,?,?,?)',
      [id,m.id,b.gateway,b.hash,b.settled_on,b.cents,req.user.id]);
  }catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This processor batch is already recorded.');throw e;}
  const totals=await lockedProgress(db,m.id);
  await audit(db,req,'referral.card_batch.verified','Merchant',m.id,{id,gateway:b.gateway,settled_on:b.settled_on,net_cents:b.cents,total_cents:totals.net_cents});
  return {success:true,...totals};
}

export async function reviewQueue(db,req){
  await freshNetworkActor(db,req,true);
  const totals=await referralTotals(db),ambassadors=await list(db,'Ambassador');
  const [refs]=await db.query("SELECT account_id,referrer_type,referrer_id FROM signup_referrals WHERE account_type='merchant_owner'");
  const [bound]=await db.query('SELECT merchant_id FROM ambassador_processing_bonuses');
  const used=new Set(bound.map(r=>r.merchant_id));
  const byId=new Map(refs.map(r=>[r.account_id,r]));
  const merchants=[];
  for(const m of await list(db,'Merchant')){
    if(!realMerchant(m))continue;
    const a=currentAmbassador(m,ambassadors),ref=byId.get(m.id);
    if(a.conflict||(!a.id&&!['Customer','Merchant'].includes(ref?.referrer_type)))continue;
    const programs=[];
    if(ref&&['Customer','Merchant'].includes(ref.referrer_type))programs.push(ref.referrer_type);
    if(a.id)programs.push('Ambassador');
    merchants.push({id:m.id,name:m.business_name||m.name||m.id,programs,bonus_recorded:used.has(m.id),
      referral_id:ref?.referrer_id,ambassador_id:a.id,...(totals.get(m.id)||progress(0))});
  }
  return {success:true,merchants,threshold_cents:referralThresholdCents};
}

// Only the referrer sees a count/status. Never expose another merchant's card totals.
export async function ownReferrals(db,type,id){
  if(!['Customer','Merchant'].includes(type)||!id)throw fail(403,'A referral account is required.');
  const [rows]=await db.query(`SELECT s.account_id,m.record_json,COALESCE((SELECT SUM(b.net_cents) FROM referral_card_batches b
      WHERE b.merchant_id=CAST(s.account_id AS BINARY) AND b.gateway IN (?) AND b.settled_on BETWEEN DATE(s.created_at) AND UTC_DATE()),0) AS cents
    FROM signup_referrals s JOIN entity_records m ON m.entity_name='Merchant' AND m.id=CAST(s.account_id AS BINARY)
    WHERE s.account_type='merchant_owner' AND s.referrer_type=? AND s.referrer_id=CAST(? AS BINARY)
    AND BINARY s.account_id<>BINARY s.referrer_id`,[providers,type,id]);
  return new Map(rows.map(r=>[r.account_id,realMerchant(parse(r.record_json))&&progress(r.cents).met]));
}

export async function customerOffer(db,id){
  const [settings]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='PlatformSettings' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.setting_key'))='customer_referral_rewards' LIMIT 2");
  const reward=settings.length===1?parse(settings[0].record_json).setting_value?.reward_duc:null;
  const own=await ownReferrals(db,'Customer',id);
  return {reward_duc:reward!=null&&reward!==''&&Number.isFinite(Number(reward))&&Number(reward)>=0?Number(reward):null,qualified:[...own.values()].filter(Boolean).length};
}

export async function merchantReferrals(db,req){
  const u=req.user;
  if(!u||!['merchant_owner','merchant_admin'].includes(u.role)||req.actor||u.is_impersonating||req.merchantPreview||req.demoSession||u.demo_session)
    throw fail(403,'Sign in as the merchant owner or administrator.');
  const id=u.merchant_id||parse(u.profile).merchant_id;
  if(!id||req.merchantContext&&req.merchantContext.merchant_id!==id||!realMerchant(await get(db,'Merchant',id)))throw fail(403,'Active merchant required.');
  const own=await ownReferrals(db,'Merchant',id);
  const [links]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='MerchantReferral' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.referrer_merchant_id'))=?",[id]);
  const referrals=[];
  for(const row of links){
    const link=parse(row.record_json);
    if(link.referrer_merchant_id!==id||!own.has(link.referred_merchant_id))continue;
    referrals.push({id:row.id,referred_name:link.referred_name,status:own.get(link.referred_merchant_id)?'active':'pending',
      total_rewards_earned:Number(link.total_rewards_earned)||0});
    own.delete(link.referred_merchant_id);
  }
  return {success:true,referrals};
}

export function sourceGateway(body){
  const {kind,gateway}=body;
  if(!processingBonus(kind)&&!processingResidual(kind)){
    if(kind!=='platform_commission'||gateway||body.merchant_id)throw fail(400,'Separate platform earnings from processing.');
    return null;
  }
  if(!isReferralGateway(gateway)||(gateway==='north')!==kind.startsWith('north_')||body.card_verified!==true)
    throw fail(400,'Select and verify the eligible credit/debit gateway. PayPal and MoonPay do not qualify.');
  return gateway;
}
export async function checkProcessingSource(db,a,id,gateway,since,bonus){
  const m=await get(db,'Merchant',id,true);
  if(!realMerchant(m)||m.id!==id||!a.user_id||a.status!=='active'||a.is_demo||a.is_deleted||a.demo_session_id||m.user_id===a.user_id||currentAmbassador(m,await list(db,'Ambassador')).id!==a.id)
    throw fail(409,'Choose an active merchant assigned to this ambassador.');
  const totals=await lockedProgress(db,id,since);
  if(!totals.gateways.includes(gateway))throw fail(409,'Record the merchant’s verified card settlement for this gateway in Commissions first.');
  if(bonus&&!totals.met)throw fail(409,'This merchant needs at least $1,000 in net settled USD card batches.');
  return totals;
}

export async function bindProcessingSource(db,req,a,payoutId,source){
  const gateway=sourceGateway(req.body),{merchant_id,kind,processing_start}=req.body;
  if(!gateway)return;
  const bonus=processingBonus(kind);
  const totals=await checkProcessingSource(db,a,merchant_id,gateway,bonus?processing_start:undefined,bonus);
  const key=createHash('sha256').update([gateway,kind,source.trim().toLowerCase()].join('|')).digest('hex');
  try{
    await db.query('INSERT INTO referral_payment_sources (payout_id,merchant_id,gateway,batch_cents,source_hash) VALUES (?,?,?,?,?)',
      [payoutId,merchant_id,gateway,totals.net_cents,key]);
  }catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'Processor earnings reference already recorded.');throw e;}
}

export async function recheckProcessing(db,p){
  if(!processingBonus(p.kind)&&!processingResidual(p.kind))return;
  const [[s]]=await db.query(`SELECT s.merchant_id,s.gateway,DATE_FORMAT(b.processing_start,'%Y-%m-%d') AS started
    FROM referral_payment_sources s LEFT JOIN ambassador_processing_bonuses b
    ON b.payout_id=s.payout_id AND b.merchant_id=s.merchant_id AND b.ambassador_id=?
    WHERE s.payout_id=? FOR UPDATE`,[p.ambassador_id,p.id]);
  if(!s||!isReferralGateway(s.gateway)||(s.gateway==='north')!==p.kind.startsWith('north_')||
    (processingBonus(p.kind)&&!s.started))throw fail(409,'Reconcile the processing evidence before paying.');
  const a=await get(db,'Ambassador',p.ambassador_id,true);
  if(!a||a.status!=='active'||a.is_demo||a.is_deleted||a.demo_session_id)throw fail(409,'Review the ambassador account.');
  await checkProcessingSource(db,a,s.merchant_id,s.gateway,s.started||undefined,processingBonus(p.kind));
}
