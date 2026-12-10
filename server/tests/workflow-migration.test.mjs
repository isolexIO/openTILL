import {stripeRetirement,retiredStripePath} from '../stripe-retirement.js';
import northPaymentRoutes from '../north-payment-routes.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import pool from '../db.js';
import operations,{receiptHtml} from '../operational-workflows.js';
import stripeRoutes,{returnUrl} from '../stripe-setup-workflows.js';
import solanaRoutes from '../solana-read-workflows.js';
import communicationRoutes from '../communication-workflows.js';
import invoiceRoutes,{invoiceCents} from '../invoice-workflows.js';
import walletLinkRoutes from '../wallet-link-workflows.js';
import merchantAccountRoutes from '../merchant-account-workflows.js';
import mobileRoutes,{priceMobileOrder} from '../mobile-workflows.js';
import checkoutRoutes from '../checkout-workflows.js';
import domainRoutes from '../domain-workflows.js';
import solanaPayRoutes,{paymentMatches} from '../solana-pay-workflows.js';
import {scope} from '../workflow-store.js';
import {seedBrochure,brochureContent} from '../brochure-content.js';

test('membership checks reject cross-tenant and unrelated roles',()=>{
  const req={user:{role:'merchant_owner',profile:{merchant_id:'own'}}};
  scope(req,'merchant','own');
  assert.throws(()=>scope(req,'merchant','other'),{status:403});
  assert.throws(()=>scope({user:{role:'customer',profile:{merchant_id:'own'}}},'merchant','own'),{status:403});
  assert.throws(()=>scope({},'merchant','own'),{status:401});
});
test('Stripe return URLs reject off-site and credential-bearing URLs',()=>{
  assert.equal(returnUrl('https://node1.opentill.io/Settings'),'https://node1.opentill.io/Settings');
  assert.throws(()=>returnUrl('https://evil.example/Settings'),{status:400});
  assert.throws(()=>returnUrl('https://user:pass@main.opentill.io/Settings'),{status:400});
});
test('invoice amounts reject rounding ambiguity, zero, negative, and nonfinite values',()=>{
  assert.equal(invoiceCents(12.34),1234);
  for(const value of [0,-1,1.001,Infinity,'not-money'])assert.throws(()=>invoiceCents(value),{status:409});
});
test('receipt rendering escapes stored item and merchant HTML and omits customer information',()=>{
  const html=receiptHtml({id:'id',items:[{name:'<img src=x onerror=alert(1)>',price:2,quantity:2}],total:4,customer_email:'private@example.com'},{business_name:'<script>bad</script>'});
  assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('private@example.com'));assert.ok(html.includes('$4.00'));
});
test('brochure initializer seeds once and preserves administrator changes',async()=>{
  let saved=null,queries=[];
  const db={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},query:async(sql,args)=>{queries.push(sql);if(sql.includes('GET_LOCK'))return [[{acquired:1}]];if(sql.startsWith('SELECT id'))return [saved?[{id:saved.id}]:[]];if(sql.startsWith('INSERT INTO'))saved=JSON.parse(args[2]);return [[]];}};
  const mock={getConnection:async()=>db};await seedBrochure(mock);assert.equal(saved.sections.length,brochureContent.sections.length);saved.title='Admin edit';await seedBrochure(mock);assert.equal(saved.title,'Admin edit');assert.equal(queries.filter(s=>s.startsWith('INSERT INTO')).length,1);
});
test('workflow routes validate permissions before provider calls; QR generation is operational',async()=>{
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{if(req.headers['x-test-user'])req.user={id:'test',role:'merchant_owner',profile:{merchant_id:'own'}};next();});
  app.use(stripeRetirement,northPaymentRoutes,operations,solanaRoutes,communicationRoutes,invoiceRoutes,walletLinkRoutes,merchantAccountRoutes,mobileRoutes,domainRoutes,solanaPayRoutes,checkoutRoutes);
  app.use((e,_req,res,_next)=>res.status(e.status||500).json({error:e.message}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const oldQuery=pool.query,oldConnection=pool.getConnection;pool.query=async(sql)=>{if(sql.startsWith('SELECT'))return [[]];throw Error('Unexpected database write during authorization test');};
  pool.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},query:(...args)=>pool.query(...args)});
  const expected=name=>retiredStripePath('/api/functions/'+name)||['createTerminalConnectionToken','setupReaderDeposit','confirmReaderDeposit'].includes(name)?410:401;
  const post=(name,body={},auth=false)=>fetch(base+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{'x-test-user':'yes'}:{})},body:JSON.stringify(body)});
  try{
    for(const name of ['manageLead','createMerchantStripeConnect','setupStripeTerminal','registerStripeReader','createTerminalConnectionToken','sendEmail','broadcastSolanaTx','createMerchantAccount','activateMerchant','deleteMerchant','clearDemoMenu','linkWalletToUser','unlinkWalletFromUser','generateSubscriptionInvoice'])assert.equal((await post(name)).status,expected(name),name);
    assert.equal((await post('createMerchantStripeConnect',{merchant_id:'other'},true)).status,410);
    assert.equal((await post('manageLead',{dealer_id:'other',action:'list'},true)).status,403);
    assert.equal((await post('getPublicReceipt',{order_id:'1'})).status,404);
    assert.equal((await post('generateSolanaPayQR',{paymentUrl:'javascript:alert(1)'})).status,400);
    const qr=await post('generateSolanaPayQR',{paymentUrl:'solana:11111111111111111111111111111111?amount=1'});assert.equal(qr.status,200);assert.match((await qr.json()).qrCodeDataUrl,/^data:image\/png;base64,/);
    assert.equal((await post('broadcastSolanaTx',{serializedTx:'not-base64'},true)).status,400);
    assert.equal((await post('createMerchantAccount',{},true)).status,403);
    assert.equal((await post('linkWalletToUser',{user_id:'someone-else'},true)).status,403);
    for(const name of ['verifyCustomDomain','assignEntitySubdomain','manageStationMobile'])assert.equal((await post(name)).status,expected(name),name);
    for(const name of ['createWalletCheckoutSession','confirmWalletCheckout','setupReaderDeposit','confirmReaderDeposit'])assert.equal((await post(name)).status,expected(name),name);
    for(const name of ['resolveMobileStation','createMobileOrder','completeMobileOrder','createMobileStripeCheckout'])assert.equal((await post(name)).status,expected(name),name);
  }finally{pool.query=oldQuery;pool.getConnection=oldConnection;server.close();await once(server,'close');}
});

test('mobile order pricing uses catalog prices and rejects forged totals and unauthorized discounts',()=>{
 const products=[{id:'p',price:10,name:'Item'}],input={items:[{product_id:'p',quantity:2,unit_price:0.01}],payment_method:'cash',total:21.6};
 assert.equal(priceMobileOrder(input,products,{},{}).total,21.6);
 for(const total of [undefined,'invalid',0,0.02])assert.throws(()=>priceMobileOrder({...input,total},products,{},{}),{status:409});
 assert.throws(()=>priceMobileOrder({...input,discount_amount:2},products,{},{}),{status:403});
});
test('Solana payment verification rejects underpayment, missing reference, expired, or failed transactions',()=>{
 const now=Date.now(),intent={created_date:new Date(now-10000).toISOString(),expires_at:new Date(now+60000).toISOString(),reference:'ref',recipient:'recipient',raw_amount:'100'};
 const tx={blockTime:Math.floor(now/1000),transaction:{message:{accountKeys:['ref','recipient']}},meta:{err:null,preBalances:[0,0],postBalances:[0,100]}};
 assert.equal(paymentMatches(intent,tx),true);
 assert.equal(paymentMatches(intent,{...tx,meta:{...tx.meta,postBalances:[0,99]}}),false);
 assert.equal(paymentMatches({...intent,reference:'other'},tx),false);
 assert.equal(paymentMatches(intent,{...tx,blockTime:Math.floor(now/1000)+120}),false);
 assert.equal(paymentMatches(intent,{...tx,meta:{...tx.meta,err:{failure:true}}}),false);
});
test.after(async()=>{await pool.end();});
