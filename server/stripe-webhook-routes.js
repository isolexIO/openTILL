import { Router, raw } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';

const router = Router();
const json = value => {
  try { return typeof value === 'string' ? JSON.parse(value) : (value || {}); }
  catch { return {}; }
};
const fail = (res, status, message) => res.status(status).json({ error: message });
function verify(body, header, secret) {
  const fields = String(header || '').split(',').map(x => x.trim().split('='));
  const timestamp = fields.find(([k]) => k === 't')?.[1];
  const signatures = fields.filter(([k]) => k === 'v1').map(([,v]) => v);
  if (!/^\d{10}$/.test(timestamp || '') || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const digest = crypto.createHmac('sha256', secret)
    .update(`${timestamp}.`).update(body).digest();
  return signatures.some(sig => /^[a-f0-9]{64}$/i.test(sig) &&
    crypto.timingSafeEqual(Buffer.from(sig,'hex'), digest));
}

router.post('/', raw({ type: 'application/json', limit: '512kb' }), async (req, res, next) => {
  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  if (!secret) return fail(res, 503, 'Stripe Connect webhook is not configured');
  if (!Buffer.isBuffer(req.body) || !verify(req.body, req.get('stripe-signature'), secret))
    return fail(res, 400, 'Invalid Stripe webhook signature');
  let event;
  try { event = JSON.parse(req.body.toString('utf8')); }
  catch { return fail(res, 400, 'Invalid webhook JSON'); }
  if (!/^evt_[A-Za-z0-9]+$/.test(String(event.id || ''))) return fail(res,400,'Invalid event ID');
  // Durable receipt is created only after signature verification. Missing table fails closed.
  try {
    await pool.query(
      `INSERT INTO stripe_webhook_events
       (event_id,event_type,connected_account,payment_intent_id,order_id,merchant_id,processing_status)
       VALUES (?,?,?,?,?,?,'received')
       ON DUPLICATE KEY UPDATE attempts=attempts+1`,
      [event.id, String(event.type || '').slice(0,100),
       String(event.account || '').slice(0,255) || null,
       String(event.data?.object?.id || '').slice(0,255) || null,
       String(event.data?.object?.metadata?.order_id || '').slice(0,100) || null,
       String(event.data?.object?.metadata?.merchant_id || '').slice(0,255) || null]
    );
    const [existing] = await pool.query(
      'SELECT processing_status FROM stripe_webhook_events WHERE event_id=?',[event.id]);
    if (existing[0]?.processing_status === 'processed' || existing[0]?.processing_status === 'ignored')
      return res.json({received:true,duplicate:true});
  } catch (err) { return next(err); }
  if (event.type !== 'payment_intent.succeeded') {
    await pool.query(
      "UPDATE stripe_webhook_events SET processing_status='ignored',processed_at=CURRENT_TIMESTAMP WHERE event_id=?",
      [event.id]);
    return res.json({ received:true, ignored:true });
  }
  const object = event.data?.object;
  const account = String(event.account || '');
  const id = String(object?.id || '');
  const orderId = String(object?.metadata?.order_id || '');
  const merchantId = String(object?.metadata?.merchant_id || '');
  if (!/^acct_[A-Za-z0-9]+$/.test(account) || !/^pi_[A-Za-z0-9]+$/.test(id) ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(orderId) || !merchantId) {
    return fail(res, 400, 'Incomplete Connect payment event');
  }
  if (!process.env.STRIPE_SECRET_KEY) return fail(res, 503, 'Stripe API is not configured');
  // Independently retrieve payment state; never trust event metadata alone.
  const check = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(id)}`, {
    headers: { Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Stripe-Account':account }
  }).catch(next);
  if (!check) return;
  if (!check.ok) return fail(res, 503, 'Unable to verify Stripe payment');
  const payment = await check.json();
  if (payment.status !== 'succeeded' || payment.currency !== 'usd' ||
      payment.metadata?.order_id !== orderId || payment.metadata?.merchant_id !== merchantId ||
      !Number.isSafeInteger(payment.amount_received) || payment.amount_received <= 0) {
    return fail(res, 409, 'Payment verification mismatch');
  }
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [eventRows] = await conn.query(
      'SELECT processing_status FROM stripe_webhook_events WHERE event_id=? FOR UPDATE', [event.id]);
    if (eventRows[0]?.processing_status === 'processed') {
      await conn.rollback(); return res.json({received:true,duplicate:true});
    }
    const [rows] = await conn.query(
      "SELECT record_json FROM entity_records WHERE entity_name='Order' AND id=? FOR UPDATE", [orderId]);
    if (!rows.length) { await conn.rollback(); return fail(res, 409, 'Order not found'); }
    const order = json(rows[0].record_json);
    const ref = order.stripe_payment || {};
    if (String(order.merchant_id) !== merchantId || ref.id !== id ||
        ref.account !== account || ref.amount !== payment.amount_received ||
        Math.round(Number(order.total) * 100) !== payment.amount_received) {
      await conn.rollback(); return fail(res, 409, 'Order payment reference mismatch');
    }
    if (order.payment_status === 'paid') {
      await conn.query(
        "UPDATE stripe_webhook_events SET processing_status='processed',processed_at=CURRENT_TIMESTAMP,last_error=NULL WHERE event_id=?",
        [event.id]);
      await conn.commit();
      return res.json({ received:true, duplicate:true });
    }
    if (order.payment_status === 'refunded' || order.payment_status === 'disputed') {
      await conn.rollback(); return fail(res, 409, 'Order requires manual reconciliation');
    }
    const updated = { ...order, payment_status:'paid', payment_method:'card',
      stripe_payment:{...ref, status:'succeeded', verified_at:new Date().toISOString()},
      paid_at:new Date().toISOString(), updated_date:new Date().toISOString() };
    await conn.query(
      "UPDATE entity_records SET record_json=?, updated_at=CURRENT_TIMESTAMP WHERE entity_name='Order' AND id=?",
      [JSON.stringify(updated), orderId]);
    await conn.query(
      "INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)",
      [null,'stripe_payment_verified','Order',orderId,req.ip,
        JSON.stringify({ event_id:event.id, payment_intent_id:id, merchant_id:merchantId, amount:payment.amount_received })]);
    await conn.query(
      "UPDATE stripe_webhook_events SET processing_status='processed',processed_at=CURRENT_TIMESTAMP,last_error=NULL WHERE event_id=?",
      [event.id]);
    await conn.commit();
    return res.json({ received:true, paid:true });
  } catch (err) {
    if (conn) await conn.rollback().catch(()=>{});
    next(err);
  } finally { if (conn) conn.release(); }
});
export default router;
