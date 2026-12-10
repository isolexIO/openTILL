import {getCardGateways} from './card-gateways.js';
import {getPaymentAvailability} from './payment-availability.js';
import crypto from 'node:crypto';
import pool from './db.js';
import {northStore} from './north-store.js';
import {nextBillingDate} from './north-channel-store.js';
import {directNorthPayment} from './north-direct.js';
import {northStorageRecurringSource} from './north-storage.js';
import {get,put,transaction} from './workflow-store.js';
import {sendMail} from './communication-workflows.js';
import {recurringPaymentReceiptEmail} from '../shared/payment-email-branding.js';
let running=false;
export async function runNorthRecurring(){if(running)return;running=true;try{if((await getPaymentAvailability()).card!=='available'||!(await getCardGateways()).gateways.find(g=>g.id==='north')?.enabled){running=false;return;}}catch(e){running=false;throw e;}const lock=await pool.getConnection().catch(e=>{running=false;throw e;});let acquired=false;try{
 const [[l]]=await lock.query("SELECT GET_LOCK('opentill_north_recurring',0) AS ok");if(!l.ok)return;acquired=true;
 const [due]=await northStore.query("SELECT invoice_id FROM north_recurring_agreements WHERE state='active' AND next_due<=UTC_DATE() ORDER BY next_due LIMIT 20");
 for(const item of due){if((await getPaymentAvailability()).card!=='available'||!(await getCardGateways()).gateways.find(g=>g.id==='north')?.enabled)break;let claimed;try{
 claimed=await transaction(pool,async db=>{const [[a]]=await db.query("SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE",[item.invoice_id]);if(!a||a.state!=='active'||new Date(a.next_due).toISOString().slice(0,10)>new Date().toISOString().slice(0,10))return null;
 const first=await get(db,'Invoice',a.invoice_id);let source,sourceValid=false;
 if(a.enrollment_method==='STORAGE'){
  const [[stored]]=await db.query('SELECT * FROM north_storage_attempts WHERE id=?',[a.storage_attempt]);
  try{source=northStorageRecurringSource(stored,a,process.env.JWT_SECRET);sourceValid=true;}catch{sourceValid=false;}
 }else if(a.enrollment_method==null||a.enrollment_method==='SALE'){
  [[source]]=await db.query('SELECT * FROM north_payment_attempts WHERE id=?',[a.source_attempt]);
  const age=Date.now()-new Date(source?.created_at).getTime();
  sourceValid=!!source&&source.target_key==='invoice:'+a.invoice_id&&Number.isFinite(age)&&age>=0&&age<=330*86400000;
 }
 if(!a.consented_at||!first||first.merchant_id!==a.merchant_id||first.status!=='paid'||Math.round(Number(first.amount)*100)!==Number(a.amount_cents)||!sourceValid){await db.query("UPDATE north_recurring_agreements SET state='paused' WHERE invoice_id=?",[a.invoice_id]);return null;}
 const dueDate=new Date(a.next_due).toISOString().slice(0,10),cycleId=crypto.randomUUID();await db.query('INSERT INTO north_recurring_cycles (agreement_id,due_date,invoice_id) VALUES (?,?,?)',[a.invoice_id,dueDate,cycleId]);
 const invoice=await put(db,'Invoice',{id:cycleId,merchant_id:a.merchant_id,invoice_number:'AUTO-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),customer_name:first.customer_name,customer_email:first.customer_email,amount:Number(a.amount_cents)/100,currency:'USD',status:'pending',payment_provider:'north',recurring_agreement_id:a.invoice_id,pay_token:crypto.randomBytes(32).toString('hex')});
 await db.query("UPDATE north_recurring_agreements SET state='processing' WHERE invoice_id=?",[a.invoice_id]);return {a,source,invoice,dueDate};});
 if(!claimed)continue;const {a,source,invoice,dueDate}=claimed;
 const [[current]]=await northStore.query('SELECT state FROM north_recurring_agreements WHERE invoice_id=?',[a.invoice_id]);if(current?.state!=='processing')continue;
 const paid=await transaction(pool,async db=>{
  const target=await get(db,'Invoice',invoice.id,true);if(!target||target.merchant_id!==a.merchant_id||target.status!=='pending')throw new Error('Recurring invoice requires reconciliation');
  // Serialize the last consent/cancellation check with dispatch. Cancellation
  // that obtains this lock first prevents a charge; an in-flight cycle may end.
  const [[latest]]=await db.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE',[a.invoice_id]);
  if(!latest||latest.state!=='processing'||!latest.consented_at||latest.merchant_id!==a.merchant_id||latest.terms_hash!==a.terms_hash||Number(latest.amount_cents)!==Number(a.amount_cents)||latest.enrollment_method!==a.enrollment_method||latest.source_attempt!==a.source_attempt||latest.storage_attempt!==a.storage_attempt)throw new Error('Recurring authorization changed before dispatch');
  return directNorthPayment({id:target.id,merchantId:a.merchant_id,amount:target.amount,mode:'recurring',source});
 });
 await transaction(pool,async db=>{const currentInvoice=await get(db,'Invoice',invoice.id,true);if(paid.status==='paid')await put(db,'Invoice',{...currentInvoice,status:'paid',paid_at:new Date().toISOString(),north_reference:paid.session_id},true);else await put(db,'Invoice',{...currentInvoice,status:'payment_failed'},true);
 await db.query("UPDATE north_recurring_agreements SET next_due=?,state=IF(state='processing',?,state) WHERE invoice_id=?",[nextBillingDate(new Date().toISOString().slice(0,10),a.frequency),paid.status==='paid'?'active':'paused',a.invoice_id]);
 await db.query('INSERT INTO audit_logs (action,entity_name,record_id,details) VALUES (?,?,?,?)',['north.recurring.cycle.'+paid.status,'Invoice',invoice.id,JSON.stringify({agreement_id:a.invoice_id,amount:invoice.amount,attempt_id:paid.session_id})]);});
 if(paid.status==='paid'&&invoice.customer_email)try{await sendMail({to:invoice.customer_email,subject:'Receipt '+invoice.invoice_number,...recurringPaymentReceiptEmail({invoiceNumber:invoice.invoice_number,amountUsd:invoice.amount.toFixed(2)})});}catch{console.error('North recurring receipt delivery needs attention');}
 }catch{if(claimed)await northStore.query("UPDATE north_recurring_agreements SET state=IF(state='processing','paused',state) WHERE invoice_id=?",[claimed.a.invoice_id]);console.error('North recurring cycle requires reconciliation; automatic retries are disabled');}}
 }finally{if(acquired)await lock.query("SELECT RELEASE_LOCK('opentill_north_recurring')").catch(()=>{});lock.release();running=false;}}
export function startNorthRecurring(){const t=setInterval(()=>runNorthRecurring().catch(()=>console.error('North recurring worker unavailable')),60000);t.unref();}
