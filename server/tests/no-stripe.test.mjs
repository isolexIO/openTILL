import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {stripe} from '../stripe-setup-workflows.js';
import {stripeRetirement,retiredStripePath} from '../stripe-retirement.js';
import payoutRouter from '../duc-platform-payout-routes.js';
after(async()=>{await pool.end();await northStore.end();});
test('Stripe transport is permanently retired even when credentials exist',async()=>{const old={fetch:globalThis.fetch,key:process.env.STRIPE_SECRET_KEY};let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Must never request Stripe');};process.env.STRIPE_SECRET_KEY='test-unused';try{await assert.rejects(stripe('accounts'),e=>e.status===410&&e.code==='STRIPE_RETIRED');assert.equal(calls,0);}finally{globalThis.fetch=old.fetch;if(old.key===undefined)delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=old.key;}});
test('legacy Stripe aliases remain blocked while dedicated merchant routes and signed webhook are restored',()=>{for(const p of ['/api/functions/createBuilderStripeConnect','/api/functions/initStripeConnect','/api/functions/confirmWalletCheckout','/api/functions/confirmInvoicePayment','/api/functions/verifyEntityIdentity','/api/functions/triggerManualPayout'])assert.ok(retiredStripePath(p));for(const p of ['/api/webhooks/stripe','/api/merchant/stripe/status','/api/functions/createWalletCheckoutSession','/api/functions/confirmNorthInvoicePayment','/api/functions/confirmDUCSubscriptionPayment','/api/functions/requestDUCPlatformPayoutReview'])assert.ok(!retiredStripePath(p));});
test('legacy Stripe payment routes stay unmounted while authorized Identity remains available',()=>{
 const source=fs.readFileSync(new URL('../index.js',import.meta.url),'utf8');
 // Identity is intentionally mounted under ambassador-payments; it cannot
 // re-enable the legacy merchant charging, Connect or transfer workflows.
 assert.match(source,/app\.use\(stripeRetirement\);/);
 assert.match(source,/app\.use\(ambassadorStripeRoutes\);/);
 assert.ok(source.indexOf('app.use(stripeRetirement);')<source.indexOf('app.use(ambassadorStripeRoutes);'));
 const mounts=source.replace('app.use(stripeRetirement);','').replace('app.use(ambassadorStripeRoutes);','').replace('app.use(stripeMerchantRoutes);','').replace('app.use(stripePOSPINRoutes);','').replace("app.use('/api/webhooks/stripe',createStripeMerchantWebhook());",'');
 assert.ok(!/app\.use\([^\n]*stripe/i.test(mounts),'No additional Stripe router may be mounted');
 const retiredModules=['stripe-payment-routes','stripe-connect-status-routes','stripe-setup-workflows','stripe-webhook-routes','stripe-webhook-report-routes','stripe-reconciliation-routes','stripe-reconciliation-worker-routes'];
 for(const name of retiredModules)assert.ok(!source.includes("'./"+name+".js'")&&!source.includes('"./'+name+'.js"'),'Legacy Stripe module must remain unimported: '+name);
 assert.equal(retiredStripePath('/api/ambassador-payments/identity'),false);
 for(const path of ['/api/functions/createStripePaymentIntent','/api/functions/initStripeConnect','/api/functions/triggerManualPayout'])assert.equal(retiredStripePath(path),true);
 const job=fs.readFileSync(new URL('../jobs/stripe-reconciliation.js',import.meta.url),'utf8');
 assert.ok(job.includes('if (true /* Stripe retired: never contact the provider */)'));
});
test('DUC payout reviews use the authenticated owner and verified wallet; they never execute transfers',async()=>{
 const old={query:pool.query,conn:pool.getConnection};const wallet='11111111111111111111111111111111';let proof=true,request=null,audits=0,failAudit=false;
 async function query(sql,v){if(sql.includes('FROM users'))return [[{id:'u1',role:'builder',status:'active',profile:{smpf_wallet_address:wallet}}]];if(sql.includes('FROM entity_records'))return [[{id:'b1',record_json:{id:'b1',user_id:'u1',status:'approved'}}]];if(sql.includes('FROM user_wallets'))return [proof?[{wallet_address:wallet}]:[]];if(sql.startsWith('INSERT IGNORE INTO duc_platform')){request||={id:v[0],user_id:v[1],subject_type:v[2],subject_id:v[3],wallet_address:v[4],status:'awaiting_earnings_review'};return [{}];}if(sql.includes('FROM duc_platform_payout_requests'))return [request?[request]:[]];if(sql.includes('INSERT INTO audit_logs')){if(failAudit)throw Error('audit unavailable');audits++;return [{}];}throw Error('Unexpected financial mutation '+sql);}
 pool.query=query;pool.getConnection=async()=>{let prior;return {query,beginTransaction:async()=>{prior=structuredClone(request);},commit:async()=>{},rollback:async()=>{request=prior;},release:()=>{}};};
 const app=express();app.use(express.json());app.use(stripeRetirement);app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'u1',role:req.headers['x-role']};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(payoutRouter);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body={},role='builder',preview=false){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{assert.equal((await post('getDUCPlatformPayoutStatus',{},null)).status,401);assert.equal((await post('getDUCPlatformPayoutStatus',{},'builder',true)).status,403);assert.equal((await post('getDUCPlatformPayoutQueue')).status,403);proof=false;assert.equal((await post('requestDUCPlatformPayoutReview')).status,409);proof=true;assert.equal((await post('requestDUCPlatformPayoutReview',{wallet_address:'attacker'})).status,400);assert.equal((await post('requestDUCPlatformPayoutReview',{amount:1000})).status,400);failAudit=true;assert.equal((await post('requestDUCPlatformPayoutReview')).status,500);assert.equal(request,null);failAudit=false;const first=await post('requestDUCPlatformPayoutReview');assert.equal(first.status,200);const again=await post('requestDUCPlatformPayoutReview');assert.equal(first.body.request.id,again.body.request.id);assert.equal(request.wallet_address,wallet);assert.equal(request.status,'awaiting_earnings_review');const status=await post('getDUCPlatformPayoutStatus');assert.equal(status.body.execution_enabled,false);assert.equal(audits,2);assert.equal((await post('createBuilderStripeConnect')).status,410);}finally{pool.query=old.query;pool.getConnection=old.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
