import {recordNorthConsent} from './north-invoice-routes.js';
import {northStore} from './north-store.js';
import {nextBillingDate} from './north-channel-store.js';
import {cents} from './north-core.js';
import {Router} from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {get,put,transaction,audit,scope,text,fail,route,throttle} from './workflow-store.js';
import {createNorthSession,confirmNorthSession,northReadiness} from './north-payments.js';
import {assertHostedCheckoutChannel} from './hosted-checkout-channel.js';
const router=Router();
async function orderAccess(req,db){
 if(req.merchantPreview)throw fail(403,'Payments are unavailable in merchant preview');
 const merchantId=text(req.body?.merchantId||req.body?.merchant_id,100);scope(req,'merchant',merchantId);
 const merchant=await get(db,'Merchant',merchantId,true),order=await get(db,'Order',text(req.body?.orderId,100),true);
 if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
 if(!order||order.merchant_id!==merchantId)throw fail(404,'Order not found');
 return {merchant,order};
}
async function invoiceAccess(req,db){const invoice=await get(db,'Invoice',text(req.body?.invoice_id,100),true),t=text(req.body?.token,128);if(!invoice||typeof invoice.pay_token!=='string'||Buffer.byteLength(t)<32||Buffer.byteLength(t)!==Buffer.byteLength(invoice.pay_token)||!crypto.timingSafeEqual(Buffer.from(t),Buffer.from(invoice.pay_token)))throw fail(404,'Invoice not found');if(invoice.invoice_type==='subscription_plan_change')throw fail(409,'Platform subscriptions are payable only in DUC','DUC_SUBSCRIPTION_REQUIRED');return invoice;}
router.post('/api/functions/getNorthPaymentStatus',requireAuth,route(async req=>{const id=text(req.body?.merchant_id,100);scope(req,'merchant',id);return {success:true,...await northReadiness(id),merchant_session:req.merchantPreview?{mode:req.merchantContext?.mode,is_demo:req.merchantContext?.is_demo===true}:null,can_request_onboarding:(!req.merchantPreview||(req.northMerchantSessionAuthorized&&req.merchantContext?.mode==='full'&&!req.merchantContext?.is_demo))&&['root_admin','super_admin','merchant_owner','merchant_admin'].includes(req.user.role)};}));
router.post('/api/functions/createWalletCheckoutSession',requireAuth,throttle(10),route(req=>{
 if(req.merchantPreview)throw fail(403,'Payments are unavailable in merchant preview');
 scope(req,'merchant',text(req.body?.merchantId||req.body?.merchant_id,100));
 assertHostedCheckoutChannel('order');
}));
router.post('/api/functions/confirmNorthOrderPayment',requireAuth,throttle(20),route(req=>transaction(pool,async db=>{
 const {merchant,order}=await orderAccess(req,db);
 const verified=await confirmNorthSession({kind:'order',id:order.id,merchantId:merchant.id,amount:order.total,attemptId:text(req.body?.session_id,100)});
 if(verified.status==='paid'&&order.payment_status!=='paid'){
 if(order.status!=='ready_for_payment')throw fail(409,'Payment requires reconciliation because the order changed');
 await put(db,'Order',{...order,status:'completed',payment_status:'paid',payment_method:'card',payment_details:{provider:'north',north_session_id:verified.session_id,north_reference:verified.session_id},transaction_id:verified.session_id,paid_at:new Date().toISOString()},true);
 await audit(db,req,'north.order.payment.verified','Order',order.id,{session_id:verified.session_id,reference:verified.reference});}
 return {...verified,order_id:order.id};
})));
router.post('/api/functions/createInvoiceCheckoutSession',throttle(10),route(req=>transaction(pool,async db=>{
 const invoice=await invoiceAccess(req,db);if(invoice.status==='paid'||['cancelled','void','refunded'].includes(invoice.status)||invoice.valid_until&&Date.parse(invoice.valid_until)<Date.now())throw fail(409,'Invoice is no longer payable');
 if(String(invoice.currency||'USD').toUpperCase()!=='USD')throw fail(409,'Only USD invoices are supported');
 if(invoice.stripe_checkout_session_id)throw fail(409,'Resolve the previous invoice checkout before using North');
 const merchant=await get(db,'Merchant',invoice.merchant_id);if(!merchant||merchant.is_demo===true||merchant.status!=='active')throw fail(409,'An active live merchant is required');
 await recordNorthConsent(req,invoice);
 return createNorthSession({kind:'invoice',id:invoice.id,merchantId:invoice.merchant_id,amount:invoice.amount});
})));
router.post('/api/functions/confirmNorthInvoicePayment',throttle(20),route(req=>transaction(pool,async db=>{
 const invoice=await invoiceAccess(req,db);if(String(invoice.currency||'USD').toUpperCase()!=='USD')throw fail(409,'Unsupported invoice currency');
 const verified=await confirmNorthSession({kind:'invoice',id:invoice.id,merchantId:invoice.merchant_id,amount:invoice.amount,attemptId:text(req.body?.session_id,100)});
 if(verified.status==='paid'&&invoice.status!=='paid'){
 if(['cancelled','void','refunded'].includes(invoice.status))throw fail(409,'Payment requires invoice reconciliation');
 await put(db,'Invoice',{...invoice,status:'paid',paid_at:new Date().toISOString(),payment_provider:'north',north_reference:verified.session_id},true);
 const [[agreement]]=await db.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=? FOR UPDATE',[invoice.id]);
 if(agreement){
  if(agreement.merchant_id!==invoice.merchant_id||Number(agreement.amount_cents)!==cents(invoice.amount))throw fail(409,'Recurring invoice details changed; reconcile the payment.');
  if(agreement.state==='consented'&&agreement.consented_at&&/^[a-f0-9]{64}$/.test(agreement.terms_hash||'')){
   if(agreement.enrollment_method==='STORAGE')await db.query("UPDATE north_recurring_agreements SET state='awaiting_storage',source_attempt=?,next_due=NULL WHERE invoice_id=? AND merchant_id=? AND state='consented' AND consented_at IS NOT NULL",[verified.session_id,invoice.id,invoice.merchant_id]);
   else await db.query("UPDATE north_recurring_agreements SET state='active',source_attempt=?,next_due=? WHERE invoice_id=? AND merchant_id=? AND state='consented' AND consented_at IS NOT NULL",[verified.session_id,nextBillingDate(new Date().toISOString().slice(0,10),agreement.frequency),invoice.id,invoice.merchant_id]);
  }
 }
 await audit(db,req,'north.invoice.payment.verified','Invoice',invoice.id,{reference:verified.reference});}
 return {success:true,status:verified.status,session_id:verified.session_id,provider:'north'};
})));
// Historical Stripe confirmations, reconciliation and ambassador/builder Connect payouts remain intact.
const retired=new Set(['createMobileStripeCheckout','createStripePaymentIntent','createMerchantStripeConnect','getStripeDashboardLink','setupStripeTerminal','registerStripeReader','createTerminalConnectionToken','setupReaderDeposit','confirmReaderDeposit'].map(s=>s.toLowerCase()));
router.use('/api/functions',(req,res,next)=>{const name=req.path.replace(/^\/+|\/+$/g,'').toLowerCase();if(retired.has(name)||(name==='createstripeidentitysession'&&['merchant_owner','merchant_admin','merchant_manager'].includes(req.user?.role)))return res.status(410).json({success:false,provider:'north',code:'CARD_PROVIDER_CHANGED',error:'Card payments now use North. Platform subscriptions and payouts use DUC; North processing residuals are paid directly by North.'});next();});
export default router;
