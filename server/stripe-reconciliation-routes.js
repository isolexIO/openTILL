import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
const parse = x => { try { return typeof x === 'string' ? JSON.parse(x) : (x || {}); } catch { return {}; } };
const fail = (res, code, message) => res.status(code).json({ success:false, error:message });
const allowed = new Set(['merchant_owner','merchant_admin','merchant_manager']);
const elevated = new Set(['super_admin','root_admin','admin']);

router.post('/api/functions/reconcileStripePayment', requireAuth, async (req, res, next) => {
  const orderId = String(req.body?.order_id || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(orderId)) return fail(res,400,'Valid order_id required');
  if (!process.env.STRIPE_SECRET_KEY) return fail(res,503,'Stripe is not configured');
  try {
    const [rows] = await pool.query(
      "SELECT record_json FROM entity_records WHERE entity_name='Order' AND id=? LIMIT 1", [orderId]);
    if (!rows.length) return fail(res,404,'Order not found');
    const order = parse(rows[0].record_json);
    const profile = parse(req.user.profile);
    const ownMerchant = req.user.merchant_id || profile.merchant_id || profile.merchantId;
    if (!elevated.has(req.user.role) && (
      !allowed.has(req.user.role) || !ownMerchant ||
      String(ownMerchant) !== String(order.merchant_id || '')
    )) return fail(res,403,'Merchant permission required');
    const ref = order.stripe_payment || {};
    if (!/^pi_[a-zA-Z0-9]+$/.test(String(ref.id || '')) ||
        !/^acct_[a-zA-Z0-9]+$/.test(String(ref.account || '')))
      return fail(res,409,'No valid Stripe intent recorded for order');
    const response = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(ref.id)}`, {
      headers:{ Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Stripe-Account':ref.account }
    });
    if (!response.ok) return fail(res,502,'Stripe payment lookup failed');
    const payment = await response.json();
    const amount = Math.round(Number(order.total) * 100);
    const consistent = payment.id === ref.id &&
      payment.currency === 'usd' &&
      payment.metadata?.order_id === orderId &&
      payment.metadata?.merchant_id === String(order.merchant_id || '') &&
      Number.isSafeInteger(amount) && amount > 0 &&
      ref.amount === amount && payment.amount === amount &&
      (payment.status !== 'succeeded' || payment.amount_received === amount);
    const stripeSucceeded = payment.status === 'succeeded' && consistent;
    const localPaid = order.payment_status === 'paid';
    const state = !consistent ? 'mismatch' :
      stripeSucceeded && localPaid ? 'matched_paid' :
      stripeSucceeded && !localPaid ? 'stripe_paid_local_pending' :
      !stripeSucceeded && localPaid ? 'local_paid_stripe_unconfirmed' : 'pending';
    // Diagnostic endpoint: NEVER changes the order or retries a charge.
    return res.json({success:true,order_id:orderId, payment_intent_id:ref.id,
      stripe_status:payment.status, local_payment_status:order.payment_status || 'unpaid',
      reconciliation_status:state, requires_review:state === 'mismatch' ||
        state === 'stripe_paid_local_pending' || state === 'local_paid_stripe_unconfirmed'});
  } catch (err) { next(err); }
});
export default router;
