import test from 'node:test';
import assert from 'node:assert/strict';
import {createPayPalCounterCheckout,paypalCounterActor} from '../paypal-counter.js';

const merchant={id:'merchant',status:'active',currency:'USD',settings:{tax_rate:0}};
const station={id:'station',merchant_id:'merchant',station_id:'register',is_active:true};
const draft={id:'draft',merchant_id:'merchant',station_record_id:'station',station_id:'register',status:'ready_for_payment',payment_status:'unpaid',total:10};
const request=()=>({user:{id:'owner',role:'merchant_owner',status:'active',merchant_id:'merchant'},body:{merchant_id:'merchant',station_id:'station',order_id:'draft',checkout_key:'a'.repeat(64),order_data:{items:[{product_id:'product',quantity:1}],total:10}}});
function fixture({merchantPatch={},stationPatch={},draftPatch={},proofError=null,configPatch={}}={}){
 const records=new Map([['Merchant:merchant',{...merchant,...merchantPatch}],['Station:station',{...station,...stationPatch}],['Order:draft',{...draft,...draftPatch}]]),calls=[];
 const db={async getConnection(){return this;},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,args=[]){
  calls.push(sql);
  if(sql.startsWith('SELECT id,record_json FROM entity_records')){
   if(sql.includes('ORDER BY'))return [args[0]==='Product'?[{id:'product',record_json:{id:'product',merchant_id:'merchant',name:'Coffee',price:10,is_active:true}}]:[]];
   const value=records.get(args[0]+':'+args[1]);return [value?[{id:value.id,record_json:value}]:[]];
  }
  if(sql.includes('FROM paypal_payment_attempts')||sql.includes('FROM moonpay_commerce_attempts')||sql.includes('FROM north_payment_attempts'))return [[]];
  throw Error('Unexpected mutation or query before rejected checkout: '+sql);
 }};
 return {calls,options:{dbPool:db,configFor:async()=>({environment:'live',currency:'USD',...configPatch}),staffProof:async()=>{if(proofError)throw proofError;return {stationId:'station',employeeId:'cashier',canApplyDiscounts:false,canOpenItems:false};},api:async()=>{throw Error('Rejected checkout reached payment provider');}}};
}
test('PayPal counter rejects foreign tenants, unprivileged roles and previews before financial work',()=>{
 assert.equal(paypalCounterActor(request()),'merchant');
 for(const change of [req=>{req.user.merchant_id='foreign';},req=>{req.user.role='cashier';},req=>{req.user.role='admin';},req=>{req.user.status='suspended';},req=>{req.actor={};},req=>{req.demoSession=true;},req=>{req.merchantPreview={};},req=>{req.user.profile={is_demo:true};}]){
  const req=request();change(req);assert.throws(()=>paypalCounterActor(req),error=>[401,403].includes(error.status));
 }
});
test('PayPal counter requires an active merchant, USD catalog and live configuration before any writes',async()=>{
 for(const options of [{merchantPatch:{status:'suspended'}},{merchantPatch:{is_demo:true}},{merchantPatch:{currency:'EUR'}},{configPatch:{environment:'sandbox'}},{configPatch:{currency:'CAD'}}]){
  const f=fixture(options);await assert.rejects(createPayPalCounterCheckout(request(),f.options),{status:409});assert.ok(!f.calls.some(sql=>/^(INSERT|UPDATE)/.test(sql)));
 }
});
test('a missing or expired staff proof prevents order creation and provider calls',async()=>{
 const f=fixture({proofError:Object.assign(Error('Unlock the station again'),{status:403})});
 await assert.rejects(createPayPalCounterCheckout(request(),f.options),{status:403});assert.ok(!f.calls.some(sql=>/^(INSERT|UPDATE)/.test(sql)));
});
test('canonical station identity cannot be bypassed by a matching display alias',async()=>{
 for(const options of [{stationPatch:{merchant_id:'foreign'}},{stationPatch:{is_active:false}},{draftPatch:{merchant_id:'foreign'}},{draftPatch:{station_record_id:'foreign-station',station_id:'register'}}]){
  const f=fixture(options);await assert.rejects(createPayPalCounterCheckout(request(),f.options),{status:403});assert.ok(!f.calls.some(sql=>/^(INSERT|UPDATE)/.test(sql)));
 }
});
test('a Stripe reservation, paid draft or foreign currency cannot be reused for PayPal phone checkout',async()=>{
 for(const draftPatch of [{stripe_merchant_payment_id:'reserved'},{payment_status:'paid'},{currency:'EUR'}]){
  const f=fixture({draftPatch});await assert.rejects(createPayPalCounterCheckout(request(),f.options),{status:409});assert.ok(!f.calls.some(sql=>/^(INSERT|UPDATE)/.test(sql)));
 }
});
test('cashier proof permissions govern discounts and open items, not the underlying owner session',async()=>{
 const req=request(),f=fixture();req.body.order_data.discount_amount=1;req.body.order_data.total=9;
 await assert.rejects(createPayPalCounterCheckout(req,f.options),{status:403});
 const open=request(),other=fixture({stationPatch:{allow_open_items:true}});open.body.order_data.items=[{product_id:'open-custom',product_name:'Custom item',is_open_item:true,unit_price:10,quantity:1}];
 await assert.rejects(createPayPalCounterCheckout(open,other.options),error=>error.status===409&&/authorized/.test(error.message));
});
