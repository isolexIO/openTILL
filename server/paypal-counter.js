import crypto from 'node:crypto';
import pool from './db.js';
import {get,list,put,parse,fail,transaction,audit} from './workflow-store.js';
import {assertUSDMerchant} from '../shared/currency.js';
import {requireStripeStaffProof as requirePOSStaffProof} from './stripe-staff-proof.js';
import {requirePayPalConfig} from './paypal-config.js';
import {pricePayPalPOS} from './paypal-pricing.js';
import {assertPayableSolanaTarget} from './solana-pay-policy.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';
import {createPayPalCheckout} from './paypal-payments.js';

const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
export function paypalCounterActor(req){
 const profile=parse(req.user?.profile),mid=req.body?.merchant_id;
 if(!req.user||req.user.status!=='active')throw fail(401,'Sign in with an active merchant account');
 if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.user.is_impersonating||req.user.demo_session||profile.is_demo||profile.demo_session_id)throw fail(403,'Exit demo and merchant preview before taking PayPal payments');
 if(typeof mid!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(mid))throw fail(400,'Valid merchant ID required');
 if(!['root_admin','super_admin'].includes(req.user.role)&&(!['merchant_owner','merchant_admin','merchant_manager'].includes(req.user.role)||(req.user.merchant_id||profile.merchant_id||profile.merchantId)!==mid))throw fail(403,'Merchant payment permission required');
 return mid;
}
// This is a separate customer-phone tender. It never puts hosted card fields on
// the merchant POS and does not claim to integrate a PayPal physical card reader.
export async function createPayPalCounterCheckout(req,options={}){
 const dbPool=options.dbPool||pool,configFor=options.configFor||requirePayPalConfig,staffProof=options.staffProof||requirePOSStaffProof;
 const mid=paypalCounterActor(req),input=req.body.order_data,key=req.body.checkout_key;
 if(!input||typeof input!=='object'||Array.isArray(input)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw fail(400,'Valid cart and checkout key required');
 const requestId=hash(mid+':'+key),id=req.body.order_id||'paypal-'+requestId;if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(id))throw fail(400,'Valid order ID required');
 const {order_number:_ignored,...stableInput}=input,requestHash=hash(JSON.stringify({station:req.body.station_id,input:stableInput}));
 const order=await transaction(dbPool,async db=>{
  const merchant=await get(db,'Merchant',mid,true);if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
  assertUSDMerchant(merchant,'PayPal');const config=await configFor(mid,{db});if(config.environment!=='live'||config.currency!=='USD')throw fail(409,'Live USD PayPal configuration is required');
  const binding=await get(db,'PayPalPOSAccess',requestId,true);
  if(binding&&(binding.merchant_id!==mid||binding.order_id!==id||binding.request_hash!==requestHash))throw fail(409,'This checkout key is already bound to another cart or order. Resume its original payment');
  const staff=await staffProof(req,{merchantId:mid,stationId:req.body.station_id,db});
  const station=await get(db,'Station',staff.stationId);if(!station||station.merchant_id!==mid||station.is_active===false)throw fail(403,'Active merchant station required');
  const prior=await get(db,'Order',id,true);
  if(prior){
   if(prior.merchant_id!==mid||(prior.station_record_id?prior.station_record_id!==station.id:![station.id,station.station_id].includes(prior.station_id)))throw fail(403,'Order belongs to another merchant or station');
   if(prior.paypal_counter_request_hash){if(prior.paypal_counter_request_hash!==requestHash)throw fail(409,'Reconcile the existing PayPal checkout before changing its cart');return prior;}
   if(!req.body.order_id||!['pending','preview','approval','ready_for_payment'].includes(prior.status))throw fail(409,'An unpaid POS draft is required');
   assertPayableSolanaTarget(prior,'order');
   const target={kind:'order',id,merchantId:mid};await assertNoActivePayPalPayment(target,db);await assertNoActiveMoonPayCommercePayment(target,db);
   const [[north]]=await db.query("SELECT id FROM north_payment_attempts WHERE target_key=? AND state IN ('creating','open','uncertain','approved','declined') LIMIT 1",['order:'+id]);
   if(north||prior.solana_payment_reference)throw fail(409,'Reconcile the existing payment request first');
  }
  if(Number(input.surcharge_amount||0)!==0)throw fail(409,'PayPal phone checkout uses catalog prices without automatic card surcharges');
  const products=(await list(db,'Product')).filter(product=>product.merchant_id===mid&&(!product.location_id||product.location_id===station.location_id));
  const groups=(await list(db,'ModifierGroup')).filter(group=>group.merchant_id===mid);
  const quote=pricePayPalPOS({...input,merchant_id:mid},products,merchant.settings||{},staff.canApplyDiscounts===true,{modifierGroups:groups,allowOpenItems:staff.canOpenItems===true&&station.allow_open_items===true});
  const saved=await put(db,'Order',{...prior,...quote,id,merchant_id:mid,currency:'USD',station_id:station.station_id||station.id,station_record_id:station.id,location_id:station.location_id||null,order_number:prior?.order_number||'OT-'+Date.now(),status:'ready_for_payment',payment_status:'unpaid',payment_method:'paypal',payment_channel:'customer_phone_qr',paypal_counter_verified:true,paypal_counter_request_hash:requestHash,created_by:prior?.created_by||req.user.id},!!prior);
  if(!binding)await put(db,'PayPalPOSAccess',{id:requestId,merchant_id:mid,order_id:id,request_hash:requestHash});
  await audit(db,req,'paypal.counter.prepared','Order',id,{merchant_id:mid,station_id:station.id,employee_id:staff.employeeId,amount:quote.total,currency:'USD'});return saved;
 });
 const checkout=await createPayPalCheckout({...req,body:{...req.body,target_type:'order',order_id:order.id}},{...options,dbPool,configFor,posQR:true});
 return {success:true,order,checkout};
}
