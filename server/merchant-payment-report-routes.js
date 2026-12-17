import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { dayCloseout, previewCloseout } from './merchant-closeout.js';
import { route, throttle } from './workflow-store.js';

const router = Router();
router.get('/api/merchant/closeout-preview',requireAuth,throttle(60),
  (_req,res,next)=>{res.set('Cache-Control','private, no-store');next();},
  route(req=>previewCloseout(pool,req)));
router.post('/api/functions/merchantDayCloseout', requireAuth, throttle(60),
  (_req,res,next)=>{res.set('Cache-Control','private, no-store');next();},
  route(req=>dayCloseout(pool,req)));
const admins = new Set(['super_admin','root_admin','admin']);
const merchantRoles = new Set(['merchant_owner','merchant_admin','merchant_manager']);
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : value || {}; } catch { return {}; } };
const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const fail = (res,status,message) => res.status(status).json({success:false,error:message});
function merchantAccess(req,merchantId) {
  if(admins.has(req.user?.role)) return true;
  const profile=parse(req.user?.profile);
  return merchantRoles.has(req.user?.role) &&
    String(req.user?.merchant_id || profile.merchant_id || profile.merchantId || '') === merchantId;
}
const safeOrder = (id,order) => ({
  order_id:id, merchant_id:order.merchant_id, created_date:order.created_date || null,
  status:order.status || null, payment_status:order.payment_status || 'unpaid',
  total:order.total ?? null, currency:'usd',
  stripe_payment_intent_id:order.stripe_payment?.id || null,
  stripe_account_id:order.stripe_payment?.account || null
});

// Read-only merchant payment history. Filtering happens in SQL before pagination,
// preventing orders from other merchants from leaking through the result window.
router.get('/api/merchant/payments', requireAuth, async(req,res,next) => {
  const merchantId=String(req.query.merchant_id || '');
  if(!idPattern.test(merchantId)) return fail(res,400,'Valid merchant_id required');
  if(!merchantAccess(req,merchantId)) return fail(res,403,'Merchant permission required');
  const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||25,1),100);
  const offset=Math.min(Math.max(Number.parseInt(req.query.offset,10)||0,0),100000);
  const status=String(req.query.payment_status||'all');
  if(!['all','paid','unpaid','pending','failed','refunded'].includes(status))
    return fail(res,400,'Unsupported payment status');
  try {
    const filter = "entity_name='Order' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.payment_details.provider')),'')<>'north'";
    const extra = status==='all' ? '' : " AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.payment_status'))=?";
    const params = status==='all' ? [merchantId] : [merchantId,status];
    const [counts]=await pool.query(`SELECT COUNT(*) AS total FROM entity_records WHERE ${filter}${extra}`,params);
    const [rows]=await pool.query(
      `SELECT id,record_json FROM entity_records WHERE ${filter}${extra} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params,limit,offset]);
    return res.json({success:true,merchant_id:merchantId,total:Number(counts[0]?.total||0),
      limit,offset,orders:rows.map(r=>safeOrder(r.id,parse(r.record_json)))});
  } catch(err){next(err);}
});

// A preview is not a refund. No Stripe API mutation, local status update, or
// funds movement is permitted through this endpoint.
router.get('/api/merchant/payments/:orderId/refund-preview',requireAuth,async(req,res,next)=>{
  const orderId=String(req.params.orderId||'');
  if(!idPattern.test(orderId)) return fail(res,400,'Invalid order ID');
  try {
    const [rows]=await pool.query(
      "SELECT record_json FROM entity_records WHERE entity_name='Order' AND id=? LIMIT 1",[orderId]);
    if(!rows.length) return fail(res,404,'Order not found');
    const order=parse(rows[0].record_json);
    const merchantId=String(order.merchant_id||'');
    if(!merchantAccess(req,merchantId)) return fail(res,403,'Merchant permission required');
    const ref=order.stripe_payment||{};
    const amount=Math.round(Number(order.total)*100);
    const eligibleForReview=order.payment_status==='paid' &&
      /^pi_[A-Za-z0-9]+$/.test(String(ref.id||'')) &&
      /^acct_[A-Za-z0-9]+$/.test(String(ref.account||'')) &&
      Number.isSafeInteger(amount) && amount>0 && ref.amount===amount;
    return res.json({success:true,order_id:orderId,merchant_id:merchantId,
      eligible_for_refund_review:eligibleForReview,
      max_amount_cents:eligibleForReview?amount:null,
      currency:'usd',refund_execution_enabled:false,
      message:'Preview only. Actual refund eligibility, charge balance and prior refunds must be verified with Stripe.'});
  }catch(err){next(err);}
});
export default router;
