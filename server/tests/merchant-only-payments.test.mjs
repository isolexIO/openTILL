import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {Connection,PublicKey} from '@solana/web3.js';
import {MintLayout,TOKEN_PROGRAM_ID} from '@solana/spl-token';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {northReadiness,requireNorthConfig,createNorthSession,confirmNorthSession} from '../north-payments.js';
import northRoutes from '../north-payment-routes.js';
import management from '../north-management-routes.js';
import channelRoutes from '../north-channel-routes.js';
import invoiceRoutes from '../invoice-workflows.js';
import ducRoutes,{ducQuoteAmount,ducReceiptMatches,applyDUCSubscriptionReceipt,subscriptionMonthEnd,grossDUCForNet} from '../duc-subscription-routes.js';
import {transaction} from '../workflow-store.js';
after(async()=>{await pool.end();await northStore.end();});
test('North cannot load, create or confirm platform processing even when explicitly requested',async()=>{
 const old=northStore.query;northStore.query=async()=>{throw Error('No database/provider access permitted');};
 try{assert.equal((await northReadiness('platform')).provider,'duc');for(const fn of [()=>requireNorthConfig('platform'),()=>createNorthSession({platform:true,merchantId:'m1'}),()=>createNorthSession({merchantId:'platform'}),()=>confirmNorthSession({platform:true,merchantId:'m1'})])await assert.rejects(fn(),/support invoice/);}finally{northStore.query=old;}
});
const q={id:'quote1',reference:'unique-ref',invoice_id:'i1',merchant_id:'m1',mint:'duc-mint',recipient:'vault',program:'token-program',decimals:2,raw_amount:'1000',amount:'10',usd_amount:10,created_date:'2026-11-11T12:00:00Z',expires_at:'2026-11-11T12:15:00Z'};
const tx=()=>({blockTime:Date.parse('2026-11-11T12:01:00Z')/1000,transaction:{message:{accountKeys:['payer','unique-ref']}},meta:{err:null,preTokenBalances:[{accountIndex:2,mint:'duc-mint',uiTokenAmount:{amount:'200'}}],postTokenBalances:[{accountIndex:2,owner:'vault',mint:'duc-mint',programId:'token-program',uiTokenAmount:{amount:'1200',decimals:2}}]}});
test('DUC verification binds reference, mint, vault, program, net receipt and quote time window',()=>{
 assert.equal(ducReceiptMatches(q,tx()),true);
 for(const change of [t=>t.meta.err='failed',t=>t.transaction.message.accountKeys=['wrong-ref'],t=>t.meta.postTokenBalances[0].mint='other',t=>t.meta.postTokenBalances[0].owner='other',t=>t.meta.postTokenBalances[0].programId='other',t=>t.meta.postTokenBalances[0].uiTokenAmount.amount='1199',t=>t.meta.postTokenBalances[0].uiTokenAmount.decimals=9,t=>t.blockTime=Date.parse(q.expires_at)/1000+1,t=>t.blockTime=Date.parse(q.created_date)/1000-1,t=>t.blockTime=null]){const t=tx();change(t);assert.equal(ducReceiptMatches(q,t),false);}
});
test('DUC quotes round up without accepting unsupported precision, missing prices or invalid amounts',()=>{assert.equal(ducQuoteAmount(10,{usd_per_duc:'0.4'},2),2500n);assert.equal(ducQuoteAmount(1,{usd_per_duc:'0.3'},2),334n);for(const args of [[0,{usd_per_duc:'1'},2],[10,{usd_per_duc:'0'},2],[10,null,2],[10,{usd_per_duc:'1'},12],[99999999999,{usd_per_duc:'1'},9]])assert.throws(()=>ducQuoteAmount(...args));});
test('subscription calendar periods clamp month ends',()=>{assert.equal(subscriptionMonthEnd('2026-01-31T12:00:00Z').toISOString(),'2026-02-28T12:00:00.000Z');assert.equal(subscriptionMonthEnd('2028-01-31T12:00:00Z').toISOString(),'2028-02-29T12:00:00.000Z');});
function fixture(){const records=new Map();const set=(e,r)=>records.set(e+':'+r.id,structuredClone(r));set('Invoice',{id:'i1',merchant_id:'m1',invoice_type:'subscription_plan_change',to_plan:'pro',amount:10,status:'pending',pay_token:'a'.repeat(64)});set('Merchant',{id:'m1',status:'active',subscription_plan:'free'});set('DUCSubscriptionQuote',q);let audits=0;
 const db={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},query:async(sql,v)=>{if(sql.startsWith('CREATE TABLE IF NOT EXISTS site_support_'))return [{}];if(sql.includes('audit_logs')){audits++;return [{}];}if(sql.startsWith('SELECT id,record_json')){const rows=[...records.entries()].filter(([k,r])=>k.startsWith(v[0]+':')&&(v.length===1||r.id===v[1])).map(([,r])=>({id:r.id,record_json:JSON.stringify(r)}));return [rows];}if(sql.startsWith('INSERT INTO entity_records')){const r=JSON.parse(v[2]);assert.ok(!records.has(v[0]+':'+v[1]),'unique receipt/record insert');set(v[0],r);return [{}];}if(sql.startsWith('UPDATE entity_records')){set(v[1],JSON.parse(v[0]));return [{}];}throw Error('Unexpected SQL: '+sql);}};return {db,records,set,audits:()=>audits};}
test('verified DUC settlement activates one invoice, records the receipt and is idempotent',async()=>{const f=fixture(),i=f.records.get('Invoice:i1');const r=await applyDUCSubscriptionReceipt(f.db,{ip:'fixture'},i,q,'signature1');assert.equal(r.status,'paid');assert.equal(f.records.get('Merchant:m1').subscription_plan,'pro');assert.equal(f.records.get('Invoice:i1').payment_provider,'duc');assert.equal([...f.records.keys()].filter(k=>k.startsWith('Subscription:')).length,1);assert.equal(f.audits(),1);await applyDUCSubscriptionReceipt(f.db,{},i,q,'signature1');assert.equal(f.audits(),1);});
test('settlement rejects reused transactions, changed invoices, wrong merchants and cancelled invoices',async()=>{
 for(const mutation of [f=>f.set('SolanaPaymentReceipt',{id:'signature1',reference:'other'}),f=>{f.records.get('Invoice:i1').amount=11;},f=>{f.records.get('Invoice:i1').merchant_id='other';},f=>{f.records.get('Invoice:i1').status='cancelled';},f=>{f.records.get('Merchant:m1').is_demo=true;}]){const f=fixture();mutation(f);await assert.rejects(applyDUCSubscriptionReceipt(f.db,{},f.records.get('Invoice:i1'),q,'signature1'));assert.notEqual(f.records.get('Invoice:i1').status,'paid');assert.equal(f.audits(),0);}
});
test('card routes reject subscription invoices and platform configuration; DUC routes require exact paylinks',async()=>{
 const old={query:pool.query,conn:pool.getConnection,nq:northStore.query};const f=fixture();pool.query=f.db.query;pool.getConnection=async()=>f.db;northStore.query=async()=>{throw Error('No North provider access permitted');};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'fixture',role:req.headers['x-role'],merchant_id:'m1',profile:{merchant_id:'m1'}};next();});app.use(ducRoutes);app.use(northRoutes);app.use(management);app.use(channelRoutes);app.use(invoiceRoutes);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body,role){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{})},body:JSON.stringify(body)});await r.text();return r.status;}
 try{const b={invoice_id:'i1',token:'a'.repeat(64)};for(const name of ['createInvoiceCheckoutSession','confirmNorthInvoicePayment','confirmInvoicePayment'])assert.equal(await post(name,b),409,name);for(const name of ['saveNorthMerchantConfig','saveNorthChannels','getNorthPaymentReport'])assert.equal(await post(name,{merchant_id:'platform'},'super_admin'),403,name);for(const name of ['createDUCSubscriptionCheckout','confirmDUCSubscriptionPayment'])assert.equal(await post(name,{invoice_id:'i1',token:'wrong'}),404);assert.equal(await post('confirmDUCSubscriptionPayment',{...b,reference:'foreign'}),404);assert.equal(await post('generateSubscriptionInvoice',{merchantId:'m1',newPlan:'pro'}),401);assert.equal(await post('generateSubscriptionInvoice',{merchantId:'m1',newPlan:'pro'},'customer'),403);}finally{pool.query=old.query;pool.getConnection=old.conn;northStore.query=old.nq;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('DUC checkout quotes the vault and settles only after finalized RPC verification, without a card provider',async()=>{
 const f=fixture(),vault='11111111111111111111111111111111',mint=process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
 f.set('DUCVaultSettings',{id:'global',central_vault_wallet:vault,duc_mint_address:mint,network:'mainnet-beta'});
 const old={query:pool.query,conn:pool.getConnection,fetch:globalThis.fetch,account:Connection.prototype.getAccountInfo,signatures:Connection.prototype.getSignaturesForAddress,parsed:Connection.prototype.getParsedTransaction};
 const originalQuery=f.db.query;f.db.query=async(sql,v)=>(sql.includes('FROM north_payment_attempts')||sql.includes('site_support_'))?[[]]:originalQuery(sql,v);pool.query=f.db.query;pool.getConnection=async()=>f.db;
 const bytes=Buffer.alloc(MintLayout.span);MintLayout.encode({mintAuthorityOption:0,mintAuthority:PublicKey.default,supply:1000000n,decimals:2,isInitialized:true,freezeAuthorityOption:0,freezeAuthority:PublicKey.default},bytes);
 Connection.prototype.getAccountInfo=async()=>({owner:TOKEN_PROGRAM_ID,data:bytes});
 let marketRequests=0;globalThis.fetch=async url=>{assert.match(String(url),/api\.geckoterminal\.com/);marketRequests++;return {ok:true,json:async()=>({data:{type:'simple_token_price',attributes:{token_prices:{[mint]:'2'}}}})};};
 let ref,verified=false;
 Connection.prototype.getSignaturesForAddress=async(_key,_options,commitment)=>{assert.equal(commitment,'finalized');return [{signature:'finalized-signature',err:null}];};
 Connection.prototype.getParsedTransaction=async(signature,options)=>{assert.equal(options.commitment,'finalized');assert.equal(signature,'finalized-signature');if(!verified)return null;return {blockTime:Math.floor(Date.now()/1000),transaction:{message:{accountKeys:[ref]}},meta:{err:null,preTokenBalances:[],postTokenBalances:[{accountIndex:1,owner:vault,mint,programId:TOKEN_PROGRAM_ID.toBase58(),uiTokenAmount:{amount:'500',decimals:2}}]}};};
 const app=express();app.use(express.json());app.use(ducRoutes);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const nativeFetch=old.fetch;
 async function post(name,body){const r=await nativeFetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{const body={invoice_id:'i1',token:'a'.repeat(64)},first=await post('createDUCSubscriptionCheckout',body);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.quote.amount,'5');assert.equal(first.body.quote.duc_per_usd,'0.5');assert.equal(first.body.quote.usd_per_duc,'2');assert.equal(first.body.quote.rate_source,'coingecko_onchain');const remaining=Date.parse(first.body.quote.expires_at)-Date.now();assert.ok(remaining>295000&&remaining<=300000,'subscription quote has a five-minute payment window');assert.equal(first.body.quote.recipient,vault);ref=first.body.quote.reference;assert.match(first.body.quote.payment_url,/spl-token=/);globalThis.fetch=async()=>{throw Error('Market unavailable after quote creation');};assert.equal((await post('createDUCSubscriptionCheckout',body)).body.quote.reference,ref,'reuses an unexpired quote even when the market is unavailable');assert.equal(marketRequests,1);assert.equal((await post('confirmDUCSubscriptionPayment',{...body,reference:ref})).body.status,'pending');assert.equal(f.records.get('Invoice:i1').status,'pending');verified=true;assert.equal((await post('confirmDUCSubscriptionPayment',{...body,reference:ref})).body.status,'paid');assert.equal(f.records.get('Merchant:m1').subscription_plan,'pro');assert.equal(f.records.get('Invoice:i1').duc_signature,'finalized-signature');assert.equal((await post('confirmDUCSubscriptionPayment',{...body,reference:ref})).body.status,'paid');assert.equal([...f.records.keys()].filter(k=>k.startsWith('SolanaPaymentReceipt:')).length,1);}finally{pool.query=old.query;pool.getConnection=old.conn;globalThis.fetch=old.fetch;Connection.prototype.getAccountInfo=old.account;Connection.prototype.getSignaturesForAddress=old.signatures;Connection.prototype.getParsedTransaction=old.parsed;server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('Token-2022 transfer fees preserve the quoted net vault receipt',()=>{assert.equal(grossDUCForNet(1000n,null),1000n);assert.equal(grossDUCForNet(1000n,{transferFeeBasisPoints:100,maximumFee:100n}),1011n);assert.equal(grossDUCForNet(1000n,{transferFeeBasisPoints:100,maximumFee:2n}),1002n);});

test('support plan invoice keeps Stripe independent of merchant settings and preserves the verified receipt',async t=>{
 const f=fixture(),{default:readRoutes}=await import('../north-invoice-routes.js');
 const app=express();app.use(express.json());
 app.use((req,res,next)=>{req.user={id:'u',role:'merchant_owner',merchant_id:'m1'};next();});
 app.use(invoiceRoutes);app.use(readRoutes);
 app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(()=>{server.closeAllConnections();server.close();});
 const post=async (action,body)=>{
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/functions/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   return {status:res.status,body:await res.json()};
 };
 const db={...f.db,query:async(sql,v)=>{
   if(sql.includes('JSON_EXTRACT')){
     assert.deepEqual(v,['Invoice','m1','subscription_plan_change','support','pending']);
     return [[...f.records.values()].filter(i=>i.to_plan==='support'&&i.status==='pending').map(i=>({id:i.id,record_json:i}))];
   }
   return f.db.query(sql,v);
 }};
 t.mock.method(pool,'query',db.query);t.mock.method(pool,'getConnection',async()=>db);
 const plan={id:'s',name:'Support',plan_id:'support',price_monthly:20,is_active:false};
 f.set('SubscriptionPlan',plan);
 const create=()=>post('generateSubscriptionInvoice',{merchantId:'m1',newPlan:'support',amount:1});
 assert.equal((await create()).status,400);
 f.set('SubscriptionPlan',{...plan,is_active:true});
 const first=(await create()).body.invoice;
 assert.equal(first.amount,20);assert.equal(first.payment_provider,null);assert.match(first.notes,/Stripe/);
 const get=token=>post('getInvoicePublic',{invoice_id:first.id,token});
 assert.equal((await get('invalid')).status,404);
 f.set('Invoice',{...first,site_attempt_id:'already-started'});
 assert.equal((await create()).body.invoice.id,first.id);
 const pending=(await get(first.pay_token)).body;
 assert.equal(pending.invoice.processing,true);assert.equal(pending.invoice.payment_provider,null);
 assert.equal(pending.invoice.merchant_id,undefined);assert.equal(pending.invoice.pay_token,undefined);
 assert.equal(pending.recurring,null);assert.equal(pending.solana_pay.enabled,false);
 f.set('Invoice',{...first,status:'paid',payment_provider:'stripe_site'});
 const paid=(await get(first.pay_token)).body.invoice;
 assert.equal(paid.status,'paid');assert.equal(paid.payment_provider,'stripe_site');
});
