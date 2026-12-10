import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {createPayPalCheckout} from '../paypal-payments.js';
import {createMoonPayCommerceCheckout} from '../moonpay-commerce-payments.js';
import {createPayPalPOSOrder} from '../paypal-routes.js';
import {createMoonPayCommercePOSOrder} from '../moonpay-commerce-routes.js';
import northRouter from '../north-payment-routes.js';
import legacyCheckoutRouter from '../checkout-workflows.js';
import {northDemoRouter} from '../north-demo-routes.js';
import displayRouter from '../display-order-routes.js';

after(async()=>{await pool.end();await northStore.end();});
const req={user:{id:'u1',role:'merchant_owner',merchant_id:'m1'},body:{merchant_id:'m1',order_id:'o1',target_type:'order'}};
const blocked=()=>{assert.fail('No database, credentials or provider request may be reached');};
const db={query:blocked,getConnection:blocked};
test('new hosted checkout rejects POS orders before any database or provider operation',async()=>{
 for(const [create,options] of [[createPayPalCheckout,{dbPool:db,configFor:blocked,api:blocked}],
  [createMoonPayCommerceCheckout,{db,configFor:blocked,api:blocked}],
  [createPayPalPOSOrder,{dbPool:db,configFor:blocked}],
  [createMoonPayCommercePOSOrder,{dbPool:db,configFor:blocked}]]){
  await assert.rejects(create(req,options),{status:409,code:'POS_TERMINAL_REQUIRED'});
 }
 // Omitting target_type defaults to the POS entity and cannot reopen a loophole.
 for(const create of [createPayPalCheckout,createMoonPayCommerceCheckout]){
  await assert.rejects(create({...req,body:{order_id:'o1'}},{db,dbPool:db}),{code:'POS_TERMINAL_REQUIRED'});
 }
});
async function invoke(router,path,request=req){
 const handler=router.stack.find(l=>l.route?.path==='/api/functions/'+path).route.stack.at(-1).handle;
 let status=200,body;
 await handler(request,{status(n){status=n;return this;},json(value){body=value;return this;}},error=>{throw error;});
 return {status,body};
}
test('North hosted POS and sandbox creation reject while legacy confirmation stays registered',async()=>{
 const old=pool.getConnection;pool.getConnection=blocked;
 try{
  assert.equal((await invoke(northRouter,'createWalletCheckoutSession')).body.code,'POS_TERMINAL_REQUIRED');
  assert.equal((await invoke(legacyCheckoutRouter,'createWalletCheckoutSession')).body.code,'POS_TERMINAL_REQUIRED');
  assert.equal((await invoke(northRouter,'createWalletCheckoutSession',{...req,body:{merchant_id:'other'}})).status,403);
  const demo=northDemoRouter({create:blocked,confirm:async()=>({historical:true}),status:async()=>({configured:true,can_test:true})});
  assert.equal((await invoke(demo,'createNorthDemoCheckoutSession')).body.code,'POS_TERMINAL_REQUIRED');
  assert.equal((await invoke(demo,'getNorthDemoPaymentStatus')).body.can_test,false);
  assert.equal((await invoke(demo,'confirmNorthDemoOrderPayment')).body.historical,true);
 }finally{pool.getConnection=old;}
});
test('customer-display workflow cannot select a hosted payment method',async()=>{
 const old=pool.getConnection;let writes=0;
 pool.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},query:async sql=>{
  if(sql.startsWith('SELECT')&&sql.includes("entity_name='Merchant'"))return [[{record_json:{id:'m1',status:'active'}}]];
  if(sql.startsWith('SELECT')&&sql.includes("entity_name='Order'"))return [[{record_json:{id:'o1',merchant_id:'m1',status:'ready_for_payment',payment_status:'unpaid'}}]];
  writes++;throw Error('Hosted method must not change the order');
 }});
 try{
  for(const method of ['paypal','moonpay_commerce']){
   const result=await invoke(displayRouter,'updateDisplayOrder',{...req,get:()=>'',body:{...req.body,action:'set_payment_method',payment_method:method}});
   assert.equal(result.status,409);
  }
  assert.equal(writes,0);
 }finally{pool.getConnection=old;}
});
