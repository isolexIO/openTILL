import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';
const router = Router();
const adminRoles = new Set(['super_admin','root_admin','admin']);
router.get('/api/admin/stripe/webhook-events', requireAuth, async (req,res,next) => {
  if (!adminRoles.has(req.user?.role)) return res.status(403).json({error:'Admin access required'});
  const status = String(req.query.status || 'needs_review');
  if (!['received','processed','ignored','needs_review','all'].includes(status))
    return res.status(400).json({error:'Invalid status'});
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit,10) || 50,1),100);
  try {
    const [rows] = status === 'all'
      ? await pool.query(
        'SELECT event_id,event_type,connected_account,payment_intent_id,order_id,merchant_id,processing_status,attempts,last_error,received_at,processed_at FROM stripe_webhook_events ORDER BY received_at DESC LIMIT ?', [limit])
      : await pool.query(
        'SELECT event_id,event_type,connected_account,payment_intent_id,order_id,merchant_id,processing_status,attempts,last_error,received_at,processed_at FROM stripe_webhook_events WHERE processing_status=? ORDER BY received_at DESC LIMIT ?',
        [status,limit]);
    res.json({success:true,events:rows});
  } catch (err) { next(err); }
});
export default router;
