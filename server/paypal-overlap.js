import pool from './db.js';
import {fail} from './workflow-store.js';

// Call while holding the ordinary target record lock; this query deliberately takes no second lock.
export async function assertNoActivePayPalPayment({kind,id,merchantId},db=pool){
 if(!['order','onlineorder','invoice'].includes(kind))throw fail(400,'Unsupported payment target');
 const [[attempt]]=await db.query("SELECT id,merchant_id,state FROM paypal_payment_attempts WHERE target_key=? AND state NOT IN ('cancelled','failed') LIMIT 1",[kind+':'+id]);
 if(attempt)throw fail(409,attempt.merchant_id!==merchantId?'Payment target requires reconciliation':'Resolve the existing PayPal checkout before choosing another payment method','PAYPAL_PAYMENT_PENDING');
}
