// Stripe Billing for opted-in openTILL support only. Never use a connected account.
import pool from './db.js';
import {merchantStripeRequest,stripeMerchantEnvironment} from './stripe-merchant-api.js';
import {audit,fail,get,list,put,transaction,scope,parse} from './workflow-store.js';
import {cardActor} from './card-gateways.js';
export const billingEvents=['invoice.paid','invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted'];
export const consentVersion='support-monthly-v1';
const api=(path,opts={})=>{
 if(stripeMerchantEnvironment()!=='live')throw mismatch();
 return merchantStripeRequest(path,{...opts,siteCheckoutVersion:true});
};
const mismatch=()=>fail(409,'The support billing record needs verification. Check the original invoice or contact support.');
const stripeId=id=>typeof id==='string'&&/^sub_[a-zA-Z0-9]{5,110}$/.test(id);
let schema;
export function ensureBilling(){
 return schema||=(async()=>{
  await pool.query("CREATE TABLE IF NOT EXISTS site_support_billing (attempt CHAR(36) PRIMARY KEY,merchant VARCHAR(100) UNIQUE,subscription VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,state VARCHAR(24) NOT NULL,checked BIGINT NOT NULL,record_json JSON NOT NULL,INDEX support_due (state,checked)) ENGINE=InnoDB");
  await pool.query("CREATE TABLE IF NOT EXISTS site_support_periods (invoice VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,attempt CHAR(36) NOT NULL,receipt VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,period_end BIGINT NOT NULL,amount INT NOT NULL,UNIQUE KEY support_period (attempt,period_end)) ENGINE=InnoDB");
 })().catch(e=>{schema=null;throw e;});
}
function owner(req,mid){
 const u=cardActor(req);
 if(!['merchant_owner','merchant_admin'].includes(u.role))throw fail(403,'Sign in as the merchant owner or administrator.');
 scope(req,'merchant',mid);
 return u;
}
export function checkConsent(req,merchant,invoice,cents){
 const u=owner(req,merchant.id);
 if(req.body.auto_renew!==true||req.body.consent_version!==consentVersion||req.body.consent_cents!==cents||
    invoice.merchant_id!==merchant.id||invoice.invoice_type!=='subscription_plan_change'||invoice.currency!=='USD'||
    Math.round(Number(invoice.amount)*100)!==cents||!Number.isSafeInteger(cents)||cents<50||merchant.is_demo||merchant.status!=='active')
   throw fail(409,'Review the current monthly amount and opt in before continuing.');
 if(Date.parse(merchant.subscription_next_due)>Date.now())throw fail(409,'Wait until your current paid period ends before starting monthly billing.');
 return {version:consentVersion,approved_by:u.id,approved_at:new Date().toISOString(),amount_cents:cents};
}
export async function checkBillingFree(db,mid){
 const [[busy]]=await db.query('SELECT attempt FROM site_support_billing WHERE merchant=? FOR UPDATE',[mid]);
 if(busy)throw fail(409,'Check your current monthly billing in Subscriptions before starting another support payment.');
}
export async function reserveBilling(db,req,merchant,invoice,a){
 await checkBillingFree(db,merchant.id);
 if(!a.recurring)return;
 if(a.kind!=='plan'||a.provider!=='stripe_site')throw mismatch();
 const cents=Math.round(Number(invoice.amount)*100),consent=checkConsent(req,merchant,invoice,cents);
 const plan=(await list(db,'SubscriptionPlan')).find(x=>x.plan_id===invoice.to_plan&&x.is_active===true);
 if(!plan||Number(plan.price_monthly)!==Number(invoice.amount))throw fail(409,'Review the currently published plan first.');
 const [other]=await db.query("SELECT id FROM entity_records WHERE entity_name='Invoice' AND id<>? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.invoice_type'))='subscription_plan_change' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.status'))='pending' AND (JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.site_attempt_id')) NOT IN ('null','') OR JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.duc_quote_reference')) NOT IN ('null','')) LIMIT 1",[invoice.id,merchant.id]);
 if(other.length)throw fail(409,'Resolve the outstanding support invoice before enabling automatic renewal.');
 const record={attempt:a.id,merchant:merchant.id,plan:invoice.to_plan,account:a.card_account,consent};
 await db.query("INSERT INTO site_support_billing(attempt,merchant,state,checked,record_json) VALUES (?,?,'starting',?,?)",[a.id,merchant.id,Date.now(),JSON.stringify(record)]);
 await audit(db,req,'site.commerce.support.consent','SiteSupportBilling',a.id,consent);
}
export async function expireBilling(db,a){
 const [res]=await db.query("UPDATE site_support_billing SET merchant=NULL,state='expired' WHERE attempt=? AND merchant=? AND state='starting'",[a.id,a.owner]);
 if(res.affectedRows!==1)throw mismatch();
}
export function verifyCycle(sub,b){
 const inv=sub.latest_invoice,pi=inv?.payment_intent,ch=pi?.latest_charge,line=inv?.lines?.data?.[0],item=sub.items?.data?.[0];
 const amount=b.consent.amount_cents;
 if(!stripeId(sub.id)||b.subscription&&sub.id!==b.subscription||sub.metadata?.opentill_site!==b.attempt||sub.metadata?.kind!=='plan'||sub.metadata?.consent_version!==consentVersion||
    sub.livemode!==true||sub.status!=='active'||sub.collection_method!=='charge_automatically'||sub.transfer_data||sub.on_behalf_of||
    sub.application_fee_percent||sub.pause_collection||sub.currency!=='usd'||!/^cus_[a-zA-Z0-9]+$/.test(sub.customer)||
    b.customer&&sub.customer!==b.customer||sub.items?.data?.length!==1||item.quantity!==1||
    item.price?.unit_amount!==amount||item.price.currency!=='usd'||item.price.recurring?.interval!=='month'||item.price.recurring.interval_count!==1||
    !Number.isSafeInteger(sub.current_period_end)||!Number.isSafeInteger(sub.current_period_start)||sub.current_period_start>=sub.current_period_end||
    !/^in_[a-zA-Z0-9]+$/.test(inv?.id)||inv.livemode!==true||inv.status!=='paid'||inv.paid!==true||inv.paid_out_of_band||
    !['subscription_create','subscription_cycle'].includes(inv.billing_reason)||inv.subscription!==sub.id||inv.customer!==sub.customer||
    inv.amount_paid!==amount||inv.amount_due!==amount||inv.total!==amount||inv.currency!=='usd'||inv.amount_remaining!==0||
    inv.lines?.has_more||inv.lines?.data?.length!==1||line.price?.id!==item.price.id||line.amount!==amount||
    line.period?.end!==sub.current_period_end||line.period?.start!==sub.current_period_start||
    !/^pi_[a-zA-Z0-9]{8,72}$/.test(pi?.id)||pi.livemode!==true||pi.status!=='succeeded'||pi.customer!==sub.customer||
    pi.currency!=='usd'||pi.amount!==amount||pi.amount_received!==amount||pi.transfer_data||pi.application_fee_amount||pi.on_behalf_of||
    !/^ch_[a-zA-Z0-9]+$/.test(ch?.id)||ch.payment_intent!==pi.id||ch.livemode!==true||ch.status!=='succeeded'||ch.payment_method_details?.type!=='card'||
    ch.amount!==amount||ch.amount_captured!==amount||ch.paid!==true||ch.captured!==true||ch.refunded!==false||ch.disputed!==false||
    ch.amount_refunded!==0||ch.currency!=='usd'||ch.transfer||ch.destination)throw mismatch();
 return {status:'paid',signature:'stripe:'+pi.id,charge:ch.id,cycle:{subscription:sub.id,customer:sub.customer,invoice:inv.id,
   start:sub.current_period_start,end:sub.current_period_end,cancel:!!sub.cancel_at_period_end}};
}
async function loadSub(id,send=api){
 if(!stripeId(id))throw mismatch();
 return send('subscriptions/'+id+'?expand%5B%5D=latest_invoice.payment_intent.latest_charge');
}
export async function inspectFirstCycle(a,s,send){
 if(s.status!=='complete'||s.payment_status!=='paid'||!stripeId(s.subscription))throw mismatch();
 const sub=await loadSub(s.subscription,send);
 if(s.subscription!==sub.id||s.customer!==sub.customer||s.invoice&&s.invoice!==sub.latest_invoice?.id||
    sub.latest_invoice?.billing_reason!=='subscription_create')throw mismatch();
 return verifyCycle(sub,{attempt:a.id,consent:{amount_cents:a.amount_cents}});
}
async function store(db,b,state){
 const [res]=await db.query('UPDATE site_support_billing SET merchant=?,subscription=?,state=?,checked=?,record_json=? WHERE attempt=?',
 [state==='ended'?null:b.merchant,b.subscription,state,Date.now(),JSON.stringify(b),b.attempt]);
 if(res.affectedRows!==1)throw mismatch();
}
async function recordCycle(db,b,receipt){
 const {cycle:c,signature}=receipt;
 if(b.end&&c.start<b.end||b.subscription&&c.subscription!==b.subscription)throw mismatch();
 await db.query('INSERT INTO site_support_periods(invoice,attempt,receipt,period_end,amount) VALUES (?,?,?,?,?)',
   [c.invoice,b.attempt,signature,c.end,b.consent.amount_cents]);
 Object.assign(b,c);
 await store(db,b,c.cancel?'ending':'active');
}
export async function attachBilling(db,a,receipt){
 const [[row]]=await db.query("SELECT record_json FROM site_support_billing WHERE merchant=? AND attempt=? AND state='starting' FOR UPDATE",[a.owner,a.id]);
 const b=parse(row?.record_json);
 if(!row||b.account!==a.card_account||b.plan!==a.terms.plan||b.consent.amount_cents!==a.amount_cents||!receipt.cycle)throw mismatch();
 await recordCycle(db,b,receipt);
}
export async function notifyBilling(e){
 if(!billingEvents.includes(e.type))return;
 const obj=e.data?.object,id=e.type.startsWith('invoice.')?obj?.subscription||obj?.parent?.subscription_details?.subscription:obj?.id;
 if(!stripeId(id))return;
 await ensureBilling();
 await pool.query('UPDATE site_support_billing SET checked=0 WHERE subscription=? AND merchant IS NOT NULL',[id]);
}
function checkIdentity(sub,b){
 if(sub.id!==b.subscription||sub.livemode!==true||sub.customer!==b.customer||sub.metadata?.opentill_site!==b.attempt||sub.metadata.kind!=='plan')throw mismatch();
}
const iso=sec=>new Date(sec*1000).toISOString();
export async function syncBilling(row,profile,send=api){
 const first=parse(row.record_json);
 if(!profile.ready||first.account!==profile.account||first.subscription!==row.subscription)throw mismatch();
 const sub=await loadSub(first.subscription,send);
 checkIdentity(sub,first);
 await transaction(pool,async db=>{
   const m=await get(db,'Merchant',first.merchant,true);
   const [[live]]=await db.query('SELECT * FROM site_support_billing WHERE attempt=? AND merchant=? FOR UPDATE',[first.attempt,first.merchant]);
   if(!live)return;
   const b=parse(live.record_json);
   checkIdentity(sub,b);
   if(!m||m.id!==b.merchant||m.subscription_plan!==b.plan||m.is_demo)throw mismatch();
   if(b.end!==first.end||b.cancel!==first.cancel)return;
   const ended=['canceled','incomplete_expired'].includes(sub.status);
   const due=Date.now()>=b.end*1000;
   const old=(await list(db,'Subscription')).find(s=>s.merchant_id===m.id);
   if(!old||old.support_attempt!==b.attempt)throw mismatch();
   if(sub.status==='active'&&sub.current_period_end>b.end){
     const r=verifyCycle(sub,b);
     if(sub.latest_invoice.billing_reason!=='subscription_cycle'||r.cycle.invoice===b.invoice)throw mismatch();
     await recordCycle(db,b,r);
     const end=iso(b.end);
     await put(db,'Merchant',{...m,subscription_status:'active',subscription_next_due:end},true);
     await put(db,'Subscription',{...old,status:'active',current_period_start:iso(b.start),current_period_end:end,next_billing_date:b.cancel?null:end,
       last_payment_date:new Date().toISOString(),last_payment_signature:r.signature,auto_renew:!b.cancel},true);
     await audit(db,{ip:null},'site.commerce.support.renewed','SiteSupportBilling',b.attempt,{amount_cents:b.consent.amount_cents,period_end:end});
     return;
   }
   const cancel=ended||!!sub.cancel_at_period_end;
   const state=ended&&due?'ended':cancel?'ending':sub.status==='active'?'active':'attention';
   b.cancel=cancel;
   await store(db,b,state);
   if(live.state!==state||old.auto_renew===cancel||due&&old.status==='active'){
     if(due&&old.status==='active')await put(db,'Merchant',{...m,subscription_status:'expired'},true);
     await put(db,'Subscription',{...old,auto_renew:!cancel,status:due?'expired':old.status,next_billing_date:cancel?null:iso(b.end)},true);
   }
 });
}
export async function pollBilling(profile){
 if(!profile.ready)return;
 await ensureBilling();
 const [rows]=await pool.query("SELECT * FROM site_support_billing WHERE merchant IS NOT NULL AND subscription IS NOT NULL AND checked<? ORDER BY checked LIMIT 12",[Date.now()-300000]);
 for(const row of rows){
   const [claim]=await pool.query('UPDATE site_support_billing SET checked=? WHERE attempt=? AND checked=?',[Date.now(),row.attempt,row.checked]);
   if(!claim.affectedRows)continue;
   try{await syncBilling(row,profile);}catch{
     await pool.query("UPDATE site_support_billing SET state='attention' WHERE attempt=? AND merchant IS NOT NULL",[row.attempt]);
   }
 }
}
export async function billingAction(req,profile,send=api){
 const user=cardActor(req),mid=user.merchant_id||parse(user.profile).merchant_id||parse(user.profile).merchantId;
 owner(req,mid);
 const m=await get(pool,'Merchant',mid);
 if(!m||m.is_demo)throw fail(403,'A live merchant account is required.');
 await ensureBilling();
 const [[row]]=await pool.query('SELECT * FROM site_support_billing WHERE merchant=?',[mid]);
 const b=parse(row?.record_json);
 if(req.body.action==='cancel'){
   if(!row||!stripeId(b.subscription)||b.merchant!==mid||!profile.ready||profile.account!==b.account||req.body.attempt!==b.attempt)throw mismatch();
   const sub=await loadSub(b.subscription,send);
   checkIdentity(sub,b);
   if(!sub.cancel_at_period_end&&sub.status!=='canceled'){
    const result=await send('subscriptions/'+b.subscription,{method:'POST',key:'support-stop-'+b.attempt,params:{cancel_at_period_end:'true'}});
    checkIdentity(result,b);
    if(!result.cancel_at_period_end)throw mismatch();
   }
   await pool.query("UPDATE site_support_billing SET state='ending',checked=0 WHERE attempt=? AND merchant=?",[b.attempt,mid]);
   await audit(pool,req,'site.commerce.support.cancel','SiteSupportBilling',b.attempt,{at_period_end:true});
   return {success:true,state:'ending',end:iso(b.end),amount_cents:b.consent.amount_cents};
 }
 if(req.body.action!=='status')throw fail(400,'Invalid billing operation.');
 if(row)return {success:true,state:row.state,attempt:b.attempt,plan:b.plan,end:b.end?iso(b.end):null,amount_cents:b.consent.amount_cents};
 return {success:true,state:'none',eligible:!!(profile.ready&&profile.enabled&&m.status==='active'&&!(Date.parse(m.subscription_next_due)>Date.now()))};
}
