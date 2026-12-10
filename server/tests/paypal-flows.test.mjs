import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createPayPalCheckout,getPayPalCheckout,capturePayPalCheckout,reconcilePayPalPayments} from '../paypal-payments.js';
import {createPayPalPOSOrder,createPayPalOnlineOrder} from '../paypal-routes.js';
import {assertNoActivePayPalPayment} from '../paypal-overlap.js';
import {createPayPalCounterCheckout} from '../paypal-counter.js';

process.env.JWT_SECRET='paypal-tests-only-not-a-production-secret-123456';
const copy=value=>structuredClone(value),hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function database(seed){
 let records=new Map(seed.map(([entity,record])=>[entity+':'+record.id,copy(record)])),attempts=new Map(),tail=Promise.resolve();
 const calls=[],north=new Set(),recurring=new Set();
 async function query(sql,args=[]){
  calls.push({sql,args});
  if(sql.startsWith('SELECT id,record_json FROM entity_records')&&sql.includes('ORDER BY'))return [[...records.entries()].filter(([key])=>key.startsWith(args[0]+':')).map(([,r])=>({id:r.id,record_json:copy(r)}))];
  if(sql.startsWith('SELECT id,record_json FROM entity_records')){const r=records.get(args[0]+':'+args[1]);return [r?[{id:r.id,record_json:copy(r)}]:[]];}
  if(sql.startsWith('INSERT INTO entity_records')){const [e,id,json]=args;if(records.has(e+':'+id))throw Error('Duplicate entity');records.set(e+':'+id,JSON.parse(json));return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE entity_records SET record_json=')){records.set(args[1]+':'+args[2],JSON.parse(args[0]));return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO audit_logs'))return [{affectedRows:1}];
  if(sql.includes('FROM moonpay_commerce_attempts'))return [[]];
  if(sql.startsWith('SELECT id FROM north_payment_attempts'))return [north.has(args[0])?[{id:'north-active'}]:[]];
  if(sql.startsWith('SELECT invoice_id FROM north_recurring_agreements'))return [recurring.has(args[0])?[{invoice_id:args[0]}]:[]];
  if(sql.startsWith('SELECT * FROM paypal_payment_attempts WHERE target_key='))return [[...attempts.values()].filter(a=>a.target_key===args[0]).map(copy)];
  if(sql.startsWith('SELECT * FROM paypal_payment_attempts WHERE capture_requested_at IS NOT NULL'))return [[...attempts.values()].filter(a=>a.capture_requested_at!==null&&['capturing','uncertain','open'].includes(a.state)&&a.lease_until<=args[0]).slice(0,10).map(copy)];
  if(sql.startsWith('SELECT * FROM paypal_payment_attempts WHERE id=')){const a=attempts.get(args[0]);return [a?[copy(a)]:[]];}
  if(sql.startsWith('SELECT id FROM paypal_payment_attempts WHERE capture_id='))return [[...attempts.values()].filter(a=>a.capture_id===args[0]&&a.id!==args[1]).map(copy)];
  if(sql.startsWith('SELECT id,merchant_id,state FROM paypal_payment_attempts'))return [[...attempts.values()].filter(a=>a.target_key===args[0]&&!['cancelled','failed'].includes(a.state)).map(copy)];
  if(sql.startsWith('INSERT INTO paypal_payment_attempts')){const columns=sql.match(/\(([^)]+)\)/)[1].split(','),a=Object.fromEntries(columns.map((key,i)=>[key,args[i]]));if([...attempts.values()].some(old=>old.target_key===a.target_key))throw Error('Duplicate checkout');attempts.set(a.id,a);return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE paypal_payment_attempts SET ')){const columns=sql.split(' SET ')[1].split(' WHERE ')[0].split(',').map(v=>v.split('=')[0]),a=attempts.get(args.at(-1));assert.ok(a);columns.forEach((key,i)=>a[key]=args[i]);return [{affectedRows:1}];}
  throw Error('Unexpected mock SQL: '+sql);
 }
 return {query,calls,north,recurring,record:(e,id)=>copy(records.get(e+':'+id)),set:(e,r)=>records.set(e+':'+r.id,copy(r)),attempts:()=>[...attempts.values()].map(copy),attempt:id=>copy(attempts.get(id)),patchAttempt:(id,p)=>Object.assign(attempts.get(id),p),async getConnection(){
  let releaseLock,before;
  return {query,async beginTransaction(){const prior=tail;tail=new Promise(resolve=>releaseLock=resolve);await prior;before={records:copy(records),attempts:copy(attempts)};},async commit(){before=null;},async rollback(){if(before){records=before.records;attempts=before.attempts;}},release(){releaseLock?.();}};
 }};
}
function fixture(extra=[]){
 const merchant={id:'merchant-1',status:'active',settings:{tax_rate:0.1,online_ordering:{enabled:true,delivery_enabled:true,delivery_fee:3},pricing_and_surcharge:{enable_dual_pricing:true,surcharge_percentage:25}}};
 const order={id:'order-1',merchant_id:merchant.id,total:12.34,status:'ready_for_payment',payment_status:'unpaid',station_id:'register-1',station_record_id:'station-1'};
 const db=database([['Merchant',merchant],['OnlineOrder',order],['PayPalOnlineAccess',{id:hash('b'.repeat(64)),merchant_id:merchant.id,order_id:order.id}],['Station',{id:'station-1',station_id:'register-1',merchant_id:merchant.id,is_active:true}],['Product',{id:'product-1',merchant_id:merchant.id,name:'Coffee',price:10,is_active:true}],...extra]);
 const config={merchantId:merchant.id,clientId:'fixture-client-id',clientSecret:'not-printed-fixture',paypalMerchantId:'PAYEEMERCHANT',environment:'live',currency:'USD',version:1};
 const req={ip:'127.0.0.1',user:{id:'owner-1',role:'merchant_owner',merchant_id:merchant.id},body:{target_type:'online_order',order_id:order.id,checkout_token:'b'.repeat(64)}};
 let time=Date.now(),enabled=true;
 const provider=new Map(),requests=[],createKeys=new Map();let beforeCaptureFailure=false,afterCaptureFailure=false,createFailure=false;
 const configFor=async(id,{existing=false}={})=>{assert.equal(id,merchant.id);if(!enabled&&!existing)throw Object.assign(Error('Chip disabled'),{status:403});return {...config};};
 const api=async(c,path,options={})=>{
  requests.push({path,...options});
  if(path==='/v2/checkout/orders'){
   let id=createKeys.get(options.requestId);
   if(!id){id='ORDER'+String(provider.size+1).padStart(8,'0');createKeys.set(options.requestId,id);provider.set(id,{id,intent:'CAPTURE',status:'CREATED',purchase_units:copy(options.body.purchase_units)});}
   if(createFailure){createFailure=false;throw Object.assign(Error('safe uncertain'),{code:'PAYPAL_RESPONSE_UNCERTAIN'});}
   return copy(provider.get(id));
  }
  const id=path.split('/')[4],value=provider.get(id);assert.ok(value);
  if(path.endsWith('/capture')){
   if(beforeCaptureFailure){beforeCaptureFailure=false;throw Object.assign(Error('safe uncertain'),{code:'PAYPAL_RESPONSE_UNCERTAIN'});}
   assert.equal(value.status,'APPROVED');value.status='COMPLETED';value.purchase_units[0].payments={captures:[{id:'CAPTURE'+id.slice(-8),status:'COMPLETED',final_capture:true,amount:copy(value.purchase_units[0].amount),supplementary_data:{related_ids:{order_id:id}}}]};
   if(afterCaptureFailure){afterCaptureFailure=false;throw Object.assign(Error('safe uncertain'),{code:'PAYPAL_RESPONSE_UNCERTAIN'});}
   return {id,status:'COMPLETED'};
  }
  return copy(value);
 };
 return {merchant,order,db,req,config,requests,provider,deps:{dbPool:db,configFor,api,now:()=>time},advance:ms=>time+=ms,disable:()=>enabled=false,approve:id=>provider.get(id).status='APPROVED',failCaptureBefore:()=>beforeCaptureFailure=true,failCaptureAfter:()=>afterCaptureFailure=true,failCreate:()=>createFailure=true};
}
const capability=c=>({body:{checkout_id:c.checkout_id,checkout_token:c.checkout_token},ip:'127.0.0.1'});

function counterFixture(extra=[]){
 const f=fixture(extra);
 f.req.user.status='active';
 f.req.body={merchant_id:f.merchant.id,station_id:'register-1',staff_proof:'signed-fixture',checkout_key:'d'.repeat(64),order_data:{items:[{product_id:'product-1',quantity:1,unit_price:.01}],total:11}};
 f.deps.staffProof=async()=>({stationId:'station-1',employeeId:'cashier-1',canApplyDiscounts:false,canOpenItems:false});
 return f;
}
test('counter phone QR uses catalog total, one durable intent and exact paid provider receipt',async()=>{
 const f=counterFixture(),first=await createPayPalCounterCheckout(f.req,f.deps);
 assert.equal(first.order.total,11);assert.equal(first.order.items[0].unit_price,10);assert.equal(first.order.payment_channel,'customer_phone_qr');
 assert.equal(first.checkout.merchant_id,f.merchant.id);assert.equal(first.checkout.target_type,'order');assert.equal(first.checkout.target_id,first.order.id);
 const again=await createPayPalCounterCheckout(f.req,f.deps);
 assert.equal(again.order.id,first.order.id);assert.equal(again.checkout.checkout_id,first.checkout.checkout_id);assert.equal(f.provider.size,1);
 f.approve(first.checkout.paypal_order_id);
 assert.equal((await getPayPalCheckout(capability(first.checkout),f.deps)).status,'open');
 assert.equal(f.db.record('Order',first.order.id).payment_status,'unpaid');
 const paid=await capturePayPalCheckout(capability(first.checkout),f.deps),saved=f.db.record('Order',first.order.id);
 assert.equal(paid.status,'paid');assert.equal(saved.payment_method,'paypal');assert.equal(saved.payment_details.channel,'customer_phone_qr');assert.equal(saved.transaction_id,paid.capture_id);
 assert.equal((await createPayPalCounterCheckout(f.req,f.deps)).checkout.capture_id,paid.capture_id);
 assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,1);
});
test('counter reuses paired-display draft without allowing changed cart, totals or generic POS bypass',async()=>{
 const f=counterFixture([['Order',{id:'display-draft',merchant_id:'merchant-1',station_record_id:'station-1',station_id:'register-1',status:'preview',payment_status:'unpaid',currency:'USD',total:11}]]);
 f.req.body.order_id='display-draft';
 const first=await createPayPalCounterCheckout(f.req,f.deps);assert.equal(first.order.id,'display-draft');
 f.db.set('Order',{id:'other-draft',merchant_id:'merchant-1',station_record_id:'station-1',status:'preview',payment_status:'unpaid',currency:'USD',total:11});
 await assert.rejects(createPayPalCounterCheckout({...f.req,body:{...f.req.body,order_id:'other-draft'}},f.deps),{status:409});
 await assert.rejects(createPayPalCounterCheckout({...f.req,body:{...f.req.body,order_data:{...f.req.body.order_data,total:.01}}},f.deps),{status:409});
 await assert.rejects(createPayPalCheckout({...f.req,body:{target_type:'order',order_id:first.order.id,posQR:true}},f.deps),{code:'POS_TERMINAL_REQUIRED'});
 const bad=counterFixture();bad.req.body.order_data.total=.01;
 await assert.rejects(createPayPalCounterCheckout(bad.req,bad.deps),{status:409});assert.equal(bad.provider.size,0);
});
test('counter timeout recovery reuses original target and provider request ID',async()=>{
 const f=counterFixture();f.failCreate();
 const first=await createPayPalCounterCheckout(f.req,f.deps);assert.equal(first.checkout.status,'uncertain');
 const again=await createPayPalCounterCheckout(f.req,f.deps);
 assert.equal(first.order.id,again.order.id);assert.equal(first.checkout.checkout_id,again.checkout.checkout_id);
 assert.equal(f.provider.size,1);assert.equal(new Set(f.requests.filter(r=>r.path==='/v2/checkout/orders').map(r=>r.requestId)).size,1);
});

test('PayPal reserves one checkout per trusted target, ignores browser prices and keeps capability out of URL query',async()=>{
 const f=fixture();f.req.body={...f.req.body,amount:0.01,merchant_id:'attacker',payment_status:'paid',payee:'attacker'};
 const first=await createPayPalCheckout(f.req,f.deps),second=await createPayPalCheckout(f.req,f.deps);
 assert.equal(first.amount,12.34);assert.equal(first.checkout_id,second.checkout_id);assert.equal(first.checkout_token,second.checkout_token);assert.equal(f.db.attempts().length,1);
 assert.equal(f.requests.filter(r=>r.method==='POST').length,1);assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'unpaid');
 const url=new URL(first.checkout_url);assert.equal(url.search,'');assert.ok(url.hash.includes('token='));assert.equal(url.origin,'https://main.opentill.io');
 assert.equal(JSON.stringify(first).includes(f.config.clientSecret),false);
});
test('approval is not payment; explicit capture verifies payee, amount and server receipt exactly once',async()=>{
 const f=fixture(),c=await createPayPalCheckout(f.req,f.deps);f.approve(c.paypal_order_id);
 assert.equal((await getPayPalCheckout(capability(c),f.deps)).status,'open');assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,0);
 const paid=await capturePayPalCheckout(capability(c),f.deps);assert.equal(paid.status,'paid');assert.equal(f.db.record('OnlineOrder',f.order.id).payment_provider,'paypal');assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'paid');
 assert.equal((await capturePayPalCheckout(capability(c),f.deps)).capture_id,paid.capture_id);assert.equal((await createPayPalCheckout(f.req,f.deps)).checkout_id,c.checkout_id);
 assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,1);assert.equal(f.db.calls.filter(q=>q.sql.startsWith('INSERT INTO audit_logs')&&q.args[1]==='paypal.payment.verified').length,1);
 assert.notEqual(f.requests.find(r=>r.path.endsWith('/capture')).requestId,f.requests.find(r=>r.path==='/v2/checkout/orders').requestId);
});
test('missing or wrong online capability, preview and sandbox cannot charge',async()=>{
 const f=fixture();
 await assert.rejects(createPayPalCheckout({...f.req,user:undefined,body:{...f.req.body,checkout_token:undefined}},f.deps),{status:404});await assert.rejects(createPayPalCheckout({...f.req,body:{...f.req.body,checkout_token:'c'.repeat(64)}},f.deps),{status:404});
 await assert.rejects(createPayPalCheckout({...f.req,merchantPreview:{}},f.deps),{status:403});
 f.config.environment='sandbox';await assert.rejects(createPayPalCheckout(f.req,f.deps),{status:409});f.config.environment='live';assert.equal(f.requests.length,0);
 const c=await createPayPalCheckout(f.req,f.deps),wrong={body:{checkout_id:c.checkout_id,checkout_token:'a'.repeat(64)}};await assert.rejects(getPayPalCheckout(wrong,f.deps),{status:404});await assert.rejects(capturePayPalCheckout(wrong,f.deps),{status:404});
 assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,0);
});
test('active Solana and North attempts block PayPal; PayPal blocks other gateways',async()=>{
 const f=fixture();f.db.north.add('onlineorder:'+f.order.id);await assert.rejects(createPayPalCheckout(f.req,f.deps),{code:'NORTH_PAYMENT_PENDING'});f.db.north.clear();
 f.db.set('OnlineOrder',{...f.order,solana_payment_reference:'reference-1'});f.db.set('SolanaPaymentRequest',{id:'reference-1',merchant_id:f.merchant.id,order_id:f.order.id,target_type:'online_order',status:'pending',expires_at:new Date(Date.now()+60000).toISOString()});
 await assert.rejects(createPayPalCheckout(f.req,f.deps),{code:'SOLANA_PAYMENT_PENDING'});assert.equal(f.requests.length,0);f.db.set('OnlineOrder',f.order);
 await createPayPalCheckout(f.req,f.deps);await assert.rejects(assertNoActivePayPalPayment({kind:'onlineorder',id:f.order.id,merchantId:f.merchant.id},f.db),{code:'PAYPAL_PAYMENT_PENDING'});
});

test('an expired Solana QR still requires reconciliation before a PayPal charge can start',async()=>{
 const f=fixture();f.db.set('OnlineOrder',{...f.order,solana_payment_reference:'expired-reference'});
 f.db.set('SolanaPaymentRequest',{id:'expired-reference',merchant_id:f.merchant.id,order_id:f.order.id,target_type:'online_order',status:'pending',expires_at:new Date(Date.now()-60000).toISOString()});
 await assert.rejects(createPayPalCheckout(f.req,f.deps),{code:'SOLANA_PAYMENT_PENDING'});assert.equal(f.requests.length,0);assert.equal(f.db.attempts().length,0);
});
test('lost create response reuses request ID and creates no second provider order',async()=>{
 const f=fixture();f.failCreate();const c=await createPayPalCheckout(f.req,f.deps);assert.equal(c.status,'uncertain');assert.equal(c.paypal_order_id,null);
 const recovered=await getPayPalCheckout(capability(c),f.deps);assert.ok(recovered.paypal_order_id);assert.equal(f.provider.size,1);const writes=f.requests.filter(r=>r.path==='/v2/checkout/orders');assert.equal(writes.length,2);assert.equal(writes[0].requestId,writes[1].requestId);
});
test('create retry beyond retention safety window requires reconciliation without another provider write',async()=>{
 const f=fixture();f.failCreate();const c=await createPayPalCheckout(f.req,f.deps);f.advance(5*60*60*1000+1);
 assert.equal((await getPayPalCheckout(capability(c),f.deps)).status,'review_required');assert.equal(f.requests.length,1);
});
test('lost capture response settles from provider GET even after Chip disable, without charging again',async()=>{
 const f=fixture(),c=await createPayPalCheckout(f.req,f.deps);f.approve(c.paypal_order_id);f.failCaptureAfter();
 assert.equal((await capturePayPalCheckout(capability(c),f.deps)).status,'uncertain');assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'unpaid');f.disable();f.advance(3000);
 assert.equal((await getPayPalCheckout(capability(c),f.deps)).status,'paid');assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,1);
});
test('previously authorized uncertain capture safely replays the original request ID; disabled Chip blocks a new capture',async()=>{
 const blocked=fixture(),b=await createPayPalCheckout(blocked.req,blocked.deps);blocked.approve(b.paypal_order_id);blocked.disable();await assert.rejects(capturePayPalCheckout(capability(b),blocked.deps),{status:403});assert.equal(blocked.requests.filter(r=>r.path.endsWith('/capture')).length,0);
 const f=fixture(),c=await createPayPalCheckout(f.req,f.deps);f.approve(c.paypal_order_id);f.failCaptureBefore();assert.equal((await capturePayPalCheckout(capability(c),f.deps)).status,'uncertain');f.advance(3000);
 assert.equal((await getPayPalCheckout(capability(c),f.deps)).status,'paid');const writes=f.requests.filter(r=>r.path.endsWith('/capture'));assert.equal(writes.length,2);assert.equal(writes[0].requestId,writes[1].requestId);
});
test('changed amount, payee, order binding and partial captures never mark a target paid',async()=>{
 for(const mutate of [(f,c)=>f.db.set('OnlineOrder',{...f.order,total:99}),(f,c)=>f.provider.get(c.paypal_order_id).purchase_units[0].payee.merchant_id='FOREIGN',(f,c)=>f.provider.get(c.paypal_order_id).purchase_units[0].custom_id='other']){
  const f=fixture(),c=await createPayPalCheckout(f.req,f.deps);f.approve(c.paypal_order_id);mutate(f,c);await assert.rejects(capturePayPalCheckout(capability(c),f.deps));assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'unpaid');assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,0);
 }
});
test('invoice and online order capabilities remain merchant-bound and recurring invoices are rejected',async()=>{
 const f=fixture(),token='a'.repeat(64),key='b'.repeat(64);f.db.set('Invoice',{id:'invoice-1',merchant_id:f.merchant.id,amount:12.34,status:'sent',pay_token:token});
 f.db.set('OnlineOrder',{...f.order,id:'online-1'});f.db.set('PayPalOnlineAccess',{id:hash(key),merchant_id:f.merchant.id,order_id:'online-1'});
 await assert.rejects(createPayPalCheckout({body:{target_type:'invoice',invoice_id:'invoice-1',invoice_token:'c'.repeat(64)}},f.deps),{status:404});
 await assert.rejects(createPayPalCheckout({body:{target_type:'online_order',order_id:'online-1',checkout_token:'c'.repeat(64)}},f.deps),{status:404});
 f.db.recurring.add('invoice-1');await assert.rejects(createPayPalCheckout({body:{target_type:'invoice',invoice_id:'invoice-1',invoice_token:token}},f.deps),{status:409});f.db.recurring.clear();
 for(const body of [{target_type:'invoice',invoice_id:'invoice-1',invoice_token:token},{target_type:'online_order',order_id:'online-1',checkout_token:key}]){const c=await createPayPalCheckout({body},f.deps);f.approve(c.paypal_order_id);assert.equal((await capturePayPalCheckout(capability(c),f.deps)).status,'paid');}
 assert.equal(f.db.record('Invoice','invoice-1').status,'paid');assert.equal(f.db.record('OnlineOrder','online-1').status,'confirmed');
});
test('POS hosted order creation is retired while online catalog pricing remains available',async()=>{
 const f=fixture(),input={items:[{product_id:'product-1',quantity:1,unit_price:0.01}],total:11};
 await assert.rejects(createPayPalPOSOrder({...f.req,body:{merchant_id:f.merchant.id}},f.deps),{code:'POS_TERMINAL_REQUIRED'});
 const body={checkout_key:'f'.repeat(64),order_data:{...input,merchant_id:f.merchant.id,payment_method:'paypal',customer_name:'Buyer',customer_phone:'555-555-1234',fulfillment_type:'pickup'}};
 const online=await createPayPalOnlineOrder({body},f.deps);assert.equal(online.order.total,11);assert.equal(online.order.payment_status,'unpaid');assert.equal((await createPayPalOnlineOrder({body},f.deps)).order.id,online.order.id);
 await assert.rejects(createPayPalOnlineOrder({body:{...body,checkout_key:'e'.repeat(64),order_data:{...body.order_data,total:0.01}}},f.deps),{status:409});
});

test('concurrent create and capture calls share one committed attempt and one provider charge',async()=>{
 const f=fixture(),created=await Promise.all(Array.from({length:8},()=>createPayPalCheckout(f.req,f.deps)));
 assert.equal(new Set(created.map(c=>c.checkout_id)).size,1);assert.equal(f.requests.filter(r=>r.path==='/v2/checkout/orders').length,1);
 const c=await getPayPalCheckout(capability(created[0]),f.deps);f.approve(c.paypal_order_id);
 await Promise.all(Array.from({length:8},()=>capturePayPalCheckout(capability(c),f.deps)));
 assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,1);assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'paid');
});

test('provider pending capture is never treated as paid or retried as another charge',async()=>{
 const f=fixture(),c=await createPayPalCheckout(f.req,f.deps),order=f.provider.get(c.paypal_order_id);order.status='APPROVED';order.purchase_units[0].payments={captures:[{id:'PENDING123',status:'PENDING',final_capture:true,amount:copy(order.purchase_units[0].amount)}]};
 assert.equal((await capturePayPalCheckout(capability(c),f.deps)).status,'uncertain');f.advance(3000);
 assert.equal((await getPayPalCheckout(capability(c),f.deps)).status,'uncertain');assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'unpaid');assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,0);
});

test('a verified declined or failed capture closes its checkout; uncertain responses never do',async()=>{
 for(const status of ['DECLINED','FAILED']){
  const f=fixture(),c=await createPayPalCheckout(f.req,f.deps),order=f.provider.get(c.paypal_order_id);order.status='APPROVED';order.purchase_units[0].payments={captures:[{id:'DECLINED123',status,final_capture:true,amount:copy(order.purchase_units[0].amount)}]};
  assert.equal((await capturePayPalCheckout(capability(c),f.deps)).status,'failed');assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'unpaid');assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,0);
  await assertNoActivePayPalPayment({kind:'onlineorder',id:f.order.id,merchantId:f.merchant.id},f.db);
 }
});

test('reconciliation worker recovers a requested capture after browser loss but never starts unrequested approved orders',async()=>{
 const idle=fixture(),unrequested=await createPayPalCheckout(idle.req,idle.deps);idle.approve(unrequested.paypal_order_id);
 assert.equal((await reconcilePayPalPayments(idle.deps)).checked,0);assert.equal(idle.requests.filter(r=>r.path.endsWith('/capture')).length,0);
 const f=fixture(),c=await createPayPalCheckout(f.req,f.deps);f.approve(c.paypal_order_id);f.failCaptureAfter();await capturePayPalCheckout(capability(c),f.deps);f.advance(3000);f.disable();
 assert.deepEqual(await reconcilePayPalPayments(f.deps),{checked:1,paid:1,pending:0,needs_attention:0});assert.equal(f.db.record('OnlineOrder',f.order.id).payment_status,'paid');assert.equal(f.requests.filter(r=>r.path.endsWith('/capture')).length,1);
});

test('historical POS PayPal attempts retain exact provider confirmation and capture',async()=>{
 const f=fixture(),c=await createPayPalCheckout(f.req,f.deps);
 f.db.set('Order',f.order);f.db.patchAttempt(c.checkout_id,{target_type:'order',target_key:'order:'+f.order.id});
 f.approve(c.paypal_order_id);assert.equal((await capturePayPalCheckout(capability(c),f.deps)).status,'paid');
 assert.equal(f.db.record('Order',f.order.id).payment_status,'paid');
 await assert.rejects(createPayPalCheckout({...f.req,body:{target_type:'order',order_id:f.order.id}},f.deps),{code:'POS_TERMINAL_REQUIRED'});
});
