import siteRoutes from './site-commerce-routes.js';
import {startCommerceSignup} from './moonpay-commerce-signup.js';
import {Router} from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {get,list,put,transaction,text,fail,route,throttle,audit} from './workflow-store.js';
import {pricePayPalOnline as priceMoonPayCommerceOnline} from './paypal-pricing.js';
import {requireMoonPayCommerceConfig} from './moonpay-commerce-config.js';
import {createMoonPayCommerceCheckout,getMoonPayCommerceCheckout,getMoonPayCommerceReport,reconcileCommerceNotification} from './moonpay-commerce-payments.js';
import {assertLiveCommerceRequest,getMoonPayCommerceReadiness,getMoonPayCommerceConfiguration,saveMoonPayCommerceConfiguration,testMoonPayCommerceConfiguration} from './moonpay-commerce-config.js';
import {verifyCommerceWebhook} from './moonpay-commerce-api.js';
import {assertHostedCheckoutChannel} from './hosted-checkout-channel.js';
import {getMoonPayCommerceOnboarding,submitMoonPayCommerceOnboarding,getMoonPayCommerceOnboardingQueue,reviewMoonPayCommerceOnboarding} from './moonpay-commerce-onboarding.js';

const router=Router(),digest=value=>crypto.createHash('sha256').update(value).digest('hex');
router.use(siteRoutes);
function merchantActive(merchant){if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');}
async function liveConfig(configFor,id,db){const c=await configFor(id,{db});if(c.environment!=='live'||c.currency!=='USDC')throw fail(409,'Sandbox payments cannot settle live merchant orders');return c;}

export async function createMoonPayCommercePOSOrder(req){
 assertLiveCommerceRequest(req);assertHostedCheckoutChannel('order');
}

export async function createMoonPayCommerceOnlineOrder(req,{dbPool=pool,configFor=requireMoonPayCommerceConfig}={}){
 assertLiveCommerceRequest(req);const input=req.body?.order_data||{},key=text(req.body?.checkout_key,64),id=text(input.merchant_id,100);
 if(!/^[a-f0-9]{64}$/.test(key))throw fail(400,'Valid checkout key required');
 const {order_number,...stable}=input,requestHash=digest(JSON.stringify(stable)),accessHash=digest(key);
 return transaction(dbPool,async db=>{
  const merchant=await get(db,'Merchant',id,true);merchantActive(merchant);await liveConfig(configFor,id,db);
  if(merchant.settings?.online_ordering?.enabled!==true)throw fail(409,'Online ordering is unavailable');
  const old=await get(db,'MoonPayCommerceOnlineAccess',accessHash,true);
  if(old){if(old.merchant_id!==id||old.request_hash!==requestHash)throw fail(409,'Checkout changed; restart with a fresh cart');const order=await get(db,'OnlineOrder',old.order_id);if(!order||order.merchant_id!==id)throw fail(409,'Checkout is unavailable');return {success:true,order};}
  if(input.payment_method!=='moonpay_commerce'||Number(input.discount_amount||0)!==0||input.payment_details?.reward_id)throw fail(409,'MoonPayCommerce online checkout requires catalog prices without reward discounts');
  if(!['pickup','delivery'].includes(input.fulfillment_type)||input.fulfillment_type==='delivery'&&merchant.settings.online_ordering.delivery_enabled!==true)throw fail(409,'Choose an available fulfillment option');
  if(!text(input.customer_name,160)||!text(input.customer_phone,60)||input.fulfillment_type==='delivery'&&!text(input.delivery_address,500))throw fail(400,'Customer and fulfillment details required');
  const products=(await list(db,'Product')).filter(p=>p.merchant_id===id),modifierGroups=(await list(db,'ModifierGroup')).filter(group=>group.merchant_id===id),priced=priceMoonPayCommerceOnline(input.items,products,merchant.settings,input.fulfillment_type,modifierGroups);
  if(!Number.isFinite(Number(input.total))||Math.abs(Number(input.total)-priced.total)>0.01)throw fail(409,'Catalog pricing changed. Refresh your cart');
  const order=await put(db,'OnlineOrder',{...priced,merchant_id:id,order_number:'ON-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),customer_name:text(input.customer_name,160),customer_phone:text(input.customer_phone,60),customer_email:text(input.customer_email,254),fulfillment_type:input.fulfillment_type,delivery_address:text(input.delivery_address,500),special_instructions:text(input.special_instructions,2000),requested_time:text(input.requested_time,100),status:'pending',payment_status:'unpaid',payment_method:'moonpay_commerce'});
  await put(db,'MoonPayCommerceOnlineAccess',{id:accessHash,merchant_id:id,order_id:order.id,request_hash:requestHash});
  await audit(db,req,'moonpay_commerce.online.checkout.created','OnlineOrder',order.id,{total:order.total});return {success:true,order};
 });
}
router.post('/api/functions/createMoonPayCommercePOSOrder',requireAuth,throttle(15),route(req=>createMoonPayCommercePOSOrder(req)));
router.post('/api/functions/createMoonPayCommerceOnlineOrder',throttle(15),route(req=>createMoonPayCommerceOnlineOrder(req)));
router.post('/api/functions/createMoonPayCommerceCheckout',throttle(30),route(req=>createMoonPayCommerceCheckout(req)));
router.post('/api/functions/getMoonPayCommerceCheckout',throttle(60),route(req=>getMoonPayCommerceCheckout(req)));

router.post('/api/functions/getMoonPayCommerceStatus',throttle(90),route(req=>getMoonPayCommerceReadiness(req.body?.merchant_id)));
router.post('/api/functions/getMoonPayCommerceConfiguration',requireAuth,route(req=>getMoonPayCommerceConfiguration(req)));
router.post('/api/functions/startMoonPayCommerceSignup',requireAuth,throttle(3,900000),
  (_req,res,next)=>{res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');next();},
  route(req=>startCommerceSignup(req)));
router.post('/api/functions/getMoonPayCommerceOnboarding',requireAuth,route(req=>getMoonPayCommerceOnboarding(req)));
router.post('/api/functions/submitMoonPayCommerceOnboarding',requireAuth,throttle(10),route(req=>submitMoonPayCommerceOnboarding(req)));
router.post('/api/functions/getMoonPayCommerceOnboardingQueue',requireAuth,throttle(30),route(req=>getMoonPayCommerceOnboardingQueue(req)));
router.post('/api/functions/reviewMoonPayCommerceOnboarding',requireAuth,throttle(15),route(req=>reviewMoonPayCommerceOnboarding(req)));
router.post('/api/functions/saveMoonPayCommerceConfiguration',requireAuth,throttle(15),route(req=>saveMoonPayCommerceConfiguration(req)));
router.post('/api/functions/testMoonPayCommerceConfiguration',requireAuth,throttle(5),route(req=>testMoonPayCommerceConfiguration(req)));
router.post('/api/functions/getMoonPayCommerceReport',requireAuth,throttle(30),route(req=>getMoonPayCommerceReport(req)));

// Mount this before express.json. Events are wake-up signals, never receipts.
export function createCommerceWebhook(options = {}) {
  return async function commerceWebhook(req, res) {
    if (!verifyCommerceWebhook(req.body, req.get?.('x-signature'), process.env.MOONPAY_COMMERCE_WEBHOOK_SECRET)) {
      return res.status(401).json({success:false,error:'Webhook signature invalid'});
    }
    let event;
    try { event = JSON.parse(req.body.toString('utf8')); }
    catch { return res.status(400).json({success:false,error:'Invalid notification'}); }
    try {
      await reconcileCommerceNotification(event, options);
      return res.status(200).json({success:true});
    } catch {
      return res.status(503).json({success:false,error:'Reconciliation temporarily unavailable'});
    }
  };
}
export const commerceWebhook = createCommerceWebhook();
export default router;
