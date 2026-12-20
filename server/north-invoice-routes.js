import {PublicKey} from '@solana/web3.js';
import {requirePaymentAvailable} from './payment-availability.js';
import {requireNorthConfig} from './north-payments.js';
import {getPayPalReadiness} from './paypal-config.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';
import {getMoonPayCommerceReadiness,requireMoonPayCommerceConfig} from './moonpay-commerce-config.js';
import {Router} from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {northStore} from './north-store.js';
import {requireAuth} from './auth.js';
import {get,put,scope,text,fail,route,transaction,throttle,audit} from './workflow-store.js';
import {sendMail} from './communication-workflows.js';
import {paymentInvoiceEmail} from '../shared/payment-email-branding.js';
import {cents} from './north-core.js';
import {northServices} from './north-direct.js';
import {createNorthStorageSession,confirmNorthStorageSession} from './north-storage.js';
import {northStorageReadiness,requireNorthStorageConfig} from './north-storage-config.js';
import {merchantCurrency,orderCurrency,SUPPORTED_MERCHANT_CURRENCIES} from '../shared/currency.js';
import {createStripeMerchantService} from './stripe-merchant-payments.js';
import {stripeMerchantCountry} from '../shared/stripe-merchant-policy.js';
const router=Router(),digest=v=>crypto.createHash('sha256').update(v).digest('hex');
const stripeInvoices=createStripeMerchantService();
export function invoiceCurrencyForMerchant(merchant,requested){
 const currency=merchantCurrency(merchant);
 if(!SUPPORTED_MERCHANT_CURRENCIES.includes(currency))throw fail(409,'Confirm a supported catalog currency before creating invoices');
 if(requested!==undefined&&String(requested).toUpperCase()!==currency)throw fail(409,'Invoice currency must match the merchant catalog; prices are not converted');
 return currency;
}
export async function invoiceWithToken(db,body,lock=false){const i=await get(db,'Invoice',text(body?.invoice_id,100),lock),t=text(body?.token,128);if(!i||typeof i.pay_token!=='string'||Buffer.byteLength(t)<32||Buffer.byteLength(t)!==Buffer.byteLength(i.pay_token)||!crypto.timingSafeEqual(Buffer.from(t),Buffer.from(i.pay_token)))throw fail(404,'Invoice not found');return i;}
export async function recurringTerms(id){
 const [[a]]=await northStore.query('SELECT * FROM north_recurring_agreements WHERE invoice_id=?',[id]);
 if(!a)return null;
 const storage=a.enrollment_method==='STORAGE';let storageStatus=null,enrollmentAvailable=false;
 if(storage){
  const [[attempt]]=await northStore.query('SELECT state FROM north_storage_attempts WHERE invoice_id=? AND terms_hash=?',[id,a.terms_hash]);
  storageStatus=attempt?.state||'not_started';
  const services=await northServices(a.merchant_id);enrollmentAvailable=services.recurring_approved&&services.storage_approved&&(await northStorageReadiness(a.merchant_id)).storage_configuration_ready;
 }
 return {amount:Number(a.amount_cents)/100,frequency:a.frequency,terms_hash:a.terms_hash,state:a.state,enrollment_method:a.enrollment_method||'SALE',storage_required:storage,storage_status:storageStatus,enrollment_available:enrollmentAvailable,
  description:storage?`Authorize North to store your card for automatic payments of ${Number(a.amount_cents/100).toFixed(2)} USD every ${a.frequency==='weekly'?'week':'month'}. Pay this invoice first, then complete a separate $0.00 card verification. Automatic billing begins one billing period after that setup, until cancelled. No automatic retries after a decline. Cancel through this payment link or contact the merchant.`:`Authorize ${Number(a.amount_cents/100).toFixed(2)} USD every ${a.frequency==='weekly'?'week':'month'}, starting after this payment, until cancelled. No automatic retries after a decline. Cancel through this payment link or contact the merchant.`};
}
export async function recordNorthConsent(req,invoice){const terms=await recurringTerms(invoice.id);if(!terms)return;if(!['awaiting_consent','consented','active'].includes(terms.state))throw fail(409,'This recurring agreement is not available');if(req.body?.recurring_consent!==true||req.body?.terms_hash!==terms.terms_hash)throw fail(400,'Review and explicitly authorize the recurring payment terms');await northStore.query("UPDATE north_recurring_agreements SET consented_at=COALESCE(consented_at,CURRENT_TIMESTAMP),consent_ip=COALESCE(consent_ip,?),state=IF(state='awaiting_consent','consented',state) WHERE invoice_id=? AND terms_hash=?",[req.ip,invoice.id,terms.terms_hash]);}
export function invoiceSolanaSettings(merchant,invoice,terms){
 const p=merchant?.settings?.solana_pay||{},token=String(p.accepted_token||'USDC').toUpperCase(),network=p.network||process.env.SOLANA_NETWORK||'mainnet-beta';
 if(merchantCurrency(merchant)!=='USD'||orderCurrency(invoice)!=='USD')return {enabled:false};
 if(!merchant||merchant.status!=='active'||merchant.is_demo===true||invoice.invoice_type==='subscription_plan_change'||terms||p.enabled!==true||!['SOL','USDC','USDT','DUC','CUSTOM'].includes(token)||!['mainnet','mainnet-beta','devnet'].includes(network))return {enabled:false};
 let wallet;try{wallet=new PublicKey(p.wallet_address).toBase58();if(token==='CUSTOM')new PublicKey(p.custom_token_mint);}catch{return {enabled:false};}
 return {enabled:true,wallet_address:wallet,accepted_token:token,network,custom_token_symbol:text(p.custom_token_symbol,20)};
}
router.post('/api/functions/getInvoicePublic',throttle(40),route(async req=>{
 const i=await invoiceWithToken(pool,req.body);
 if(i.invoice_type==='subscription_plan_change'){
  const method=i.status==='paid'&&['stripe_site','moonpay_site','duc'].includes(i.payment_provider)?i.payment_provider:null;
  return {invoice:{id:i.id,invoice_number:i.invoice_number,invoice_type:i.invoice_type,to_plan:i.to_plan,
   plan_name:i.plan_name||i.to_plan,auto_renew:i.auto_renew===true,payment_provider:method,processing:!!i.site_attempt_id&&i.status!=='paid',
   amount:i.amount,currency:i.currency||'USD',status:i.status,created_date:i.created_date},
   merchant_name:'Isolex Corporation',recurring:null,solana_pay:{enabled:false}};
 }
 const m=await get(pool,'Merchant',i.merchant_id),terms=await recurringTerms(i.id),solana=invoiceSolanaSettings(m,i,terms);
 return {invoice:{id:i.id,merchant_id:i.merchant_id,invoice_number:i.invoice_number,invoice_type:i.invoice_type,to_plan:i.to_plan,payment_provider:solana.enabled?'solana_pay':i.payment_provider||'north',customer_name:i.customer_name,amount:i.amount,currency:i.currency||'USD',status:i.status,due_date:i.due_date,notes:i.notes,created_date:i.created_date},merchant_name:m?.business_name||'Merchant',recurring:terms,solana_pay:solana};
}));
router.post('/api/functions/createNorthInvoice',requireAuth,throttle(15),route(req=>transaction(pool,async db=>{
 const b=req.body||{},id=text(b.merchant_id,100);scope(req,'merchant',id);const m=await get(db,'Merchant',id,true);if(!m||m.is_demo===true||m.status!=='active')throw fail(409,'Active live merchant required');
 const currency=invoiceCurrencyForMerchant(m,b.currency);
 const name=text(b.customer_name,160),email=text(b.customer_email,254),total=cents(b.amount);if(!name||email&&!/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email))throw fail(400,'Valid customer name and email required');
 const frequency=b.frequency||'once';if(!['once','weekly','monthly'].includes(frequency))throw fail(400,'Choose once, weekly or monthly');if(frequency!=='once'&&currency!=='USD')throw fail(409,'Automatic recurring invoices currently require USD and approved North saved-card setup');if(frequency!=='once')await requirePaymentAvailable('card');if(frequency!=='once'){const services=await northServices(id);if(!services.recurring_approved||!services.storage_approved)throw fail(409,'Recurring billing is awaiting North saved-card Fields checkout certification for this merchant');await requireNorthStorageConfig(id);}
 const invoice=await put(db,'Invoice',{merchant_id:id,invoice_number:'INV-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),customer_name:name,customer_email:email,amount:total/100,currency,status:'draft',notes:text(b.notes,2000),due_date:/^\d{4}-\d{2}-\d{2}$/.test(b.due_date||'')?b.due_date:null,pay_token:crypto.randomBytes(32).toString('hex'),valid_until:new Date(Date.now()+30*86400000).toISOString(),payment_provider:frequency==='once'&&currency!=='USD'?'stripe':frequency==='once'&&invoiceSolanaSettings(m,{},null).enabled?'solana_pay':'north'});
 if(frequency!=='once'){const hash=digest(JSON.stringify({invoice:invoice.id,merchant:id,amount:total,currency:'USD',frequency,enrollment_method:'STORAGE',version:2}));await northStore.query('INSERT INTO north_recurring_agreements (invoice_id,merchant_id,amount_cents,frequency,terms_hash,enrollment_method) VALUES (?,?,?,?,?,?)',[invoice.id,id,total,frequency,hash,'STORAGE']);}
 await audit(db,req,'north.invoice.created','Invoice',invoice.id,{frequency,amount:total/100,currency});return {success:true,invoice};
})));
router.post('/api/functions/sendNorthInvoice',requireAuth,throttle(10),route(req=>transaction(pool,async db=>{
 const i=await get(db,'Invoice',text(req.body?.invoice_id,100),true);if(!i)throw fail(404,'Invoice not found');scope(req,'merchant',i.merchant_id);
 if(['paid','void','cancelled'].includes(i.status))throw fail(409,'This invoice cannot be sent');if(!i.customer_email)throw fail(400,'Add a customer email when creating the invoice');if(i.invoice_type==='subscription_plan_change')throw fail(409,'Open the support invoice to choose a platform payment method.');
 const m=await get(db,'Merchant',i.merchant_id),terms=await recurringTerms(i.id);
 if(!m||m.status!=='active'||m.is_demo===true)throw fail(409,'Active live merchant required');
 const commerce=terms?null:await getMoonPayCommerceReadiness(i.merchant_id,{db});
 const preference=commerce?.preferred_card_provider;
 const solana=invoiceSolanaSettings(m,i,terms).enabled;
 let provider;
 if(!terms&&stripeMerchantCountry(m)&&(preference==='stripe'||!preference&&(i.payment_provider==='stripe'||orderCurrency(i)!=='USD'))){
  const status=await stripeInvoices.publicStatus(i.merchant_id);if(!status.ready||status.currency!==orderCurrency(i))throw fail(409,'Complete Stripe setup for this invoice currency before sending');provider='stripe';
 }else if(orderCurrency(i)!=='USD'){throw fail(409,'This invoice requires a matching-currency Stripe account');}
 else if(preference==='moonpay_commerce'){
  await requireMoonPayCommerceConfig(i.merchant_id,{db});provider='moonpay_commerce';
 }else if(!terms&&preference==='paypal'){
  if(!(await getPayPalReadiness(i.merchant_id,{db})).ready)throw fail(409,'The selected PayPal connection is not ready.');
  provider='paypal';
 }else if(solana){provider='solana_pay';}
 else if(!terms&&preference!=='north'&&(await getPayPalReadiness(i.merchant_id,{db})).ready){provider='paypal';}
 else if(preference==='paypal'){throw fail(409,'The selected PayPal connection is not ready.');}
 else {await requireNorthConfig(i.merchant_id);provider='north';}
 const url='https://main.opentill.io/PayInvoice?'+new URLSearchParams({invoice:i.id,token:i.pay_token});
 const message=paymentInvoiceEmail({invoiceNumber:i.invoice_number,merchantName:m.business_name||'openTILL',amountUsd:Number(i.amount).toFixed(2),currency:orderCurrency(i),provider,paymentUrl:url,recurringTerms:terms?.description});
 const sent=await sendMail({to:i.customer_email,subject:'Invoice '+i.invoice_number+' from '+(m.business_name||'openTILL').replace(/[\r\n]/g,' '),...message});
 await put(db,'Invoice',{...i,status:'sent',sent_at:new Date().toISOString(),email_delivery_status:sent.delivery_status},true);await audit(db,req,'north.invoice.emailed','Invoice',i.id,{message_id:sent.message_id,payment_provider:provider});return {success:true,delivery_status:sent.delivery_status};
})));
router.post('/api/functions/voidNorthInvoice',requireAuth,route(req=>transaction(pool,async db=>{const i=await get(db,'Invoice',text(req.body?.invoice_id,100),true);if(!i)throw fail(404,'Invoice not found');scope(req,'merchant',i.merchant_id);if(i.status==='paid'||i.payment_status==='paid'||i.paid_at||i.stripe_merchant_payment_id)throw fail(409,'Reconcile the existing payment before voiding');await assertNoActivePayPalPayment({kind:'invoice',id:i.id,merchantId:i.merchant_id},db);await assertNoActiveMoonPayCommercePayment({kind:'invoice',id:i.id,merchantId:i.merchant_id},db);const [[a]]=await northStore.query('SELECT id FROM north_payment_attempts WHERE target_key=?',['invoice:'+i.id]);if(a)throw fail(409,'Reconcile the existing payment before voiding');await put(db,'Invoice',{...i,status:'void'},true);await northStore.query("UPDATE north_recurring_agreements SET state='cancelled' WHERE invoice_id=?",[i.id]);await audit(db,req,'north.invoice.voided','Invoice',i.id);return {success:true};})));
router.post('/api/functions/createNorthStorageSession',throttle(10),route(async req=>{
 const invoice=await invoiceWithToken(pool,req.body);
 return createNorthStorageSession({invoiceId:invoice.id,merchantId:invoice.merchant_id,termsHash:req.body?.terms_hash,consent:req.body?.recurring_consent,ip:req.ip});
}));
router.post('/api/functions/confirmNorthStorageSession',throttle(20),route(async req=>{
 const invoice=await invoiceWithToken(pool,req.body);
 return confirmNorthStorageSession({invoiceId:invoice.id,merchantId:invoice.merchant_id,attemptId:text(req.body?.session_id,100)});
}));
router.post('/api/functions/cancelNorthRecurring',throttle(10),route(async req=>{const i=await invoiceWithToken(pool,req.body);await northStore.query("UPDATE north_recurring_agreements SET state='cancelled' WHERE invoice_id=?",[i.id]);await audit(pool,req,'north.recurring.customer_cancelled','Invoice',i.id);return {success:true};}));
router.post('/api/functions/manageNorthRecurring',requireAuth,route(async req=>{const id=text(req.body?.merchant_id,100);scope(req,'merchant',id);if(req.body.action==='cancel'||req.body.action==='pause'){await northStore.query('UPDATE north_recurring_agreements SET state=? WHERE invoice_id=? AND merchant_id=?',[req.body.action==='cancel'?'cancelled':'paused',text(req.body.invoice_id,100),id]);await audit(pool,req,'north.recurring.'+req.body.action,'Invoice',text(req.body.invoice_id,100));}else if(req.body.action!=='list')throw fail(400,'Unsupported recurring action');const [rows]=await northStore.query('SELECT invoice_id,amount_cents,frequency,state,next_due,consented_at FROM north_recurring_agreements WHERE merchant_id=? ORDER BY created_at DESC LIMIT 200',[id]);return {success:true,agreements:rows.map(r=>({...r,amount:Number(r.amount_cents)/100}))};}));
export default router;
