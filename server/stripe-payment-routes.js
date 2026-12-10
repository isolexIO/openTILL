import { Router } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
const adminRoles = new Set(['super_admin','root_admin','admin']);
const parse = value => {
  try { return typeof value === 'string' ? JSON.parse(value) : (value || {}); }
  catch { return {}; }
};
const error = (res, status, message) => res.status(status).json({ success:false, error:message });
const cents = value => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 0.000001
    ? Math.round(n * 100) : null;
};

// Creates or retrieves an existing intent. NEVER marks the order paid.
// Requires an explicitly configured Stripe account and platform secret.
router.post('/api/functions/createStripePaymentIntent', requireAuth, async (req, res, next) => {
  const orderId = String(req.body?.order_id || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(orderId)) return error(res,400,'Valid order_id required');
  // Batch 74C: merchant impersonation must never charge against a browser-supplied total.
  // Until authoritative catalog/open-item/tax/discount verification is implemented, fail closed.
  if (req.merchantPreview) {
    if (req.merchantContext?.mode !== 'full' || !req.actor || !req.merchantContext?.merchant_id)
      return error(res,403,'Full merchant session required');
    return error(res,409,'Merchant-session card payments are disabled until server-side pricing verification is configured');
  }
  if (!process.env.STRIPE_SECRET_KEY) return error(res,503,'Stripe is not configured');
  const profile = parse(req.user.profile);
  const ownMerchant = req.user.merchant_id || profile.merchant_id || profile.merchantId;
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      "SELECT record_json FROM entity_records WHERE entity_name='Order' AND id=? FOR UPDATE", [orderId]);
    if (!rows.length) { await conn.rollback(); return error(res,404,'Order not found'); }
    const order = parse(rows[0].record_json);
    const merchantId = String(order.merchant_id || '');
    if (!merchantId || (!adminRoles.has(req.user.role) && (
      String(ownMerchant || '') !== merchantId ||
      !['merchant_owner','merchant_admin','merchant_manager'].includes(req.user.role)
    ))) { await conn.rollback(); return error(res,403,'Merchant permission required'); }
    if (String(order.status) !== 'ready_for_payment') {
      await conn.rollback(); return error(res,409,'Order is not ready for payment');
    }
    const amount = cents(order.total);
    if (amount === null || amount < 50 || amount > 99999999) {
      await conn.rollback(); return error(res,400,'Invalid payment amount');
    }
    const [merchantRows] = await conn.query(
      "SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=?",
      [merchantId]);
    const merchant = merchantRows[0] ? parse(merchantRows[0].record_json) : null;
    // Account identifier must be provisioned by a trusted admin onboarding workflow.
    const account = String(merchant?.stripe_connected_account_id || '');
    if (!/^acct_[a-zA-Z0-9]+$/.test(account)) {
      await conn.rollback(); return error(res,503,'Merchant Stripe Connect account not configured');
    }
    const prior = order.stripe_payment || null;
    if (prior) {
      if (prior.amount !== amount || prior.account !== account) {
        await conn.rollback(); return error(res,409,'Existing payment intent has different pricing or account');
      }
      const paymentId = String(prior.id || '');
      if (!/^pi_[a-zA-Z0-9]+$/.test(paymentId)) {
        await conn.rollback(); return error(res,409,'Invalid existing payment reference');
      }
      const response = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Stripe-Account':account }
      });
      const payment = await response.json();
      await conn.rollback();
      if (!response.ok) return error(res,502,'Stripe could not retrieve the existing intent');
      return res.json({success:true, payment_intent_id:payment.id,
        client_secret:payment.client_secret, status:payment.status});
    }
    const idempotency = `opentill-${crypto.createHash('sha256').update(`${merchantId}:${orderId}:${amount}`).digest('hex')}`;
    const params = new URLSearchParams({
      amount:String(amount), currency:'usd',
      'metadata[order_id]':orderId, 'metadata[merchant_id]':merchantId,
      'automatic_payment_methods[enabled]':'true'
    });
    const response = await fetch('https://api.stripe.com/v1/payment_intents', {
      method:'POST',
      headers: {
        Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`,
        'Stripe-Account':account,
        'Idempotency-Key':idempotency,
        'Content-Type':'application/x-www-form-urlencoded'
      },
      body:params
    });
    const payment = await response.json();
    if (!response.ok || !/^pi_[a-zA-Z0-9]+$/.test(String(payment.id || ''))) {
      await conn.rollback();
      return error(res,502,'Stripe could not create a payment intent');
    }
    const updated = {...order, stripe_payment:{id:payment.id,account,amount},
      updated_date:new Date().toISOString()};
    await conn.query(
      "UPDATE entity_records SET record_json=?, updated_at=CURRENT_TIMESTAMP WHERE entity_name='Order' AND id=?",
      [JSON.stringify(updated),orderId]);
    await conn.query(
      "INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)",
      [req.user.id,'stripe_intent_created','Order',orderId,req.ip,JSON.stringify({payment_intent_id:payment.id,amount})]);
    await conn.commit();
    return res.json({success:true,payment_intent_id:payment.id,
      client_secret:payment.client_secret,status:payment.status});
  } catch (err) {
    if (conn) await conn.rollback().catch(()=>{});
    next(err);
  } finally { if (conn) conn.release(); }
});
export default router;
