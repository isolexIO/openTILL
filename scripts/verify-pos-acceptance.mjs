#!/usr/bin/env node
/** Safe POS acceptance preflight. No POST/PUT/PATCH/DELETE requests. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
const dir=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const read=path=>readFileSync(resolve(dir,path),'utf8');
let failures=0, checks=0;
function test(label,fn){checks++;try{fn();console.log('PASS',label)}catch(e){failures++;console.error('FAIL',label, e.message)}}
const order=read('server/display-order-routes.js');
const pairing=read('server/device-pairing-routes.js');
const customer=read('src/pages/CustomerDisplay.jsx');
const webhook=read('server/stripe-webhook-routes.js');
const reconciliation=read('server/stripe-reconciliation-routes.js');
const payment=read('server/pos-payment-status-routes.js');
const kitchen=read('src/pages/KitchenDisplay.jsx');
test('order updates use transactional row lock',()=>assert.match(order,/FOR UPDATE/));
test('order updates check merchant and station',()=>assert.match(order,/order\.merchant_id[\s\S]*order\.station_id/));
test('order payment completion cannot be self-reported',()=>assert.match(order,/Payment completion requires a verified payment/));
test('tip amount validates money precision',()=>assert.match(order,/Invalid tip or order pricing/));
test('device token comparison constant time',()=>assert.match(order,/timingSafeEqual/));
test('pairing expiration checked',()=>assert.match(pairing,/expires_at/));
test('pairing token renewal implemented',()=>assert.match(pairing,/renewDevicePairing/));
test('paired-only display feature flag exists',()=>assert.match(customer,/VITE_CHIPS_REQUIRE_CUSTOMER_PAIRING/));
test('customer display supports renewal',()=>assert.match(customer,/renewDevicePairing/));
test('kitchen display source exists',()=>assert.ok(kitchen.length>100));
test('Stripe webhook signature verification exists',()=>assert.match(webhook,/Invalid Stripe webhook signature/));
test('reconciliation routes exist',()=>assert.ok(reconciliation.length>100));
test('payment status routes exist',()=>assert.ok(payment.length>100));
const base=process.env.OT_ACCEPTANCE_URL;
if(base){
 const target=new URL(base);
 if(target.protocol!=='https:' && !(target.hostname==='127.0.0.1'||target.hostname==='localhost')){
  console.error('FAIL Only HTTPS or local HTTP targets allowed');process.exit(2);
 }
 const probes=[
  ['/api/merchant/chips/permissions?merchant_id=invalid',[401,403]],
  ['/api/merchant/chips/feature-check?merchant_id=invalid&chip_id=kitchen_display',[401,403]],
  ['/api/functions/pairedDisplayIdentity?pairing_id=00000000-0000-0000-0000-000000000000',[401,403]],
  ['/api/functions/pairedDisplayConfig?pairing_id=00000000-0000-0000-0000-000000000000',[401,403]],
 ];
 for(const [path,expected] of probes){
  checks++;
  try{
   const controller=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),6000);
   let response;
   try{response=await fetch(new URL(path,target),{method:'GET',redirect:'manual',cache:'no-store',signal:controller.signal});}
   finally{clearTimeout(timeout)}
   if(!expected.includes(response.status))throw Error(`HTTP ${response.status}, expected ${expected.join('/')}`);
   console.log('PASS unauthorized GET',path,response.status);
  }catch(e){failures++;console.error('FAIL unauthorized GET',path,e.message)}
 }
}else console.log('SKIP live read-only probes (set OT_ACCEPTANCE_URL=https://staging.example)');
console.log(`RESULT ${checks-failures}/${checks} passed; ${failures} failed`);
if(failures)process.exitCode=1;
