import {Router} from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {stripe} from './stripe-setup-workflows.js';
import {get,list,put,transaction,audit,scope,parse,text,fields,fail,route,throttle,admins} from './workflow-store.js';
const router=Router();
export function invoiceCents(amount){const n=Number(amount);if(!Number.isFinite(n)||n<0.5||n>999999.99||Math.abs(n*100-Math.round(n*100))>0.00001)throw fail(409,'Invoice amount must be a valid positive currency amount');return Math.round(n*100);}
async function invoiceAccess(db,body,lock=false){
  const invoice=await get(db,'Invoice',text(body.invoice_id,100),lock),token=text(body.token,128);
  if(!invoice||typeof invoice.pay_token!=='string'||token.length<32||token.length!==invoice.pay_token.length||!crypto.timingSafeEqual(Buffer.from(token),Buffer.from(invoice.pay_token)))throw fail(404,'Invoice not found');
  return invoice;
}
router.post('/api/functions/generateSubscriptionInvoice',requireAuth,throttle(10),route(async req=>transaction(pool,async db=>{
  const b=req.body||{},merchant=await get(db,'Merchant',text(b.merchantId,100),true);if(!merchant)throw fail(404,'Merchant not found');
  if(req.merchantPreview)throw fail(403,'Subscription payments are unavailable in merchant sessions');
  if(merchant.is_demo===true||merchant.status!=='active')throw fail(409,'An active live merchant is required');
  if(['merchant_owner','merchant_admin'].includes(req.user.role))scope(req,'merchant',merchant.id);else if(!admins.has(req.user.role))scope(req,'dealer',merchant.dealer_id||merchant.ambassador_id);
  const plan=(await list(db,'SubscriptionPlan')).find(p=>p.plan_id===b.newPlan&&p.is_active!==false);if(!plan)throw fail(400,'Choose an active subscription plan');
  const price=Number(plan.price_monthly);invoiceCents(price);
  const invoice=await put(db,'Invoice',{merchant_id:merchant.id,invoice_number:'OT-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex').toUpperCase(),from_plan:merchant.subscription_plan||'free',to_plan:plan.plan_id,monthly_amount:price,amount:price,currency:'USD',payment_provider:'duc',status:'pending',customer_name:merchant.owner_name||merchant.business_name,customer_email:merchant.owner_email,notes:`Proposed subscription: ${plan.name}. Payable only in DUC to the configured openTILL vault. USD is the pricing reference; checkout locks a DUC quote using the latest available CoinGecko market price. Payment covers one month; renewals require a new payment approval.`,pay_token:crypto.randomBytes(32).toString('hex'),valid_until:new Date(Date.now()+7*86400000).toISOString(),invoice_type:'subscription_plan_change'});
  await audit(db,req,'subscription.invoice.created','Invoice',invoice.id,{merchant_id:merchant.id,plan_id:plan.plan_id,amount:price});return {success:true,invoice};
})));
router.post('/api/functions/createInvoiceCheckoutSession',route(async()=>{throw fail(410,'Merchant customer invoices use North; platform subscriptions use DUC');}));
router.post('/api/functions/confirmInvoicePayment',throttle(30),route(async req=>transaction(pool,async db=>{
  const invoice=await invoiceAccess(db,req.body||{},true),id=text(req.body.session_id,200);
  if(invoice.invoice_type==='subscription_plan_change')throw fail(409,'Platform subscriptions are payable only in DUC');
  if(!/^cs_[a-zA-Z0-9_]+$/.test(id)||id!==invoice.stripe_checkout_session_id)throw fail(400,'Invoice checkout reference does not match');
  const session=await stripe('checkout/sessions/'+id,{account:invoice.stripe_checkout_account||null});
  if(session.metadata?.invoice_id!==invoice.id||session.amount_total!==invoiceCents(invoice.amount)||session.currency!=='usd')throw fail(409,'Payment amount or invoice reference does not match');
  if(session.payment_status!=='paid'||session.status!=='complete')return {success:true,status:'pending'};
  if(invoice.status!=='paid'){
    await put(db,'Invoice',{...invoice,status:'paid',paid_at:new Date().toISOString(),stripe_payment_intent_id:session.payment_intent},true);
    await audit(db,req,'invoice.payment.verified','Invoice',invoice.id,{stripe_session:id,amount:session.amount_total});
  }
  return {success:true,status:'paid'};
})));
export default router;
