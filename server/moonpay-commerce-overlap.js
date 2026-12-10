import pool from './db.js';
import {fail} from './workflow-store.js';

// Call under the existing order/invoice lock; never acquire a second target lock.
export async function assertNoActiveMoonPayCommercePayment({kind, id, merchantId}, db = pool) {
  if (!['order', 'onlineorder', 'invoice'].includes(kind)) throw fail(400, 'Unsupported payment target');
  const [[attempt]] = await db.query('SELECT id,merchant_id,state FROM moonpay_commerce_attempts WHERE target_key=? LIMIT 1', [kind + ':' + id]);
  if (attempt) throw fail(409, attempt.merchant_id === merchantId ? 'Reconcile the existing Commerce checkout before selecting another payment method.' : 'Payment target requires reconciliation.', 'COMMERCE_PAYMENT_PENDING');
}
