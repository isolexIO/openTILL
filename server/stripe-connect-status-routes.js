import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
const admins = new Set(['super_admin','root_admin','admin']);
const merchantRoles = new Set(['merchant_owner','merchant_admin','merchant_manager']);
const parse = x => { try { return typeof x === 'string' ? JSON.parse(x) : x || {}; } catch { return {}; } };
const accountPattern = /^acct_[A-Za-z0-9]+$/;

// Read-only Stripe Connect readiness check. Does not create accounts, initiate
// onboarding, update merchant configuration, or disclose bank/identity details.
router.get('/api/merchant/stripe-connect/status', requireAuth, async (req, res, next) => {
  const merchantId = String(req.query.merchant_id || '');
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(merchantId)) return res.status(400).json({error:'Valid merchant_id required'});
  const profile = parse(req.user?.profile);
  const ownMerchant = String(req.user?.merchant_id || profile.merchant_id || profile.merchantId || '');
  if (!admins.has(req.user?.role) && !(merchantRoles.has(req.user?.role) && ownMerchant === merchantId))
    return res.status(403).json({error:'Merchant permission required'});
  try {
    const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? LIMIT 1", [merchantId]);
    if (!rows.length) return res.status(404).json({error:'Merchant not found'});
    const merchant = parse(rows[0].record_json);
    const accountId = String(merchant.stripe_connected_account_id || '');
    if (!accountPattern.test(accountId)) return res.json({success:true,merchant_id:merchantId,configured:false,ready_for_payments:false,reason:'no_connected_account'});
    if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({error:'Stripe is not configured'});
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let response;
    try {
      response = await fetch(`https://api.stripe.com/v1/accounts/${encodeURIComponent(accountId)}`, {
        headers:{Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`},signal:controller.signal
      });
    } finally { clearTimeout(timer); }
    if (!response.ok) return res.status(502).json({error:'Stripe Connect account lookup failed'});
    const account = await response.json();
    if (account.id !== accountId) return res.status(502).json({error:'Stripe Connect account mismatch'});
    const chargesEnabled = account.charges_enabled === true;
    const payoutsEnabled = account.payouts_enabled === true;
    const detailsSubmitted = account.details_submitted === true;
    const currentlyDueCount = Array.isArray(account.requirements?.currently_due) ? account.requirements.currently_due.length : 0;
    const disabledReason = account.requirements?.disabled_reason || null;
    res.set('Cache-Control','no-store').json({
      success:true,merchant_id:merchantId,configured:true,connected_account_id:accountId,
      charges_enabled:chargesEnabled,payouts_enabled:payoutsEnabled,details_submitted:detailsSubmitted,
      requirements_due_count:currentlyDueCount,has_disabled_reason:!!disabledReason,
      ready_for_payments:chargesEnabled && detailsSubmitted && !disabledReason,
      checked_at:new Date().toISOString(),mode:process.env.STRIPE_SECRET_KEY.startsWith('sk_test_')?'test':'unverified_or_live'
    });
  } catch(err) { next(err); }
});
export default router;
