import {createHash, randomUUID} from 'node:crypto';
import {merchantCurrency, orderCurrency, SUPPORTED_MERCHANT_CURRENCIES} from '../shared/currency.js';
import {compareDrawer} from '../shared/closeout-cash.mjs';
import {paymentTypes,legacyTypes,tender} from '../shared/closeout-methods.mjs';
import {audit, fail, get, parse, transaction} from './workflow-store.js';

export async function initializeCloseouts(db) {
  await db.query('CREATE TABLE IF NOT EXISTS merchant_daily_closeouts (' +
    'id CHAR(36) PRIMARY KEY, merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,' +
    'business_day DATE NOT NULL, revision INT UNSIGNED NOT NULL, closed_by CHAR(36) NOT NULL,' +
    'snapshot JSON NOT NULL, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),' +
    'UNIQUE KEY merchant_closeout_day (merchant_id,business_day,revision)' +
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
}

export function closeoutMerchant(req) {
  const u=req.user, profile=parse(u?.profile);
  const id=u?.merchant_id || profile.merchant_id || profile.merchantId;
  if (!u?.id || u.status!=='active' || !['merchant_owner','merchant_admin'].includes(u.role) ||
      u.is_impersonating || u.demo_session || profile.is_demo || profile.demo_session_id ||
      req.actor || req.merchantContext || req.merchantPreview || req.demoSession ||
      typeof id!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id) || id!==req.body?.merchant_id) {
    throw fail(403,'Sign in directly as the merchant owner or administrator to close the day.');
  }
  return id;
}

export function calendar(zone) {
  if (typeof zone!=='string' || !/^[A-Za-z0-9_+/-]{1,80}$/.test(zone)) throw fail(400,'Check the business time zone.');
  let formatter;
  try { formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}); }
  catch { throw fail(400,'Check the business time zone.'); }
  return timestamp=>{
    if (!timestamp) return null;
    const stamp=typeof timestamp==='string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(timestamp)
      ? timestamp.replace(' ','T')+'Z' : timestamp;
    const instant=new Date(stamp);
    return Number.isFinite(instant.getTime()) ? formatter.format(instant) : null;
  };
}

function cents(value) {
  if (typeof value!=='number' && !(typeof value==='string' && /^\d+(\.\d+)?$/.test(value))) return null;
  const raw=Number(value)*100, amount=Math.round(raw);
  return Number.isSafeInteger(amount) && raw>=0 && Math.abs(raw-amount)<0.00001 ? amount : null;
}
function allocate(o,total) {
  if (o.payment_method!=='split') {
    const provider=o.payment_provider || o.payment_details?.provider;
    const inferred=o.north_reference || o.stripe_payment_intent_id || ['north','stripe'].includes(provider) ? 'card':provider;
    let method=tender(o.payment_method||inferred);
    // Hosted checkout can record "card" while identifying the actual wallet provider separately.
    if (['card','online','other'].includes(method) && ['paypal','moonpay','solana'].includes(tender(provider)))method=tender(provider);
    if (method==='card') {
      const funding=tender(o.payment_details?.card_funding||o.payment_details?.funding||o.payment_details?.card_type);
      if (['credit_card','debit_card'].includes(funding))method=funding;
    }
    return [[method,total]];
  }
  const entries=Object.entries(o.payment_details?.split_payment||{}).map(([key,value])=>[tender(key),cents(value)]);
  if (entries.length<2 || entries.some(([key,value])=>value===null || key==='other') ||
      entries.reduce((sum,[,amount])=>sum+amount,0)!==total) return null;
  return entries;
}

const methods=Object.keys({...paymentTypes,...legacyTypes});
const returns=['refunded','partially_refunded','reversed'];
function simulated(o) {
  const details=o.payment_details||{};
  return o.is_demo || o.demo_session_id || o.demo_session || o.simulated || o.test_mode || o.sandbox ||
    details.simulated || details.demo || details.mock || details.sandbox || details.no_funds_moved ||
    o.payment_status==='simulated' || o.payment_provider==='north_sandbox' ||
    [o.environment,details.environment].some(env=>['sandbox','test','demo','devnet'].includes(String(env).toLowerCase()));
}
const paidState=o=>o.payment_status==='paid' || returns.includes(o.payment_status);
const bucket=()=>({sales:0,paid:0,refunds:0,returned:0});
function recordExcluded(s,key,o,currency) {
  const group=s.activity.excluded[key];
  group.count++;
  const amount=cents(o.total);
  if (amount==null || orderCurrency(o)!==currency) group.unknown++;
  else group.amount+=amount;
  if (key==='open') s.open++;
}

// Each channel has a separate ledger. Processor attempts never constitute sales.
export function summarizeDay(orders,{merchantId,day,zone,currency,demoSession=null,channel='pos'}) {
  const localDay=calendar(zone);
  const s={...bucket(),tax:0,tips:0,discounts:0,open:0,issues:0,
    tenders:Object.fromEntries(methods.map(key=>[key,0])),
    activity:{splits:0,splitPaid:0,reversals:0,reversed:0,surcharges:0,delivery:0,
      byMethod:Object.fromEntries(methods.map(key=>[key,bucket()])),
      excluded:Object.fromEntries(['open','void','cancelled','failed'].map(k=>[k,{count:0,amount:0,unknown:0}]))}};
  const a=s.activity;
  for (const o of orders) {
    if (o.merchant_id!==merchantId || ['preview','draft'].includes(o.status)) continue;
    if (demoSession) {
      if (o.is_demo!==true || o.demo_session_id!==demoSession || o.payment_status!=='simulated' ||
          !['completed','pending','confirmed','accepted','preparing','processing','ready','out_for_delivery'].includes(o.status)) continue;
    } else if (simulated(o)) continue;
    const state=o.payment_status;
    const returned=returns.includes(state);
    const excluded=['cancelled','canceled'].includes(o.status)?'cancelled':
      ['void','voided'].includes(o.status)?'void':
      ['failed','payment_failed'].includes(o.status)||state==='failed'?'failed':null;
    // A reversed North invoice is marked void but still has both a payment and a return.
    if (excluded && !returned) {
      if (localDay(o.voided_at||o.cancelled_at||o.canceled_at||o.failed_at||o.created_date)===day)
        recordExcluded(s,excluded,o,currency);
      continue;
    }
    if (!demoSession && !returned && state!=='paid') {
      if ((channel!=='pos'||['pending','processing','ready_for_payment','payment_in_progress','open','held','approval'].includes(o.status)) &&
          [undefined,null,'','pending','unpaid','processing'].includes(state) && localDay(o.created_date)===day)
        recordExcluded(s,'open',o,currency);
      continue;
    }
    const saleDay=localDay(o.paid_at || (channel==='pos' && (o.completed_at || o.created_date)));
    const refundDay=returned ? localDay(o.reversed_at || o.refunded_at) : null;
    if (!saleDay && localDay(o.created_date)===day) {s.issues++;continue;}
    if (saleDay!==day && refundDay!==day) continue;
    const amount=cents(o.total),parts=amount===null?null:allocate(o,amount);
    const tax=cents(o.tax_amount??0), tips=cents(o.tip_amount??0), discounts=cents(o.discount_amount??0);
    const surcharge=cents(o.surcharge_amount??0),delivery=cents(o.delivery_fee??0);
    const refund=returned?cents(o.refunded_amount??o.refund_amount??o.payment_details?.reversed_amount??(state==='partially_refunded'?null:o.total)):0;
    if (!saleDay || ((!demoSession || o.currency) && orderCurrency(o)!==currency) || !parts || [tax,tips,discounts,surcharge,delivery].includes(null) ||
        (returned && (!refundDay || refundDay<saleDay || !refund || refund>amount || (parts.length>1 && refund!==amount))) ||
        (!returned && (o.refunded_amount>0 || o.refund_amount>0 || ['refunded','reversed','partially_refunded'].includes(o.status)))) {
      s.issues++;
      continue;
    }
    if (saleDay===day && !(channel!=='pos' && o.omitSale)) {
      s.sales++; s.paid+=amount; s.tax+=tax; s.tips+=tips; s.discounts+=discounts;
      a.surcharges+=surcharge;a.delivery+=delivery;
      if (parts.length>1) {a.splits++;a.splitPaid+=amount;}
      for (const [key,value] of parts) {
        s.tenders[key]+=value;
        if (value || parts.length===1) {a.byMethod[key].sales++;a.byMethod[key].paid+=value;}
      }
    }
    if (refundDay===day && !(channel!=='pos' && o.omitReturn)) {
      s.refunds++; s.returned+=refund;
      if (state==='reversed') {a.reversals++;a.reversed+=refund;}
      for (const [key,value] of parts) {
        const credited=parts.length===1?refund:value;
        s.tenders[key]-=credited;
        if (credited) {a.byMethod[key].refunds++;a.byMethod[key].returned+=credited;}
      }
    }
  }
  s.net=s.paid-s.returned;
  if (methods.reduce((sum,k)=>sum+a.byMethod[k].paid,0)!==s.paid ||
      methods.reduce((sum,k)=>sum+a.byMethod[k].returned,0)!==s.returned ||
      ![s.net,s.paid,s.returned,s.tax,s.tips,s.discounts,a.surcharges,a.delivery,
        ...Object.values(a.excluded).map(row=>row.amount),...Object.values(s.tenders)].every(Number.isSafeInteger) ||
      Object.values(s.tenders).reduce((a,b)=>a+b,0)!==s.net) throw fail(409,'Review the payment totals before closing.');
  return s;
}

const dayMs=86400000;
const isoDay=ms=>new Date(ms).toISOString().slice(0,10);
async function orderRows(db,merchantId,day,allChannels=false) {
  // The broad UTC window includes offsets on both timestamps and local DST boundaries.
  // Filter exact local dates after retrieval. No UI pagination or order count cap.
  const dates=['paid_at','completed_at','created_date','refunded_at','reversed_at','voided_at','cancelled_at','canceled_at','failed_at'];
  const start=isoDay(Date.parse(day)-2*dayMs), end=isoDay(Date.parse(day)+2*dayMs);
  const ranges=dates.map(key=>"LEFT(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$."+key+"')),10) BETWEEN ? AND ?");
  const entities=allChannels?"entity_name IN ('Order','OnlineOrder','Invoice')":"entity_name='Order'";
  const [rows]=await db.query("SELECT entity_name,id,JSON_REMOVE(record_json,'$.pay_token','$.items','$.customer_name','$.customer_phone','$.customer_email','$.delivery_address','$.notes') AS record_json FROM entity_records WHERE "+entities+" "+
    "AND BINARY JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND ("+ranges.join(' OR ')+')',
    [merchantId,...dates.flatMap(()=>[start,end])]);
  return rows.map(row=>({...parse(row.record_json),id:row.id,entity:row.entity_name}));
}

function references(o) {
  const refs=[];
  for (const [kind,id] of [[o.entity,o.id],['Order',o.order_id],['Order',o.pos_order_id],['OnlineOrder',o.online_order_id],
    ['Invoice',o.invoice_id],['payment',o.transaction_id],['payment',o.stripe_payment_intent_id],
    ['payment',o.north_reference],['payment',o.payment_details?.north_reference]]) {
    if (typeof id==='string' && id.trim()) refs.push(kind+':'+id);
  }
  return refs;
}

// Preserve POS as the source of drawer cash. Match linked copies separately for
// receipts and returns so a later online reversal can still appear on its own day.
export function merchantActivity(records,ctx) {
  const relevant=records.filter(o=>o.merchant_id===ctx.merchantId && !simulated(o) && !['draft','preview'].includes(o.status) &&
    !(o.entity==='Invoice' && o.invoice_type==='subscription_plan_change'));
  const localDay=calendar(ctx.zone), paid=new Set(), credited=new Set();
  const onlineIds=new Set(relevant.filter(o=>o.entity==='OnlineOrder').map(o=>o.id));
  const pos=relevant.filter(o=>o.entity==='Order' && (paidState(o)||!o.online_order_id||!onlineIds.has(o.online_order_id)));
  const totals=summarizeDay(pos,ctx);
  const mark=(refs,ids)=>{for(const id of refs)ids.add(id);};
  for(const o of pos) {
    if (!paidState(o) || (!returns.includes(o.payment_status) && ['void','voided','cancelled','canceled','failed','payment_failed'].includes(o.status)))continue;
    const refs=references(o);
    mark(refs,paid);
    if (returns.includes(o.payment_status) && localDay(o.reversed_at||o.refunded_at)===ctx.day) mark(refs,credited);
  }
  let linked=0;
  for(const entity of ['OnlineOrder','Invoice']) {
    const rows=[];
    const sorted=relevant.filter(o=>o.entity===entity).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    for(const original of sorted) {
      const o={...original,omitSale:false,omitReturn:false};
      if (entity==='Invoice') {
        o.total=o.amount;
        if (o.status==='paid' && !o.payment_status)o.payment_status='paid';
      }
      const refs=references(o);
      const duplicate=refs.some(id=>paid.has(id));
      if (!paidState(o)) {
        if (!duplicate)rows.push(o);
        continue;
      }
      o.omitSale=duplicate;
      o.omitReturn=refs.some(id=>credited.has(id));
      const saleToday=localDay(o.paid_at)===ctx.day;
      const returnToday=returns.includes(o.payment_status) && localDay(o.reversed_at||o.refunded_at)===ctx.day;
      if ((saleToday && o.omitSale)||(returnToday && o.omitReturn)) linked++;
      if (o.omitSale && (!returnToday || o.omitReturn))continue;
      if (o.paid_at)mark(refs,paid);
      if (returnToday)mark(refs,credited);
      rows.push(o);
    }
    totals[entity==='Invoice'?'invoices':'online']=summarizeDay(rows,{...ctx,channel:entity});
  }
  totals.linked=linked;
  const channels=[totals,totals.online,totals.invoices];
  for (const metric of [s=>s.paid,s=>s.returned,s=>s.tax,s=>s.tips,s=>s.discounts,s=>s.activity.surcharges,
        s=>s.activity.delivery,...Object.keys(totals.activity.excluded).map(k=>s=>s.activity.excluded[k].amount)]) {
    if (!Number.isSafeInteger(channels.reduce((sum,s)=>sum+metric(s),0)))throw fail(409,'Review the activity totals before closing.');
  }
  return totals;
}

const countKey=drawer=>JSON.stringify(drawer?.breakdown?.map(({kind,value,quantity})=>[kind,value,quantity])??null);

const fingerprint=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
function businessDay(zone,requested,now) {
  const today=calendar(zone)(now()),day=requested??today;
  if (typeof day!=='string' || !/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      isoDay(Date.parse(day))!==day || day>today) throw fail(400,'Choose today or an earlier business date.');
  return {day,today};
}

// GET only. Never grant the preview identity access to saved counts, notes or writes.
export async function previewCloseout(pool,req,now=()=>new Date()) {
  const {user,merchantContext:ctx,actor,query}=req;
  const id=query?.merchant_id;
  const impersonating=req.merchantPreview===true;
  const deny=()=>fail(403,'Open the matching merchant session to preview this closeout.');
  if (!user?.id || user.status!=='active' || typeof id!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
      req.method!=='GET' || Object.keys(query).some(k=>!['merchant_id','day','zone'].includes(k))) throw deny();
  if (impersonating) {
    if (user.role!=='merchant_admin' || !user.is_impersonating || !actor?.id || user.id!==actor.id ||
        !['super_admin','root_admin'].includes(actor.role) || !ctx?.session_id ||
        !['read_only','full'].includes(ctx.mode) || user.merchant_id!==id || ctx.merchant_id!==id) throw deny();
  } else {
    if (actor || ctx || user.is_impersonating || !['merchant_owner','merchant_admin'].includes(user.role) ||
        parse(user.profile).merchant_id!==id) throw deny();
  }
  return transaction(pool,async db=>{
    const merchant=await get(db,'Merchant',id);
    if (!merchant || merchant.id!==id || merchant.status!=='active' || merchant.is_deleted) throw deny();
    const demo=merchant.is_demo===true;
    if (impersonating ? ctx.is_demo!==demo : !demo) throw deny();
    const demoSession=demo ? (impersonating?ctx.session_id:'account-'+user.id) : null;
    let zone=parse(merchant.settings).timezone || merchant.timezone;
    if (!zone && !demo) {
      const [[first]]=await db.query("SELECT JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.zone')) AS zone FROM merchant_daily_closeouts WHERE merchant_id=? ORDER BY created_at LIMIT 1",[id]);
      zone=first?.zone;
    }
    zone=zone || query.zone || 'UTC';
    const {day,today}=businessDay(zone,query.day,now);
    const currency=merchantCurrency(merchant);
    if (!SUPPORTED_MERCHANT_CURRENCIES.includes(currency)) throw fail(409,'Check the merchant catalog currency.');
    const totals=summarizeDay(await orderRows(db,id,day),{merchantId:id,day,zone,currency,demoSession});
    return {day,today,zone,currency,totals,history:[],recent:[],merchant:merchant.business_name||merchant.display_name||'Merchant',
      mode:demo && (!impersonating || ctx.mode==='full')?'practice':'readOnly',demo};
  });
}

export async function dayCloseout(pool,req,now=()=>new Date()) {
  const id=closeoutMerchant(req),b=req.body;
  if (!['review','save'].includes(b.action)) throw fail(400,'Choose review or save.');
  const save=b.action==='save';
  return transaction(pool,async db=>{
    // Serialize new revisions without locking the register for the rest of the day.
    const merchant=await get(db,'Merchant',id,save);
    if (!merchant || merchant.id!==id || merchant.status!=='active' || merchant.is_demo || merchant.demo_session_id || merchant.is_deleted)
      throw fail(403,'Closeout requires an active merchant account.');
    const zoneSetting=parse(merchant.settings).timezone || merchant.timezone;
    const [recent]=await db.query('SELECT DATE_FORMAT(business_day,"%Y-%m-%d") AS day,MAX(revision) AS revision '+
      'FROM merchant_daily_closeouts WHERE merchant_id=? GROUP BY business_day ORDER BY business_day DESC LIMIT 7',[id]);
    let zone=zoneSetting;
    if (!zone) {
      const [[first]]=await db.query('SELECT snapshot FROM merchant_daily_closeouts WHERE merchant_id=? ORDER BY created_at LIMIT 1',[id]);
      zone=first ? parse(first.snapshot).zone : b.zone || 'UTC';
    }
    const {today,day}=businessDay(zone,b.day,now);
    const [versions]=await db.query('SELECT snapshot FROM merchant_daily_closeouts WHERE merchant_id=? AND business_day=? ORDER BY revision DESC',[id,day]);
    const history=versions.map(row=>parse(row.snapshot)),latest=history[0];
    zone=latest?.zone || zone;
    const currency=latest?.currency || merchantCurrency(merchant);
    if (!SUPPORTED_MERCHANT_CURRENCIES.includes(currency)) throw fail(409,'Check the merchant catalog currency.');
    const totals=merchantActivity(await orderRows(db,id,day,true),{merchantId:id,day,zone,currency});
    const ledger=fingerprint([id,day,zone,currency,totals]);
    const review=fingerprint([ledger,latest?.id??null]);
    const response={day,today,zone,currency,totals,history,recent,review,changed:!!latest&&latest.ledger!==ledger,
      merchant:merchant.business_name || merchant.display_name || 'Merchant',firstZone:!zoneSetting&&!recent.length};
    if (!save) return response;
    if (b.day!==day || b.review!==review) throw fail(409,'Activity or the saved closeout changed. Refresh and review the totals again.');
    if (totals.issues) throw fail(409,'Resolve flagged orders before saving this closeout.');
    const drawer=b.drawer===null?null:compareDrawer(totals.tenders.cash,b.drawer,currency);
    if ((!drawer && (b.drawer!==null || totals.tenders.cash!==0)) || (drawer && drawer.counted==null))
      throw fail(400,'Enter a valid opening amount, cash adjustments and counted cash.');
    const note=typeof b.note==='string'?b.note.trim():'';
    if (note.length>300) throw fail(400,'Keep the note within 300 characters.');
    if (latest && latest.ledger===ledger && latest.note===note && countKey(latest.drawer)===countKey(drawer) &&
        ['opening','added','removed','counted'].every(k=>latest.drawer?.[k]===drawer?.[k])) return response;
    const snapshot={id:randomUUID(),day,zone,currency,revision:(latest?.revision||0)+1,totals,ledger,
      drawer,note,closedAt:now().toISOString(),closedBy:req.user.name || 'Merchant administrator'};
    await db.query('INSERT INTO merchant_daily_closeouts (id,merchant_id,business_day,revision,closed_by,snapshot) VALUES (?,?,?,?,?,?)',
      [snapshot.id,id,day,snapshot.revision,req.user.id,JSON.stringify(snapshot)]);
    await audit(db,req,'merchant.closeout.saved','MerchantCloseout',snapshot.id,{merchant_id:id,day,revision:snapshot.revision});
    return {...response,history:[snapshot,...history],changed:false,firstZone:false,review:fingerprint([ledger,snapshot.id]),
      recent:[{day,revision:snapshot.revision},...recent.filter(r=>r.day!==day)].sort((a,b)=>b.day.localeCompare(a.day)).slice(0,7)};
  });
}
