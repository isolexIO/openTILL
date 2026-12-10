import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';

const router=Router();
const admins=new Set(['super_admin','root_admin','admin']);
const roles=new Set(['merchant_owner','merchant_admin','merchant_manager']);
const parse=x=>{try{return typeof x==='string'?JSON.parse(x):x||{}}catch{return {}}};
router.get('/api/pos/orders/:orderId/payment-status',requireAuth,async(req,res,next)=>{
  const id=String(req.params.orderId||'');
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return res.status(400).json({error:'Invalid order ID'});
  try{
    const [rows]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Order' AND id=? LIMIT 1",[id]);
    if(!rows.length)return res.status(404).json({error:'Order not found'});
    const order=parse(rows[0].record_json);
    const profile=parse(req.user?.profile);
    const merchantId=String(order.merchant_id||'');
    const ownId=String(req.user?.merchant_id||profile.merchant_id||profile.merchantId||'');
    if(!admins.has(req.user?.role)&&!(roles.has(req.user?.role)&&merchantId&&ownId===merchantId))
      return res.status(403).json({error:'Merchant permission required'});
    const ref=order.stripe_payment||{};
    const result={
      success:true,order_id:id,merchant_id:merchantId,
      order_status:String(order.status||''),
      payment_status:String(order.payment_status||'unpaid'),
      payment_intent_id:/^pi_[A-Za-z0-9]+$/.test(String(ref.id||''))?ref.id:null,
      provider:order.payment_details?.provider || (ref.id ? 'stripe' : null),
      verification_source:order.payment_details?.provider==='north'?'north_server_verified_status':'local_webhook_state',
      stripe_live_check:false,
      safe_to_fulfill:order.payment_status==='paid'
    };
    // This endpoint NEVER promotes a local payment to paid based on a browser poll.
    res.set('Cache-Control','no-store').json(result);
  }catch(err){next(err);}
});
export default router;
