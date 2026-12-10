import dotenv from 'dotenv';
import {safeOperationalError} from '../security-logging.js';
dotenv.config({path: process.env.OPENTILL_ENV_PATH || new URL('../../.env', import.meta.url)});
const {default:pool} = await import('../db.js');
const jobName = 'stripe_reconciliation';
const parse = value => {try{return typeof value==='string'?JSON.parse(value):value||{}}catch{return {}}};
const validId = /^pi_[A-Za-z0-9]+$/;
const validAccount = /^acct_[A-Za-z0-9]+$/;
const limit = Math.min(Math.max(Number.parseInt(process.env.STRIPE_RECONCILE_BATCH_SIZE||'25',10)||25,1),25);
const timeoutMs = 8000;
let connection;
let locked = false;
let failure = null;
try {
  if (true /* Stripe retired: never contact the provider */) {
    console.log('Stripe reconciliation retired; no provider requests are permitted.');
    process.exitCode=0;
  } else if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY not configured');
  } else {
    connection=await pool.getConnection();
    const [lockRows]=await connection.query("SELECT GET_LOCK('opentill_stripe_reconciliation',0) AS acquired");
    locked=Number(lockRows[0]?.acquired)===1;
    if (!locked) {
      console.log('Another reconciliation job is running. Exiting.');
    } else {
      const [states]=await connection.query('SELECT after_id FROM stripe_reconciliation_job_state WHERE job_name=?',[jobName]);
      const cursor=String(states[0]?.after_id||'');
      await connection.query('UPDATE stripe_reconciliation_job_state SET last_started_at=NOW(),last_error=NULL WHERE job_name=?',[jobName]);
      const [rows]=await connection.query(
        "SELECT id,record_json FROM entity_records WHERE entity_name='Order' AND id>? ORDER BY id LIMIT ?",
        [cursor,limit]);
      let checked=0, review=0;
      for(const row of rows){
        const order=parse(row.record_json);
        const ref=order.stripe_payment||{};
        if(!validId.test(String(ref.id||''))||!validAccount.test(String(ref.account||''))) continue;
        checked++;
        let stripeStatus=null;
        let reconciliationStatus='lookup_failed';
        let requiresReview=true;
        try {
          const controller=new AbortController();
          const timer=setTimeout(()=>controller.abort(),timeoutMs);
          let response;
          try {
            response=await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(ref.id)}`,{
              headers:{Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`,'Stripe-Account':ref.account},
              signal:controller.signal
            });
          } finally {clearTimeout(timer);}
          if(response.ok){
            const payment=await response.json();
            stripeStatus=String(payment.status||'');
            const amount=Math.round(Number(order.total)*100);
            const match=Number.isSafeInteger(amount)&&amount>0&&
              payment.id===ref.id&&payment.currency==='usd'&&
              payment.metadata?.order_id===row.id&&
              payment.metadata?.merchant_id===String(order.merchant_id||'')&&
              ref.amount===amount&&payment.amount===amount&&
              (payment.status!=='succeeded'||payment.amount_received===amount);
            reconciliationStatus=!match?'mismatch':
              payment.status==='succeeded'&&order.payment_status==='paid'?'matched_paid':
              payment.status==='succeeded'?'stripe_paid_local_pending':
              order.payment_status==='paid'?'local_paid_stripe_unconfirmed':'pending';
            requiresReview=!['matched_paid','pending'].includes(reconciliationStatus);
          }
        } catch(err) {
          console.error('Stripe lookup failed:',safeOperationalError(err));
        }
        if(requiresReview) review++;
        await connection.query(
          `INSERT INTO stripe_reconciliation_findings
           (order_id,merchant_id,payment_intent_id,reconciliation_status,stripe_status,local_payment_status,requires_review,resolved_at)
           VALUES (?,?,?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE reconciliation_status=VALUES(reconciliation_status),
           stripe_status=VALUES(stripe_status),local_payment_status=VALUES(local_payment_status),
           requires_review=VALUES(requires_review),last_checked_at=CURRENT_TIMESTAMP,
           resolved_at=IF(VALUES(requires_review)=0,CURRENT_TIMESTAMP,NULL)`,
          [row.id,String(order.merchant_id||''),ref.id,reconciliationStatus,stripeStatus,
            String(order.payment_status||'unpaid'),requiresReview?1:0,requiresReview?null:new Date()]);
      }
      const nextCursor=rows.length===limit?rows[rows.length-1].id:'';
      await connection.query(
        'UPDATE stripe_reconciliation_job_state SET after_id=?,last_completed_at=NOW(),last_checked=?,last_error=NULL WHERE job_name=?',
        [nextCursor,checked,jobName]);
      console.log(JSON.stringify({job:jobName,scanned:rows.length,checked,requires_review:review,next_cursor:nextCursor||null}));
    }
  }
} catch(err) {
  failure=err;
  console.error('Reconciliation job failed:',safeOperationalError(err));
  process.exitCode=1;
  if(connection&&locked){
    try{await connection.query('UPDATE stripe_reconciliation_job_state SET last_error=? WHERE job_name=?',
      [JSON.stringify(safeOperationalError(err)),jobName]);}catch{}
  }
} finally {
  if(connection){
    if(locked){try{await connection.query("SELECT RELEASE_LOCK('opentill_stripe_reconciliation')");}catch{}}
    connection.release();
  }
  await pool.end().catch(()=>{});
}
