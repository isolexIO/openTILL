import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {northStore} from '../north-store.js';
import {assertNoPendingSolanaPayment} from '../north-payment-overlap.js';
import {createNorthSession} from '../north-payments.js';
import {directNorthPayment} from '../north-direct.js';
import {seal} from '../north-core.js';
after(async()=>{await northStore.end();});

test('North rejects active Solana requests for every target, with nonlocking checks and exact merchant/amount binding',async()=>{
 for(const [kind,entity,type]of [['order','Order','order'],['onlineorder','OnlineOrder','online_order'],['invoice','Invoice','invoice']]){
  const record={id:'o1',merchant_id:'m1',total:10,amount:10,solana_payment_reference:'ref'},intent={id:'ref',order_id:'o1',merchant_id:'m1',target_type:type,status:'pending',expires_at:new Date(Date.now()+600000).toISOString()};
  const db={query:async(sql,args)=>{if(sql.includes('FROM card_gateway_availability'))return [[{provider:'north',enabled:1,version:0}]];if(sql.includes('FROM moonpay_commerce_attempts'))return [[]];if(sql.includes('FROM paypal_payment_attempts'))return [[]];assert.ok(!sql.includes('FOR UPDATE'),'separate North pool cannot acquire a target lock held by the caller');assert.ok(sql.startsWith('SELECT'));assert.ok([entity,'SolanaPaymentRequest'].includes(args[0]));return [[{id:args[1],record_json:args[0]===entity?record:intent}]];}};
  const input={kind,id:'o1',merchantId:'m1',amount:10};
  await assert.rejects(assertNoPendingSolanaPayment(input,db),e=>e.status===409&&e.code==='SOLANA_PAYMENT_PENDING');
  await assert.rejects(assertNoPendingSolanaPayment({...input,merchantId:'other'},db),e=>e.status===403);
  await assert.rejects(assertNoPendingSolanaPayment({...input,amount:1},db),e=>e.status===409);
  intent.merchant_id='other';await assert.rejects(assertNoPendingSolanaPayment(input,db),e=>e.code==='PAYMENT_RECONCILIATION_REQUIRED');intent.merchant_id='m1';
  for(const expiry of [new Date(Date.now()-1000).toISOString(),'invalid',null]){
   intent.expires_at=expiry;await assert.rejects(assertNoPendingSolanaPayment(input,db),e=>e.status===409&&e.code==='SOLANA_PAYMENT_PENDING');
  }
  intent.status='cancelled';await assertNoPendingSolanaPayment(input,db);
  delete record.solana_payment_reference;await assertNoPendingSolanaPayment(input,db);
 }
 await assert.rejects(assertNoPendingSolanaPayment({kind:'unsupported',id:'o1',merchantId:'m1',amount:10}),e=>e.status===400);
});
test('pending Solana blocks new North sessions and unavailable terminals cannot dispatch, even after QR expiry',async()=>{
 const old={query:northStore.query,fetch:globalThis.fetch,secret:process.env.JWT_SECRET};process.env.JWT_SECRET='north-overlap-test-secret'.repeat(3);let writes=0,providers=0;
 northStore.query=async(sql,v)=>{
  if(sql.includes('FROM card_gateway_availability'))return [[{provider:'north',enabled:1,version:0}]];if(sql.includes('FROM moonpay_commerce_attempts'))return [[]];if(sql.includes('FROM paypal_payment_attempts'))return [[]];
  if(sql.includes('payment_availability_settings'))return [[{card_status:'available',version:1}]];
  if(sql.includes('north_merchant_configs'))return [[{scope_key:'m1',merchant_mid:'mid-fixture',onboarding_status:'approved',approval_reference:'north-test-approval',checkout_id:'c',profile_id:'p',private_key_cipher:seal('fixture-private-key',process.env.JWT_SECRET,'credential'),environment:'production',currency:'USD',enabled:1,certified:1}]];
  if(sql.includes('north_service_settings'))return [[{terminal_approved:1,terminal_device_id:'fixture-device'}]];
  if(sql.startsWith('SELECT id,record_json'))return [[{id:v[1],record_json:v[0]==='Merchant'?{id:'m1',status:'active'}:v[0]==='Order'?{id:'o1',merchant_id:'m1',total:10,solana_payment_reference:'ref'}:{id:'ref',merchant_id:'m1',order_id:'o1',target_type:'order',status:'pending',expires_at:new Date(Date.now()-600000).toISOString()}}]];
  writes++;throw Error('No payment attempt may be inserted');
 };
 globalThis.fetch=async()=>{providers++;throw Error('No provider request permitted');};
 try{
  const input={kind:'order',id:'o1',merchantId:'m1',amount:10};await assert.rejects(createNorthSession(input),e=>e.code==='SOLANA_PAYMENT_PENDING');await assert.rejects(directNorthPayment({...input,mode:'terminal'}),e=>e.code==='NORTH_TERMINAL_INTEGRATION_REQUIRED');assert.equal(writes,0);assert.equal(providers,0);
 }finally{northStore.query=old.query;globalThis.fetch=old.fetch;if(old.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old.secret;}
});


test('North cannot open a second checkout for a Commerce attempt, including expired or uncertain attempts',async()=>{
 for(const kind of ['order','onlineorder','invoice'])for(const state of ['open','uncertain','review_required','paid']){
  const input={kind,id:'target',merchantId:'merchant',amount:10};
  const db={query:async(sql,args)=>{
   assert.ok(!sql.includes('FOR UPDATE'),'overlap check must not deadlock the primary target lock');
   if(sql.includes('FROM paypal_payment_attempts'))return [[]];
   if(sql.includes('FROM card_gateway_availability'))return [[{provider:'north',enabled:1,version:0}]];if(sql.includes('FROM moonpay_commerce_attempts')){assert.deepEqual(args,[kind+':target']);return [[{id:'commerce',merchant_id:'merchant',state}]];}
   if(sql.startsWith('SELECT id,record_json'))return [[{id:'target',record_json:{merchant_id:'merchant',total:10,amount:10}}]];
   throw Error('Unexpected query');
  }};
  await assert.rejects(assertNoPendingSolanaPayment(input,db),e=>e.status===409&&e.code==='COMMERCE_PAYMENT_PENDING');
 }
});
