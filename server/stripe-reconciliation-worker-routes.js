import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';

const router = Router();
const admins = new Set(['super_admin', 'root_admin', 'admin']);
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : value || {}; } catch { return {}; } };
const pattern = /^pi_[A-Za-z0-9]+$/;
const accountPattern = /^acct_[A-Za-z0-9]+$/;

// Read-only, bounded reconciliation. Never replays webhook events, captures money,
// changes payment state, or trusts Stripe metadata without checking stored references.
router.post('/api/admin/stripe/reconcile-batch', requireAuth, async (req, res, next) => {
  if (!admins.has(req.user?.role)) return res.status(403).json({error:'Platform administrator required'});
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({error:'Stripe is not configured'});
  const limit = Math.min(Math.max(Number.parseInt(req.body?.limit, 10) || 10, 1), 25);
  const after = String(req.body?.after_id || '');
  if (after && !/^[A-Za-z0-9_-]{1,100}$/.test(after)) return res.status(400).json({error:'Invalid cursor'});
  try {
    const [rows] = await pool.query(
      `SELECT id, record_json FROM entity_records WHERE entity_name='Order' AND id > ? ORDER BY id LIMIT ?`,
      [after, limit]
    );
    const results = [];
    for (const row of rows) {
      const order = parse(row.record_json);
      const ref = order.stripe_payment || {};
      if (!pattern.test(String(ref.id || '')) || !accountPattern.test(String(ref.account || ''))) continue;
      const item = {order_id:row.id, payment_intent_id:ref.id, local_payment_status:order.payment_status || 'unpaid'};
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        let response;
        try {
          response = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(ref.id)}`, {
            headers:{Authorization:`Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Stripe-Account':ref.account},
            signal:controller.signal
          });
        } finally { clearTimeout(timeout); }
        if (!response.ok) {
          item.reconciliation_status='lookup_failed'; item.requires_review=true;
        } else {
          const payment = await response.json();
          const amount = Math.round(Number(order.total) * 100);
          const match = Number.isSafeInteger(amount) && amount > 0 &&
            payment.id === ref.id && payment.currency === 'usd' &&
            payment.metadata?.order_id === row.id &&
            payment.metadata?.merchant_id === String(order.merchant_id || '') &&
            ref.amount === amount && payment.amount === amount &&
            (payment.status !== 'succeeded' || payment.amount_received === amount);
          item.stripe_status=payment.status;
          item.reconciliation_status=!match ? 'mismatch' :
            payment.status === 'succeeded' && order.payment_status === 'paid' ? 'matched_paid' :
            payment.status === 'succeeded' ? 'stripe_paid_local_pending' :
            order.payment_status === 'paid' ? 'local_paid_stripe_unconfirmed' : 'pending';
          item.requires_review=!['matched_paid','pending'].includes(item.reconciliation_status);
        }
      } catch {
        item.reconciliation_status='lookup_failed'; item.requires_review=true;
      }
      await pool.query(
        `INSERT INTO stripe_reconciliation_findings
         (order_id,merchant_id,payment_intent_id,reconciliation_status,stripe_status,local_payment_status,requires_review,resolved_at)
         VALUES (?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
           reconciliation_status=VALUES(reconciliation_status),
           stripe_status=VALUES(stripe_status),
           local_payment_status=VALUES(local_payment_status),
           requires_review=VALUES(requires_review),
           last_checked_at=CURRENT_TIMESTAMP,
           resolved_at=IF(VALUES(requires_review)=0,CURRENT_TIMESTAMP,NULL)`,
        [row.id,String(order.merchant_id || ''),ref.id,item.reconciliation_status,
         item.stripe_status || null,item.local_payment_status,item.requires_review ? 1 : 0,
         item.requires_review ? null : new Date()]
      );
      results.push(item);
    }
    return res.json({success:true,scanned:rows.length,checked:results.length,
      next_after_id:rows.length ? rows[rows.length-1].id : null,
      has_more:rows.length===limit, discrepancies:results.filter(x=>x.requires_review),results});
  } catch (err) { next(err); }
});
router.get('/api/admin/stripe/reconciliation-findings', requireAuth, async (req,res,next) => {
  if (!admins.has(req.user?.role)) return res.status(403).json({error:'Platform administrator required'});
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit,10) || 50,1),100);
  const includeResolved = req.query.include_resolved === 'true';
  try {
    const [rows] = includeResolved
      ? await pool.query('SELECT * FROM stripe_reconciliation_findings ORDER BY last_checked_at DESC LIMIT ?', [limit])
      : await pool.query('SELECT * FROM stripe_reconciliation_findings WHERE requires_review=1 ORDER BY last_checked_at DESC LIMIT ?', [limit]);
    return res.json({success:true,findings:rows});
  } catch (err) { next(err); }
});
// Paginated administrator investigation view. Never returns Stripe secrets.
router.get('/api/admin/stripe/reconciliation-dashboard', requireAuth, async (req,res,next) => {
  if (!admins.has(req.user?.role)) return res.status(403).json({error:'Platform administrator required'});
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit,10)||25,1),100);
  const offset = Math.min(Math.max(Number.parseInt(req.query.offset,10)||0,0),100000);
  const merchantId = String(req.query.merchant_id||'').trim();
  const status = String(req.query.status||'open');
  if (merchantId && !/^[A-Za-z0-9_-]{1,255}$/.test(merchantId)) return res.status(400).json({error:'Invalid merchant ID'});
  if (!['open','resolved','all'].includes(status)) return res.status(400).json({error:'Invalid status filter'});
  const where=[]; const params=[];
  if (merchantId) {where.push('merchant_id=?');params.push(merchantId);}
  if (status!=='all') where.push('requires_review=?'),params.push(status==='open'?1:0);
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
  try {
    const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM stripe_reconciliation_findings ${filter}`,params);
    const [rows] = await pool.query(
      `SELECT order_id,merchant_id,payment_intent_id,reconciliation_status,stripe_status,local_payment_status,requires_review,first_seen_at,last_checked_at,resolved_at
       FROM stripe_reconciliation_findings ${filter} ORDER BY last_checked_at DESC,order_id DESC LIMIT ? OFFSET ?`,
      [...params,limit,offset]);
    const [jobs] = await pool.query(
      `SELECT job_name,last_started_at,last_completed_at,last_error,last_checked FROM stripe_reconciliation_job_state WHERE job_name='stripe_reconciliation'`);
    return res.json({success:true,total:Number(countRows[0]?.total||0),limit,offset,findings:rows,job:jobs[0]||null});
  } catch(err) {next(err);}
});
export default router;
