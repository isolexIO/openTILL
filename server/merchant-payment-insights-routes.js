import {analyzeCases} from './payment-case-analytics.js';
import crypto from 'node:crypto';
import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';

// Local ledger diagnostics only. No Stripe calls, state changes, or refunds.
const router=Router();
const elevated=new Set(['super_admin','root_admin','admin']);
const merchantRoles=new Set(['merchant_owner','merchant_admin','merchant_manager']);
const validId=/^[A-Za-z0-9_-]{1,100}$/;
const parse=value=>{try{return typeof value==='string'?JSON.parse(value):value||{}}catch{return {}}};
const fail=(res,code,message)=>res.status(code).json({success:false,error:message});
function access(req,id){
 const profile=parse(req.user?.profile);
 const owned=String(req.user?.merchant_id||profile.merchant_id||profile.merchantId||'');
 return elevated.has(req.user?.role)||(merchantRoles.has(req.user?.role)&&owned===id);
}
const where="entity_name='Order' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.payment_details.provider')),'')<>'north'";
const statusExpr="COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.payment_status')),''),'unpaid')";
const totalExpr="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.total'))";
const referenceExpr="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.stripe_payment.id'))";
const accountExpr="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.stripe_payment.account'))";
const anomaly=`(${statusExpr}='paid' AND (${referenceExpr} IS NULL OR ${referenceExpr} NOT REGEXP '^pi_[A-Za-z0-9]+$' OR ${accountExpr} IS NULL OR ${accountExpr} NOT REGEXP '^acct_[A-Za-z0-9]+$'))`;
function validate(req,res){
 const id=String(req.query.merchant_id||'');
 if(!validId.test(id)){fail(res,400,'Valid merchant_id required');return null}
 if(!access(req,id)){fail(res,403,'Merchant permission required');return null}
 return id;
}
// Read-only deployment preflight for investigation persistence dependencies.
// Uses INFORMATION_SCHEMA, not mutation or production payment APIs.
router.get('/api/admin/payment-insights/readiness',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 try{
  const [rows]=await pool.query(`SELECT TABLE_NAME,COLUMN_NAME
   FROM INFORMATION_SCHEMA.COLUMNS
   WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('entity_records','audit_logs')`);
  const tables=new Map();
  for(const r of rows){
   const name=String(r.TABLE_NAME);
   if(!tables.has(name))tables.set(name,new Set());
   tables.get(name).add(String(r.COLUMN_NAME));
  }
  const required={
   entity_records:['entity_name','id','record_json','updated_at'],
   audit_logs:['user_id','action','entity_name','record_id','ip_address','details']
  };
  const missing=Object.fromEntries(Object.entries(required).map(([name,cols])=>
   [name,cols.filter(col=>!tables.get(name)?.has(col))]));
  const ready=Object.values(missing).every(cols=>cols.length===0);
  res.set('Cache-Control','no-store');
  return res.json({success:true,ready,checks:missing,
   note:'Schema-column preflight only. Does not prove indexes, column types, privileges, transactional writes, or successful audit insertion.'});
 }catch(e){next(e)}
});

// Admin-only audit verification for one merchant/order case.
// Returns counts only: never returns audit details, IPs or actor identifiers.
router.get('/api/admin/payment-insights/case-audit-check',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 const merchant=String(req.query.merchant_id||'');
 const order=String(req.query.order_id||'');
 if(!validId.test(merchant)||!validOrder.test(order))
  return fail(res,400,'Valid merchant_id and order_id required');
 const id=caseId(merchant,order);
 try{
  const [records]=await pool.query(
   "SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1",
   [caseEntity,id]);
  const record=records.length?parse(records[0].record_json):null;
  if(record&&(String(record.merchant_id)!==merchant||String(record.order_id)!==order))
   return fail(res,409,'Case identity mismatch');
  const [audit]=await pool.query(
   "SELECT COUNT(*) AS audit_count FROM audit_logs WHERE entity_name=? AND record_id=? AND action=?",
   [caseEntity,id,'payment_exception_review']);
  const noteCount=Array.isArray(record?.history)?record.history.length:0;
  const auditCount=Number(audit[0]?.audit_count||0);
  res.set('Cache-Control','no-store');
  return res.json({success:true,merchant_id:merchant,order_id:order,case_exists:!!record,
   note_count:noteCount,audit_count:auditCount,
   audit_matches_notes:!!record&&auditCount===noteCount,
   note:'Counts only. Historical imported cases or external audit events may not match.'});
 }catch(e){next(e)}
});

// Platform-admin diagnostic overview, aggregated by merchant. No customer data.
router.get('/api/admin/payment-insights/merchants',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 try{
  const merchantExpr="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))";
  const [rows]=await pool.query(
   `SELECT ${merchantExpr} AS merchant_id, COUNT(*) AS total_orders,
    SUM(CASE WHEN ${statusExpr}='paid' THEN 1 ELSE 0 END) AS paid_orders,
    SUM(CASE WHEN ${anomaly} THEN 1 ELSE 0 END) AS exception_count
    FROM entity_records WHERE entity_name='Order' AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.payment_details.provider')),'')<>'north'
    AND ${merchantExpr} REGEXP '^[A-Za-z0-9_-]{1,100}$'
    GROUP BY ${merchantExpr}
    ORDER BY exception_count DESC, total_orders DESC LIMIT 101`
  );
  if(rows.length>100)return fail(res,409,'Over 100 merchants; use a filtered admin report');
  res.set('Cache-Control','no-store');
  return res.json({success:true,source:'local_order_records',
   merchants:rows.map(r=>({merchant_id:String(r.merchant_id),total_orders:Number(r.total_orders),
    paid_orders:Number(r.paid_orders),exception_count:Number(r.exception_count)})),
   notes:'Local records only; not Stripe settlement or payout verification.'});
 }catch(e){next(e)}
});

router.get('/api/merchant/payment-insights/summary',requireAuth,async(req,res,next)=>{
 const id=validate(req,res);if(!id)return;
 try{
  const [rows]=await pool.query(`SELECT ${statusExpr} AS payment_status,COUNT(*) AS count FROM entity_records WHERE ${where} GROUP BY ${statusExpr}`,[id]);
  const [issues]=await pool.query(`SELECT COUNT(*) AS count FROM entity_records WHERE ${where} AND ${anomaly}`,[id]);
  const statuses=Object.fromEntries(rows.map(row=>[String(row.payment_status),Number(row.count)]));
  return res.json({success:true,merchant_id:id,source:'local_order_records',
   counts_by_status:statuses,total_orders:Object.values(statuses).reduce((a,b)=>a+b,0),
   paid_missing_valid_stripe_reference:Number(issues[0]?.count||0),
   notes:'Local ledger counts only. Stripe settlement and payout amounts are not verified.'});
 }catch(e){next(e)}
});
router.get('/api/merchant/payment-insights/exceptions',requireAuth,async(req,res,next)=>{
 const id=validate(req,res);if(!id)return;
 const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||25,1),100);
 const offset=Math.min(Math.max(Number.parseInt(req.query.offset,10)||0,0),100000);
 try{
  const [count]=await pool.query(`SELECT COUNT(*) AS count FROM entity_records WHERE ${where} AND ${anomaly}`,[id]);
  const [rows]=await pool.query(`SELECT id,record_json FROM entity_records WHERE ${where} AND ${anomaly} ORDER BY id DESC LIMIT ? OFFSET ?`,[id,limit,offset]);
  return res.json({success:true,merchant_id:id,total:Number(count[0]?.count||0),limit,offset,
   exceptions:rows.map(row=>{const order=parse(row.record_json);return {
    order_id:row.id,payment_status:order.payment_status||'unpaid',
    total:order.total??null,created_date:order.created_date||null,
    reason:'Local order marked paid without valid recorded Stripe intent/account identifiers'
   }})});
 }catch(e){next(e)}
});

// CSV export is deliberately capped and contains no payment credentials or PII.
// Spreadsheet-formula prefixes are neutralized even if an order ID is corrupted.
const csvCell=value=>{
 const text=String(value??'');
 const safe=/^[\s]*[=+@\-\t\r]/.test(text)?"'"+text:text;
 return '"'+safe.replace(/"/g,'""')+'"';
};
router.get('/api/merchant/payment-insights/exceptions.csv',requireAuth,async(req,res,next)=>{
 const id=validate(req,res);if(!id)return;
 try{
  const [rows]=await pool.query(
   `SELECT id,record_json FROM entity_records WHERE ${where} AND ${anomaly} ORDER BY id DESC LIMIT 1001`,[id]
  );
  if(rows.length>1000)return fail(res,409,'More than 1000 exceptions; narrow the dataset before exporting');
  const lines=[['order_id','payment_status','total','created_date','reason'].map(csvCell).join(',')];
  for(const row of rows){
   const order=parse(row.record_json);
   lines.push([row.id,order.payment_status||'unpaid',order.total??'',order.created_date||'',
    'Locally paid order missing valid Stripe identifiers'].map(csvCell).join(','));
  }
  res.set({'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="merchant-payment-exceptions.csv"',
   'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  return res.send('\uFEFF'+lines.join('\r\n')+'\r\n');
 }catch(e){next(e)}
});


// Exception investigation notes are operational metadata, never payment state.
const caseEntity='PaymentExceptionCase';
const caseId=(merchant,order)=>crypto.createHash('sha256').update(JSON.stringify([merchant,order])).digest('hex');
const validOrder=/^[A-Za-z0-9_-]{1,120}$/;
const caseStatuses=new Set(['open','investigating','resolved','dismissed']);
const assigneePattern=/^[A-Za-z0-9_.@-]{1,120}$/;
// Aggregate all case records, independently of the 200-row queue cap.
router.get('/api/admin/payment-insights/case-metrics',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 const merchant=String(req.query.merchant_id||'');
 if(merchant&&!validId.test(merchant))return fail(res,400,'Invalid merchant filter');
 const status="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.status'))";
 const updated="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.updated_at'))";
 const assigned="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.assigned_to'))";
 const filter="entity_name=?"+(merchant?" AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?":"");
 try{
  const [rows]=await pool.query(`SELECT
   COUNT(*) AS total,
   SUM(CASE WHEN ${status}='open' THEN 1 ELSE 0 END) AS open_count,
   SUM(CASE WHEN ${status}='investigating' THEN 1 ELSE 0 END) AS investigating_count,
   SUM(CASE WHEN ${status}='resolved' THEN 1 ELSE 0 END) AS resolved_count,
   SUM(CASE WHEN ${status}='dismissed' THEN 1 ELSE 0 END) AS dismissed_count,
   SUM(CASE WHEN (${assigned} IS NULL OR ${assigned}='') AND ${status} IN ('open','investigating') THEN 1 ELSE 0 END) AS unassigned_active,
   SUM(CASE WHEN ${status} IN ('open','investigating')
    AND STR_TO_DATE(${updated},'%Y-%m-%dT%H:%i:%s') < UTC_TIMESTAMP()-INTERVAL 48 HOUR
    THEN 1 ELSE 0 END) AS active_over_48h
   FROM entity_records WHERE ${filter}`,[caseEntity,...(merchant?[merchant]:[])]);
  const result=rows[0]||{};
  const metrics=Object.fromEntries(Object.entries(result).map(([k,v])=>[k,Number(v||0)]));
  res.set('Cache-Control','no-store');
  return res.json({success:true,source:'local_case_records',merchant_id:merchant||null,metrics,
   warning:'Age is calculated from last update, not first detection; metrics do not verify Stripe settlement.'});
 }catch(e){next(e)}
});


// Operational trend report: one row per calendar month and review status.
// Counts current case status by case creation month, NOT historical transitions.
router.get('/api/admin/payment-insights/case-trends',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 const merchant=String(req.query.merchant_id||'');
 if(merchant&&!validId.test(merchant))return fail(res,400,'Invalid merchant filter');
 const filter="entity_name=?"+(merchant?" AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?":"");
 const args=[caseEntity,...(merchant?[merchant]:[])];
 const created="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.created_at'))";
 const status="JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.status'))";
 try{
  const [rows]=await pool.query(`SELECT LEFT(${created},7) AS month, ${status} AS status,
   COUNT(*) AS case_count
   FROM entity_records WHERE ${filter}
   AND ${created} REGEXP '^[0-9]{4}-[0-9]{2}-'
   AND ${status} IN ('open','investigating','resolved','dismissed')
   GROUP BY LEFT(${created},7),${status}
   ORDER BY month DESC,status ASC LIMIT 241`,args);
  if(rows.length>240)return fail(res,409,'Trend report exceeds 240 month/status groups');
  res.set('Cache-Control','no-store');
  return res.json({success:true,merchant_id:merchant||null,source:'local_case_records',
   definition:'Case creation month grouped by CURRENT status; not a historical resolution timeline.',
   trends:rows.map(r=>({month:String(r.month),status:String(r.status),count:Number(r.case_count)}))});
 }catch(e){next(e)}
});
router.get('/api/admin/payment-insights/cases.csv',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 const merchant=String(req.query.merchant_id||'');
 const status=String(req.query.status||'all');
 if(merchant&&!validId.test(merchant))return fail(res,400,'Invalid merchant filter');
 if(status!=='all'&&!caseStatuses.has(status))return fail(res,400,'Invalid case status');
 const conditions=["entity_name=?"];const args=[caseEntity];
 if(merchant){conditions.push("JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?");args.push(merchant)}
 if(status!=='all'){conditions.push("JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.status'))=?");args.push(status)}
 try{
  const [rows]=await pool.query(`SELECT record_json FROM entity_records
   WHERE ${conditions.join(' AND ')} ORDER BY updated_at DESC LIMIT 1001`,args);
  if(rows.length>1000)return fail(res,409,'Over 1000 matching cases; narrow filters before exporting');
  const csvField=v=>{
   const raw=String(v??'');
   const safe=/^[\s]*[=+\-@]/.test(raw)?"'"+raw:raw;
   return '"'+safe.replace(/"/g,'""')+'"';
  };
  const cols=['merchant_id','order_id','status','assigned_to','created_at','updated_at','note_count'];
  const lines=[cols.map(csvField).join(',')];
  for(const row of rows){
   const c=parse(row.record_json);
   const fields=[c.merchant_id,c.order_id,c.status,c.assigned_to,c.created_at,c.updated_at,
    Array.isArray(c.history)?c.history.length:0];
   lines.push(fields.map(csvField).join(','));
  }
  res.set({'Cache-Control':'no-store','Content-Type':'text/csv; charset=utf-8',
   'Content-Disposition':'attachment; filename="opentill-investigations.csv"',
   'X-Content-Type-Options':'nosniff'});
  return res.send('\uFEFF'+lines.join('\r\n')+'\r\n');
 }catch(e){next(e)}
});

// Admin-only transition analytics derived from actual timestamped case notes.
// Fail closed on oversized data sets instead of silently reporting partial metrics.
router.get('/api/admin/payment-insights/case-lifecycle',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 const merchant=String(req.query.merchant_id||'');
 if(merchant&&!validId.test(merchant))return fail(res,400,'Invalid merchant filter');
 const filter="entity_name=?"+(merchant?" AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?":"");
 try{
  const [rows]=await pool.query(`SELECT record_json FROM entity_records WHERE ${filter} ORDER BY updated_at DESC LIMIT 1001`,
   [caseEntity,...(merchant?[merchant]:[])]);
  if(rows.length>1000)return fail(res,409,'Over 1000 cases; narrow merchant filter');
  res.set('Cache-Control','no-store');
  return res.json({success:true,source:'local_case_history',merchant_id:merchant||null,
   definition:'Transitions are status changes in timestamped notes; duration is from case creation to first resolved note for currently resolved cases.',
   analytics:analyzeCases(rows.map(r=>parse(r.record_json)))});
 }catch(e){next(e)}
});

// Admin-only case queue. Filter before limiting so merchants cannot see one another.
router.get('/api/admin/payment-insights/cases',requireAuth,async(req,res,next)=>{
 if(!elevated.has(req.user?.role))return fail(res,403,'Platform administrator required');
 const merchant=String(req.query.merchant_id||'');
 const status=String(req.query.status||'all');
 if(merchant&&!validId.test(merchant))return fail(res,400,'Invalid merchant filter');
 if(status!=='all'&&!caseStatuses.has(status))return fail(res,400,'Invalid case status');
 try{
  const filters=["entity_name=?"];const args=[caseEntity];
  if(merchant){filters.push("JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?");args.push(merchant)}
  if(status!=='all'){filters.push("JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.status'))=?");args.push(status)}
  const [rows]=await pool.query(
   `SELECT id,record_json FROM entity_records WHERE ${filters.join(' AND ')} ORDER BY updated_at DESC LIMIT 201`,args);
  if(rows.length>200)return fail(res,409,'More than 200 cases match; narrow filters');
  res.set('Cache-Control','no-store');
  return res.json({success:true,source:'local_case_records',
   cases:rows.map(r=>{const c=parse(r.record_json);return {
    id:r.id,merchant_id:c.merchant_id,order_id:c.order_id,status:c.status,
    assigned_to:c.assigned_to||null,updated_at:c.updated_at||null,note_count:Array.isArray(c.history)?c.history.length:0
   }})});
 }catch(e){next(e)}
});

router.get('/api/merchant/payment-insights/cases',requireAuth,async(req,res,next)=>{
 const merchant=validate(req,res);if(!merchant)return;
 try{
  const [rows]=await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? ORDER BY updated_at DESC LIMIT 201",[caseEntity,merchant]);
  if(rows.length>200)return fail(res,409,'Over 200 investigation cases; contact platform support');
  res.set('Cache-Control','no-store');
  return res.json({success:true,merchant_id:merchant,cases:rows.map(r=>parse(r.record_json))});
 }catch(e){next(e)}
});
router.post('/api/merchant/payment-insights/cases',requireAuth,async(req,res,next)=>{
 const merchant=String(req.body?.merchant_id||'');
 if(!validId.test(merchant))return fail(res,400,'Valid merchant_id required');
 if(!access(req,merchant))return fail(res,403,'Merchant permission required');
 const order=String(req.body?.order_id||'');
 const status=String(req.body?.status||'');
 const note=String(req.body?.note||'').trim();
 const wantsAssignment=Object.prototype.hasOwnProperty.call(req.body||{},'assigned_to');
 const assignee=wantsAssignment?String(req.body.assigned_to??'').trim():null;
 if(wantsAssignment&&!elevated.has(req.user?.role))return fail(res,403,'Only platform administrators may assign cases');
 if(wantsAssignment&&assignee&&!assigneePattern.test(assignee))return fail(res,400,'Invalid assignee identifier');
 if(!validOrder.test(order)||!caseStatuses.has(status)||!note||note.length>1000)
  return fail(res,400,'Valid order, review status and note (1-1000 chars) required');
 const id=caseId(merchant,order);
 let conn;
 try{
  conn=await pool.getConnection();
  await conn.beginTransaction();
  const [orders]=await conn.query(`SELECT id FROM entity_records WHERE ${where} AND id=? LIMIT 1 FOR UPDATE`,[merchant,order]);
  if(!orders.length){await conn.rollback();return fail(res,404,'Order not found for merchant')}
  const [existing]=await conn.query("SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE",[caseEntity,id]);
  const previous=existing.length?parse(existing[0].record_json):null;
  const history=Array.isArray(previous?.history)?previous.history:[];
  if(history.length>=100){await conn.rollback();return fail(res,409,'Case note limit reached')}
  const now=new Date().toISOString();
  const entry={status,note,at:now,by:String(req.user?.id||'unknown'),...(wantsAssignment?{assigned_to:assignee||null}:{})};
  const record={id,merchant_id:merchant,order_id:order,status,assigned_to:wantsAssignment?(assignee||null):(previous?.assigned_to||null),created_at:previous?.created_at||now,updated_at:now,
   history:[...history,entry]};
  if(existing.length)await conn.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?",[JSON.stringify(record),caseEntity,id]);
  else await conn.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)",[caseEntity,id,JSON.stringify(record)]);
  await conn.query("INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)",
   [req.user?.id||null,'payment_exception_review',caseEntity,id,req.ip,JSON.stringify({merchant_id:merchant,order_id:order,status,...(wantsAssignment?{assigned_to:assignee||null}:{})})]);
  await conn.commit();
  res.set('Cache-Control','no-store');
  return res.json({success:true,case:record});
 }catch(e){if(conn)await conn.rollback().catch(()=>{});next(e)}
 finally{conn?.release()}
});

export default router;
