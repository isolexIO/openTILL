import {createHash,randomUUID} from 'node:crypto';
import {audit,fail,get,list,parse} from './workflow-store.js';
import {freshNetworkActor} from './ambassador-network.js';
import {activeNetworkMember,decimalUnits} from './ambassador-network-policy.js';
import {currentAmbassador} from './merchant-ambassador-assignment.js';
import {realMerchant} from './referral-batches.js';

const sha=value=>createHash('sha256').update(value).digest('hex');
const defaultId='*';
export async function initializeChipCommissions(db){
  await db.query(`CREATE TABLE IF NOT EXISTS chip_commission_rates (
    ambassador_id VARCHAR(100) PRIMARY KEY, share_bps INT UNSIGNED NULL, version INT UNSIGNED NOT NULL,
    changed_by CHAR(36) NULL, updated_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query("INSERT IGNORE INTO chip_commission_rates(ambassador_id,share_bps,version) VALUES ('*',1000,1)");
  await db.query(`CREATE TABLE IF NOT EXISTS chip_commission_earnings (
    purchase_id VARCHAR(64) PRIMARY KEY, receipt_hash CHAR(64) NOT NULL UNIQUE,
    merchant_id VARCHAR(100) NOT NULL, ambassador_id VARCHAR(100) NOT NULL, owner_id CHAR(36) NOT NULL,
    chip_id VARCHAR(100) NOT NULL, chip_name VARCHAR(190) NOT NULL, renewal BOOLEAN NOT NULL,
    price_usd DECIMAL(18,8) NOT NULL, share_bps INT UNSIGNED NOT NULL, rate_version INT UNSIGNED NOT NULL,
    rate_source VARCHAR(100) NOT NULL, amount_cents BIGINT UNSIGNED NOT NULL, payout_id CHAR(36) NULL UNIQUE,
    created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), INDEX(ambassador_id,created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

export function chipCents(usd,bps){
  if(!Number.isSafeInteger(bps)||bps<0||bps>10000||typeof usd!=='string'||!/^(0|[1-9]\d{0,8})(\.\d{1,8})?$/.test(usd))
    throw fail(409,'Review the Chip price and commission rate.');
  const [whole,part='']=usd.split('.');
  // USD has up to eight decimals. Round down only once at the payable cent.
  return Number(BigInt(whole+part.padEnd(8,'0'))*BigInt(bps)/10000000000n);
}
export function paidSubscription(q){
  return q?.status==='active'&&q.recurring===true&&q.billing_type==='RECURRING'&&!q.included&&
    ['MONTH','MONTHLY','YEAR','YEARLY'].includes(q.interval)&&q.pricing_currency==='USD'&&
    !q.is_demo&&!q.is_test&&!q.refunded&&!q.refunded_at&&!q.reversed_at&&!q.voided_at&&
    (q.payment_provider==='stripe_site'
      ? q.site_attempt_id&&/^stripe:pi_[A-Za-z0-9]{8,72}$/.test(q.site_signature||'')&&q.site_signature!==q.signature
      : q.payment_provider==='moonpay_site'
      ? q.site_attempt_id&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(q.site_signature||'')&&q.site_signature!==q.signature
      : !!q.payment?.recipient&&!!q.payment?.mint&&/^[1-9]\d*$/.test(String(q.net_units)))&&
    !!q.signature&&!!q.activated_at&&!!q.ends_at&&Number(q.usd_amount)>0;
}

export function effectiveRate(rows,id){
  const def=rows.find(r=>r.ambassador_id===defaultId),own=rows.find(r=>r.ambassador_id===id);
  const chosen=own?.share_bps!=null?own:def;
  if(chosen?.share_bps==null)throw fail(409,'Chip commission configuration unavailable.');
  return {share_bps:Number(chosen.share_bps),rate_version:Number(chosen.version),rate_source:chosen.ambassador_id};
}

export async function rateSettings(db,req){
  await freshNetworkActor(db,req,true);
  const [rates]=await db.query('SELECT ambassador_id,share_bps,version FROM chip_commission_rates');
  const byId=new Map(rates.map(r=>[r.ambassador_id,r]));
  const members=(await list(db,'Ambassador')).filter(a=>!a.is_deleted&&!a.is_demo&&!a.demo_session_id);
  return {success:true,defaults:byId.get(defaultId),members:members.map(a=>({
    id:a.id,name:a.business_name||a.name||a.id,version:byId.get(a.id)?.version??0,share_bps:byId.get(a.id)?.share_bps??null
  }))};
}

export async function saveRate(db,req){
  await freshNetworkActor(db,req,true);
  const {ambassador_id:id,version,percent}=req.body||{};
  if(typeof id!=='string'||!id||id.length>100||!Number.isSafeInteger(version)||version<0||
     (percent===null&&id===defaultId))throw fail(400,'Select a valid Chip commission setting.');
  const bps=percent===null?null:decimalUnits(percent,2,10000,'Chip commission rate');
  if(id!==defaultId){
    const a=await get(db,'Ambassador',id,true);
    if(!a||a.id!==id||a.is_demo||a.is_deleted||a.demo_session_id)throw fail(409,'Select a live ambassador.');
  }
  const [[old]]=await db.query('SELECT version,share_bps FROM chip_commission_rates WHERE ambassador_id=? FOR UPDATE',[id]);
  if(Number(old?.version||0)!==version)throw fail(409,'This rate changed. Refresh before saving.');
  if(old)await db.query('UPDATE chip_commission_rates SET share_bps=?,version=version+1,changed_by=?,updated_at=UTC_TIMESTAMP(6) WHERE ambassador_id=?',[bps,req.user.id,id]);
  else await db.query('INSERT INTO chip_commission_rates(ambassador_id,share_bps,version,changed_by) VALUES (?,?,1,?)',[id,bps,req.user.id]);
  await audit(db,req,'chip.commission.rate','ChipCommissionRate',id,{previous_bps:old?.share_bps??null,share_bps:bps,version:version+1});
  return {success:true};
}

async function referringMember(db,q){
  const merchant=await get(db,'Merchant',q.merchant_id,true);
  if(!realMerchant(merchant)||merchant.id!==q.merchant_id||!q.user_id||merchant.user_id!==q.user_id)return null;
  const [refs]=await db.query("SELECT referrer_id,referrer_type,user_id FROM signup_referrals WHERE account_type='merchant_owner' AND account_id=? LIMIT 2",[merchant.id]);
  if(refs.length>1)return null;
  const members=await list(db,'Ambassador');
  const {id,conflict}=currentAmbassador(merchant,members);
  if(conflict||!id)return null;
  if(refs.length){
    if(refs[0].referrer_type!=='Ambassador'||refs[0].referrer_id!==id||refs[0].user_id!==merchant.user_id)return null;
  }else{
    // Legacy merchants require an actual administrator assignment, never a URL or display field alone.
    const [[event]]=await db.query("SELECT details FROM audit_logs WHERE action='merchant.ambassador.assigned' AND entity_name='Merchant' AND record_id=? ORDER BY created_at DESC LIMIT 1",[merchant.id]);
    const after=parse(event?.details).after;
    if(!after||after.ambassador_id!==id||after.version!==merchant.ambassador_assignment_version)return null;
  }
  const a=members.find(r=>r.id===id);
  if(!a?.user_id||a.user_id===merchant.user_id)return null;
  const [[user]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?',[a.user_id]);
  if(!user||!activeNetworkMember(a,{...user,profile:parse(user.profile)}))return null;
  const [[same]]=await db.query('SELECT COUNT(*) AS shared FROM (SELECT 1 FROM user_wallets WHERE user_id IN (?,?) GROUP BY BINARY wallet_address HAVING COUNT(DISTINCT user_id)>1) matched',[a.user_id,merchant.user_id]);
  return Number(same.shared)?null:a;
}

// Called inside the activation transaction after the finalized receipt matched.
export async function accrueChipCommission(db,req,q){
  if(!paidSubscription(q))return;
  const a=await referringMember(db,q);
  if(!a)return;
  const [rates]=await db.query("SELECT ambassador_id,share_bps,version FROM chip_commission_rates WHERE ambassador_id IN ('*',?) LOCK IN SHARE MODE",[a.id]);
  const rate=effectiveRate(rates,a.id),cents=chipCents(q.usd_amount,rate.share_bps);
  if(!cents)return;
  const hash=sha(q.signature);
  try{
    await db.query(`INSERT INTO chip_commission_earnings
      (purchase_id,receipt_hash,merchant_id,ambassador_id,owner_id,chip_id,chip_name,renewal,price_usd,share_bps,rate_version,rate_source,amount_cents)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,[q.id,hash,q.merchant_id,a.id,a.user_id,q.chip_id,String(q.name||q.chip_id).slice(0,190),!!q.renewal,q.usd_amount,rate.share_bps,rate.rate_version,rate.rate_source,cents]);
  }catch(e){
    if(e.code!=='ER_DUP_ENTRY')throw e;
    const [[existing]]=await db.query('SELECT purchase_id,receipt_hash FROM chip_commission_earnings WHERE purchase_id=? OR receipt_hash=? LIMIT 1 FOR UPDATE',[q.id,hash]);
    if(existing?.purchase_id===q.id&&existing.receipt_hash===hash)return;
    throw fail(409,'Duplicate Chip payment evidence requires review.');
  }
  await audit(db,req,'chip.commission.accrued','ChipPurchase',q.id,{ambassador_id:a.id,share_bps:rate.share_bps,amount_cents:cents});
}

export async function currentChipRate(db,id){
  const [rates]=await db.query("SELECT ambassador_id,share_bps,version FROM chip_commission_rates WHERE ambassador_id IN ('*',?)",[id]);
  return effectiveRate(rates,id).share_bps;
}

export async function chipEarnings(db,ambassadorId=null){
  const admin=ambassadorId===null;
  const [rows]=await db.query(`SELECT e.purchase_id,e.ambassador_id,e.chip_name,e.renewal,e.price_usd,e.share_bps,
    e.amount_cents,e.created_at,e.payout_id,p.status${admin?',e.merchant_id':''}
    FROM chip_commission_earnings e LEFT JOIN ambassador_usd_payouts p ON p.id=e.payout_id AND p.ambassador_id=e.ambassador_id
    ${admin?'':'WHERE e.ambassador_id=?'} ORDER BY (e.payout_id IS NULL) DESC,e.created_at DESC LIMIT 500`,admin?[]:[ambassadorId]);
  return rows;
}

async function validateEarning(db,e){
  const [[order]]=await db.query("SELECT record_json FROM chip_purchase_orders WHERE id=? AND merchant_id=? AND chip_id=? AND status='active' FOR UPDATE",[e.purchase_id,e.merchant_id,e.chip_id]);
  const q=parse(order?.record_json);
  if(!paidSubscription(q)||q.id!==e.purchase_id||q.chip_id!==e.chip_id||q.merchant_id!==e.merchant_id||
    sha(q.signature)!==e.receipt_hash||Number(e.price_usd)!==Number(q.usd_amount)||
    chipCents(q.usd_amount,Number(e.share_bps))!==Number(e.amount_cents)||Number(e.amount_cents)<=0)
    throw fail(409,'The verified subscription or commission changed. Reconcile the payment first.');
  const a=await referringMember(db,q);
  if(!a||a.id!==e.ambassador_id||a.user_id!==e.owner_id)throw fail(409,'Merchant attribution or ambassador ownership requires review.');
}

export async function reviewChipCommission(db,req){
  await freshNetworkActor(db,req,true);
  const {purchase_id,confirm_cents,funding_reference,earnings_verified,funding_verified}=req.body||{};
  if(typeof purchase_id!=='string'||!purchase_id||purchase_id.length>64||typeof funding_reference!=='string'||
     funding_reference.trim().length<3||funding_reference.length>160||/[\x00-\x1f]/.test(funding_reference)||
     earnings_verified!==true||funding_verified!==true)throw fail(400,'Confirm the subscription and funding reference.');
  const [[e]]=await db.query('SELECT * FROM chip_commission_earnings WHERE purchase_id=? FOR UPDATE',[purchase_id]);
  if(!e||e.purchase_id!==purchase_id||e.payout_id||confirm_cents!==Number(e.amount_cents))throw fail(409,'Refresh and review the unpaid Chip commission.');
  await validateEarning(db,e);
  const id=randomUUID();
  await db.query(`INSERT INTO ambassador_usd_payouts
    (id,ambassador_id,kind,source_key,source_reference,amount_cents,share_bps,terms_version,funding_reference,reviewed_by)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,[id,e.ambassador_id,'chip_commission',sha('chip:'+e.purchase_id),'Chip '+e.purchase_id,e.amount_cents,e.share_bps,e.rate_version,funding_reference.trim(),req.user.id]);
  const [linked]=await db.query('UPDATE chip_commission_earnings SET payout_id=? WHERE purchase_id=? AND payout_id IS NULL',[id,e.purchase_id]);
  if(linked.affectedRows!==1)throw fail(409,'This commission is already under review.');
  await audit(db,req,'chip.commission.reviewed','ChipPurchase',purchase_id,{payout_id:id,amount_cents:e.amount_cents});
  return {success:true,id};
}

export async function recheckChipCommission(db,p){
  if(p.kind!=='chip_commission')return;
  const [[e]]=await db.query('SELECT * FROM chip_commission_earnings WHERE payout_id=? FOR UPDATE',[p.id]);
  if(!e||e.ambassador_id!==p.ambassador_id||Number(e.amount_cents)!==Number(p.amount_cents)||
      p.source_key!==sha('chip:'+e.purchase_id)||p.currency!=='usd'||!p.reviewed_by||!p.funding_reference)
    throw fail(409,'The Chip earning requires reconciliation.');
  await validateEarning(db,e);
}
