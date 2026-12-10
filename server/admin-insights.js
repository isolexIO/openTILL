import {PAYMENT_GATEWAYS} from '../shared/card-gateway-policy.js';

const error=(status,message)=>Object.assign(new Error(message),{status});
const parse=value=>{try{return typeof value==='string'?JSON.parse(value):value||{};}catch{return {};}};
const truthy=value=>value!==undefined&&value!==null&&value!==false&&value!==0&&value!==''&&value!=='false'&&value!=='0';
export function assertInsightsAdmin(req){
 if(!req?.user)throw error(401,'Sign-in required');
 // The legacy admin alias already has global read diagnostics. This endpoint
 // grants no financial, account or configuration mutations.
 if(!['super_admin','root_admin','admin'].includes(req.user.role)||req.user.status!=='active')throw error(403,'Active platform administrator required');
 const p=parse(req.user.profile);
 if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||truthy(req.is_impersonating)||truthy(req.demo_session)||
    [req.user,p].some(u=>['is_impersonating','demo_session','is_demo','demo_session_id'].some(k=>truthy(u[k]))))throw error(403,'Exit merchant preview and demo mode before viewing platform insights');
}

const j=(alias,path)=>`JSON_UNQUOTE(JSON_EXTRACT(${alias}.record_json,'$.${path}'))`;
const flag=(alias,path)=>`COALESCE(LOWER(${j(alias,path)}),'false') NOT IN ('true','1')`;
const absent=(alias,path)=>`COALESCE(${j(alias,path)},'') IN ('','null','false','0')`;
const notDemo=alias=>`${flag(alias,'is_demo')} AND ${absent(alias,'demo_session_id')}`;
const notDeleted=alias=>`${flag(alias,'is_deleted')} AND ${absent(alias,'deleted_at')} AND ${absent(alias,'deleted_date')}`;
const usable=alias=>`${notDemo(alias)} AND ${notDeleted(alias)} AND COALESCE(LOWER(${j(alias,'status')}),'') NOT IN ('inactive','deleted','archived','suspended','disabled')`;
const activeMerchant=alias=>`${usable(alias)} AND LOWER(${j(alias,'status')}) IN ('active','trial')`;
const merchantJoin=(record,merchant='m')=>`JOIN entity_records ${merchant} ON ${merchant}.entity_name='Merchant' AND ${merchant}.id=${j(record,'merchant_id')}`;
const count=value=>{if(value===null||value===undefined||value==='')return null;const n=Number(value);return Number.isSafeInteger(n)&&n>=0?n:null;};

// All queries aggregate at the database. There are no generic entity-list caps,
// raw customer records, credentials, provider calls or state-changing operations.
export const INSIGHTS_QUERIES={
 community:`SELECT e.entity_name,COUNT(*) AS total,
 SUM(CASE WHEN LOWER(${j('e','status')}) IN ('active','trial') THEN 1 ELSE 0 END) AS active,
 SUM(CASE WHEN LOWER(${j('e','status')})='verified' THEN 1 ELSE 0 END) AS verified,
 SUM(CASE WHEN LOWER(${j('e','status')})='pending' THEN 1 ELSE 0 END) AS pending
 FROM entity_records e WHERE e.entity_name IN ('Merchant','Ambassador','Builder','Customer') AND ${usable('e')}
 AND (e.entity_name<>'Customer' OR NOT EXISTS(SELECT 1 FROM entity_records m WHERE m.entity_name='Merchant' AND m.id=${j('e','merchant_id')} AND NOT (${notDemo('m')}))) GROUP BY e.entity_name`,
 subscriptions:`SELECT COUNT(*) AS total FROM entity_records e ${merchantJoin('e')} WHERE e.entity_name='Subscription' AND LOWER(${j('e','status')})='active' AND ${notDemo('e')} AND ${activeMerchant('m')}`,
 orders:`SELECT COUNT(*) AS total FROM entity_records e ${merchantJoin('e')} WHERE e.entity_name='Order' AND e.created_at>=? AND e.created_at<? AND ${j('e','payment_status')}='paid' AND ${notDemo('e')} AND ${notDeleted('e')} AND ${notDemo('m')}
 AND ${flag('e','payment_details.demo')} AND ${flag('e','payment_details.mock')} AND ${flag('e','payment_details.sandbox')} AND ${flag('e','payment_details.simulated')} AND ${flag('e','payment_details.no_funds_moved')} AND ${flag('e','test_mode')}
 AND COALESCE(LOWER(${j('e','payment_details.provider')}),'')<>'north_sandbox' AND COALESCE(LOWER(${j('e','payment_details.gateway')}),'')<>'demo'
 AND COALESCE(LOWER(${j('e','environment')}),'') NOT IN ('sandbox','test','demo') AND COALESCE(LOWER(${j('e','payment_details.environment')}),'') NOT IN ('sandbox','test','demo')`,
 support:`SELECT COUNT(*) AS open_count,SUM(CASE WHEN ${j('e','priority')} IN ('urgent','high') THEN 1 ELSE 0 END) AS urgent_count FROM entity_records e WHERE e.entity_name='SupportTicket' AND ${j('e','status')} IN ('open','in_progress','waiting_on_merchant') AND ${notDemo('e')}`,
 ads:"SELECT COUNT(*) AS total FROM ad_campaigns WHERE status='pending_review' AND payment_status='paid'",
 bonuses:"SELECT COUNT(*) AS total FROM signup_bonus_awards WHERE status='needs_review'",
 // These migrated tables use different utf8mb4 collations; compare identifiers
 // using the entity table's collation without changing stored data or indexes.
 payouts:`SELECT COUNT(*) AS total FROM ambassador_usd_payouts p LEFT JOIN entity_records a ON a.entity_name='Ambassador' AND a.id=p.ambassador_id COLLATE utf8mb4_unicode_ci WHERE p.status='usdc_needs_review' AND ${notDemo('a')}`,
 boarding:`SELECT b.environment,COUNT(*) AS total FROM north_boarding_applications b LEFT JOIN entity_records m ON m.entity_name='Merchant' AND m.id=b.merchant_id WHERE b.state IN ('blocked','validation_failed','create_uncertain','send_uncertain','validate_uncertain','submit_uncertain') AND b.environment IN ('production','sandbox') AND (b.environment='sandbox' OR ${notDemo('m')}) GROUP BY b.environment`,
 gateways:'SELECT provider,enabled FROM card_gateway_availability',
 account_activity:`SELECT COUNT(*) AS total FROM users u WHERE u.created_at>=? AND u.created_at<? AND u.role IN ('customer','ambassador','dealer_admin','builder','merchant_owner','merchant_admin') AND u.status='active' AND COALESCE(LOWER(JSON_UNQUOTE(JSON_EXTRACT(u.profile,'$.is_demo'))),'false') NOT IN ('true','1') AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(u.profile,'$.demo_session_id')),'') IN ('','null','false','0') AND NOT EXISTS(SELECT 1 FROM entity_records m WHERE m.entity_name='Merchant' AND m.id IN (JSON_UNQUOTE(JSON_EXTRACT(u.profile,'$.merchant_id')),JSON_UNQUOTE(JSON_EXTRACT(u.profile,'$.merchantId'))) AND NOT (${notDemo('m')}))`,
 merchant_activity:`SELECT COUNT(*) AS total FROM entity_records e WHERE e.entity_name='Merchant' AND e.created_at>=? AND e.created_at<? AND ${activeMerchant('e')}`,
};
Object.freeze(INSIGHTS_QUERIES);

export async function getSuperAdminInsights(req,{db,now=Date.now,clock=()=>performance.now()}={}){
 assertInsightsAdmin(req);
 const timestamp=typeof now==='function'?now():now;
 if(!Number.isFinite(timestamp))throw error(503,'Platform insights could not be checked');
 const end=new Date(timestamp),start=new Date(timestamp-7*86400000),unavailable=[];
 let database='unavailable',queryMs=null;
 try{const began=clock();await db.query({sql:'SELECT 1 AS reachable',timeout:8000});queryMs=Math.max(0,Math.round(clock()-began));database='reachable';}catch{unavailable.push('database');}
 const results={};
 await Promise.all(Object.entries(INSIGHTS_QUERIES).map(async([name,sql])=>{
  if(database!=='reachable'){unavailable.push(name);results[name]=null;return;}
  try{const [rows]=await db.query({sql,timeout:8000},['orders','account_activity','merchant_activity'].includes(name)?[start,end]:[]);results[name]=rows;}
  catch{unavailable.push(name);results[name]=null;}
 }));
 const total=name=>results[name]===null?null:count(results[name]?.[0]?.total??0);
 const community=name=>results.community===null?null:results.community.find(row=>row.entity_name===name)||{total:0,active:0,verified:0,pending:0};
 const m=community('Merchant'),a=community('Ambassador'),b=community('Builder'),c=community('Customer');
 const metric=(id,label,value,detail,targetTab)=>({id,label,value:count(value),detail,targetTab});
 const queue=(id,label,value,severity,detail,targetTab)=>({id,label,count:count(value),severity,detail,targetTab});
 const boarding=environment=>results.boarding===null?null:count(results.boarding.find(row=>row.environment===environment)?.total??0);
 const metrics=[
  metric('live_merchants','Live merchants',m?.active,'Active or trial merchant accounts; demo and disabled accounts excluded.','merchants'),
  metric('customer_accounts','Customer profiles',c?.total,'Non-demo customer directory accounts, including PIN signups and merchant-specific profiles.','customers'),
  metric('ambassadors','Active ambassadors',a?.active,'Active or trial ambassador accounts; demo accounts excluded.','dealers'),
  metric('builders','Verified builders',b?.verified,'Verified builder profiles; demo accounts excluded.','builders'),
  metric('active_subscriptions','Active subscription records',total('subscriptions'),'Records marked active for live active/trial merchants. This is not collected revenue.','subscriptions'),
  metric('paid_orders_7d','Paid POS orders · 7 days',total('orders'),'Paid POS orders created in the last seven days, including cash and online orders accepted into the POS. Demo/test orders excluded; this is not a settlement total.','reports'),
 ];
 const attention=[
  queue('support_urgent','High-priority support',results.support===null?null:results.support[0]?.urgent_count??0,'critical','Open, in-progress or waiting tickets marked high or urgent.','support'),
  queue('support_open','Unresolved support',results.support===null?null:results.support[0]?.open_count??0,'warning','Open, in-progress and waiting-on-merchant tickets; includes the high-priority count.','support'),
  queue('ads_review','Paid ads awaiting approval',total('ads'),'warning','Payment is recorded paid and campaign status is pending review.','ads'),
  queue('signup_bonus_review','Signup bonuses needing review',total('bonuses'),'critical','All award records explicitly marked needs_review, including missing or ineligible accounts. Review existing transfers before retrying.','signup-bonuses'),
  queue('usdc_payout_review','USDC payouts needing review',total('payouts'),'critical','Ambassador payouts explicitly marked usdc_needs_review; no transfer is initiated here.','dealers'),
  queue('builders_pending','Builder profiles awaiting review',b?.pending,'info','Builder profiles marked pending. Merchant signup has no separate pending queue.','builders'),
  queue('north_production','North boarding · production',boarding('production'),'warning','Blocked, validation-failed or uncertain application operations for non-demo merchants.','north-payments'),
  queue('north_sandbox','North boarding · sandbox',boarding('sandbox'),'info','Test applications needing review, kept separate from production.','north-payments'),
 ];
 const channelNames={terminal:'In person',terminal_and_online:'In person and online',online:'Online',wallet:'Wallet payments'};
 const gateways=PAYMENT_GATEWAYS.map(g=>{const row=results.gateways?.find(r=>r.provider===g.id);return {id:g.id,name:g.name,channel:channelNames[g.channel]||g.channel,enabled:results.gateways===null?null:row?[0,1].includes(Number(row.enabled))?Number(row.enabled)===1:null:false};});
 return {success:true,checked_at:end.toISOString(),period:{days:7,start:start.toISOString(),end:end.toISOString()},metrics,attention,gateways,
  health:{api:'responding',database,query_ms:queryMs},activity:{new_accounts_7d:total('account_activity'),new_merchants_7d:total('merchant_activity')},unavailable_sections:unavailable.sort()};
}
