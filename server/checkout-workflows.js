import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {stripe,returnUrl} from './stripe-setup-workflows.js';
import {invoiceCents} from './invoice-workflows.js';
import {assertHostedCheckoutChannel} from './hosted-checkout-channel.js';
import {get,put,transaction,audit,scope,text,fail,route,throttle} from './workflow-store.js';
const router=Router();
async function merchantFor(req,db,lock=true){const id=text(req.body?.merchantId||req.body?.merchant_id,100);scope(req,'merchant',id);const merchant=await get(db,'Merchant',id,lock);if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');return merchant;}
function accountFor(m){const id=m.stripe_connected_account_id;if(!/^acct_[A-Za-z0-9]+$/.test(id||''))throw fail(409,'Complete Stripe onboarding first');return id;}
function callback(url,values){const parsed=new URL(returnUrl(url));for(const[k,v]of Object.entries(values))parsed.searchParams.set(k,v);return parsed.href.replace(/%7BCHECKOUT_SESSION_ID%7D/g,'{CHECKOUT_SESSION_ID}');}
router.post('/api/functions/createWalletCheckoutSession',requireAuth,throttle(10),route(req=>{
 if(req.merchantPreview)throw fail(403,'Payments are unavailable in merchant preview');
 scope(req,'merchant',text(req.body?.merchantId||req.body?.merchant_id,100));
 assertHostedCheckoutChannel('order');
}));
router.post('/api/functions/confirmWalletCheckout',requireAuth,throttle(20),route(async req=>transaction(pool,async db=>{
 const merchant=await merchantFor(req,db),account=accountFor(merchant),id=text(req.body.sessionId,200);if(!/^cs_[A-Za-z0-9_]+$/.test(id))throw fail(400,'Valid checkout session required');
 const session=await stripe('checkout/sessions/'+id,{account}),order=await get(db,'Order',session.metadata?.order_id,true);
 if(!order||order.merchant_id!==merchant.id||session.metadata?.merchant_id!==merchant.id||order.wallet_checkout_session_id!==id||order.wallet_checkout_account!==account)throw fail(403,'Checkout does not belong to this order');
 if(session.payment_status!=='paid'||session.status!=='complete'||session.currency!=='usd'||session.amount_total!==invoiceCents(order.total))throw fail(409,'Stripe has not confirmed the full order payment');
 if(order.payment_status!=='paid'){await put(db,'Order',{...order,status:'completed',payment_status:'paid',payment_method:'card',payment_details:{stripe_session_id:id,stripe_payment_intent_id:session.payment_intent}},true);await audit(db,req,'order.wallet_checkout.confirmed','Order',order.id,{session_id:id});}
 return {success:true,order_id:order.id};
})));
router.post('/api/functions/setupReaderDeposit',requireAuth,throttle(5),route(async req=>transaction(pool,async db=>{
 const merchant=await merchantFor(req,db);accountFor(merchant);const current=merchant.settings?.reader_program||{};
 if(current.card_on_file===true)throw fail(409,'A reader-program card is already on file');
 if(current.setup_session_id){const old=await stripe('checkout/sessions/'+current.setup_session_id);if(old.status==='open')return {success:true,checkout_url:old.url};if(old.status==='complete')throw fail(409,'Confirm the existing card setup before retrying');}
 let customer=current.stripe_customer_id;if(!customer){const c=await stripe('customers',{method:'POST',key:'opentill-reader-customer-'+merchant.id,params:{name:merchant.business_name||merchant.id,'metadata[merchant_id]':merchant.id}});customer=c.id;}
 const attempt=Number(current.setup_attempt||0)+1;
 const session=await stripe('checkout/sessions',{method:'POST',key:'opentill-reader-setup-'+merchant.id+'-'+attempt,params:{mode:'setup',customer,'payment_method_types[0]':'card','setup_intent_data[metadata][merchant_id]':merchant.id,'metadata[merchant_id]':merchant.id,success_url:callback(req.body.return_url,{reader_deposit:'success',session_id:'{CHECKOUT_SESSION_ID}'}),cancel_url:callback(req.body.return_url,{reader_deposit:'cancelled'})}});
 await put(db,'Merchant',{...merchant,settings:{...merchant.settings,reader_program:{...current,stripe_customer_id:customer,setup_session_id:session.id,setup_attempt:attempt}}},true);return {success:true,checkout_url:session.url};
})));
router.post('/api/functions/confirmReaderDeposit',requireAuth,throttle(10),route(async req=>transaction(pool,async db=>{
 const merchant=await merchantFor(req,db),program=merchant.settings?.reader_program||{},id=text(req.body.session_id,200);
 if(id!==program.setup_session_id)throw fail(403,'Card setup does not belong to this merchant');
 const session=await stripe('checkout/sessions/'+id);
 if(session.mode!=='setup'||session.status!=='complete'||session.metadata?.merchant_id!==merchant.id||session.customer!==program.stripe_customer_id||!session.setup_intent)throw fail(409,'Stripe has not completed this card setup');
 const setup=await stripe('setup_intents/'+session.setup_intent);if(setup.status!=='succeeded'||setup.metadata?.merchant_id!==merchant.id)throw fail(409,'Card setup is not confirmed');
 const method=await stripe('payment_methods/'+setup.payment_method);if(method.customer!==program.stripe_customer_id||!method.card)throw fail(409,'Card ownership could not be confirmed');
 const reader={...program,card_on_file:true,card_last4:method.card.last4,card_brand:method.card.brand,payment_method_id:method.id,agreed_at:new Date().toISOString(),card_saved_at:new Date().toISOString(),status:'card_saved'};
 await put(db,'Merchant',{...merchant,settings:{...merchant.settings,reader_program:reader}},true);await audit(db,req,'reader.card_setup.confirmed','Merchant',merchant.id,{session_id:id});return {success:true,card_last4:method.card.last4};
})));
export default router;
