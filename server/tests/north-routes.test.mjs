import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import router from '../north-payment-routes.js';
test('North routes fail closed for unauthenticated, cross-merchant, preview and retired card flows',async()=>{
 const app=express();app.use(express.json());app.use((req,res,next)=>{const kind=req.headers['x-fixture'];if(kind)req.user={id:'fixture-user',role:kind==='admin'?'super_admin':'merchant_owner',merchant_id:'own',profile:{merchant_id:'own'}};if(kind==='preview')req.merchantPreview=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));app.use((req,res)=>res.status(404).json({error:'not handled'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body,kind){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(kind?{'x-fixture':kind}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 // No database or provider request may be reached by unauthorized callers.
 const oldNorth=northStore.query;northStore.query=async()=>[[]];
 const old=pool.getConnection;pool.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},query:async()=>{throw new Error('Unexpected database access');}});
 try{
 assert.equal((await post('createWalletCheckoutSession',{})).status,401);
 assert.equal((await post('createWalletCheckoutSession',{merchantId:'other'},'owner')).status,403);
 assert.equal((await post('createWalletCheckoutSession',{merchantId:'own'},'preview')).status,403);
 assert.equal((await post('getNorthPaymentStatus',{merchant_id:'other'},'owner')).status,403);
 const ready=await post('getNorthPaymentStatus',{merchant_id:'own'},'owner');assert.equal(ready.status,200);assert.equal(ready.body.provider,'north');assert.equal(ready.body.configured,false);
 for(const name of ['createStripePaymentIntent','createMerchantStripeConnect','setupStripeTerminal','registerStripeReader','createTerminalConnectionToken','setupReaderDeposit','createStripeIdentitySession'])assert.equal((await post(name,{},'owner')).status,410);
 for(const name of ['createAmbassadorStripeConnect','createBuilderStripeConnect','initStripeConnect','refreshStripeConnectOnboarding','checkStripeConnectStatus','confirmWalletCheckout','confirmInvoicePayment'])assert.equal((await post(name,{},'owner')).status,404,name+' must pass through to existing payout/historical handlers');
 }finally{northStore.query=oldNorth;await northStore.end();pool.getConnection=old;server.closeAllConnections();await new Promise(r=>server.close(r));await pool.end();}
});
