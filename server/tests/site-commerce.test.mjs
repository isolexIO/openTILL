import test from 'node:test';
import assert from 'node:assert/strict';
import {charge,chainTx,currency,paylink,sampleAttempt} from './moonpay-commerce-api.test.mjs';
import {siteApi,siteAmount,verifySiteProfile,connectSiteApi,summary,mainSiteRequest,manageSite,createSiteCharge,inspectSiteCharge,siteView} from '../site-commerce.js';
import {siteChip,reconcile} from '../chip-purchase-routes.js';
import {sitePlan,applyDUCSubscriptionReceipt} from '../duc-subscription-routes.js';
import {siteAd} from '../ad-commerce.js';
import {paidSubscription} from '../chip-commissions.js';
import pool from '../db.js';

const a={...sampleAttempt,fees_confirmed:true};
const profile={...a,apiKey:'example-fixture-key',secret:'example-fixture-secret',verified_at:'fixture'};
const wallet={id:a.wallet_id,publicKey:a.settlement_wallet,blockchainEngineType:'SOL',walletCategory:'PAYOUT'};
const coin={...currency,features:['PAYMENT_RECIPIENT','PAYMENT_PRICING']};
const rpc={getGenesisHash:async()=>'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getParsedTransaction:async()=>chainTx(a)};

test('site prices preserve cents without rounding, minimum bypasses or a DUC conversion',()=>{
 assert.deepEqual(siteAmount('12.34000000'),{raw_amount:'12340000',amount_cents:1234});
 for(const v of [0,'1.009',null,{},NaN,Infinity,'1e3',-1,1000000])assert.throws(()=>siteAmount(v));
});
test('site credentials are direct and sent only to the fixed API host without a merchant impersonation header',async()=>{
 await siteApi(profile,'/wallet/all',undefined,async(url,options)=>{
   assert.equal(url.origin,'https://api.hel.io');assert.equal(options.redirect,'error');
   assert.equal(options.headers['x-merchant-id'],undefined);return new Response('[]');
 });
 await assert.rejects(siteApi(profile,'//example.org'));
 await assert.rejects(siteApi(profile,'/wallet/all',undefined,async()=>{throw Error(profile.secret);}),e=>!e.message.includes(profile.secret));
});
test('API-only setup accepts an empty wallet list, stores no checkout authority and redacts both keys',async()=>{
 const calls=[];
 const c=await connectSiteApi({...profile,enabled:true,fees_confirmed:true},async(_,path)=>{calls.push(path);return path==='/wallet/all'?[]:[coin];});
 assert.deepEqual(calls,['/wallet/all','/currency/all']);
 assert.equal(c.payout_count,0);assert.equal(c.usdc_ready,true);assert.equal(c.verified_at,undefined);assert.equal(c.enabled,undefined);
 const safe=summary({...c,enabled:false,version:1});
 assert.equal(safe.api_connected,true);assert.equal(safe.configured,false);
 assert.equal(safe.apiKey,undefined);assert.equal(safe.secret,undefined);
 await assert.rejects(connectSiteApi(profile,async()=>({error:'invalid'})));
 await assert.rejects(connectSiteApi(profile,async()=>{throw Error('offline');}));
});
test('site setup rejects missing, duplicate, other-account, connected-only and wrong-chain wallets',async()=>{
 const lookup=(ws,cs=[coin])=>async(_,path)=>path==='/wallet/all'?ws:cs;
 const valid=await verifySiteProfile(profile,lookup([wallet]));
 assert.equal(valid.wallet_id,a.wallet_id);
 for(const ws of [[],[wallet,wallet],[{...wallet,publicKey:'wrong'}],[{...wallet,verified:false}],[{...wallet,companyId:'other'}],
    [{...wallet,walletCategory:'CONNECTED'}],[{...wallet,blockchainEngineType:'ETH'}]])
   await assert.rejects(verifySiteProfile(profile,lookup(ws)));
 await assert.rejects(verifySiteProfile(profile,lookup([wallet],[{...coin,mintAddress:'other'}])));
 await assert.rejects(verifySiteProfile({...profile,apiKey:'pk_test_not_commerce'},lookup([wallet])));
});
test('only main via the local reverse proxy can manage checkout, with an exact browser origin',()=>{
 const probe=(host,origin='https://main.opentill.io',ip='127.0.0.1')=>mainSiteRequest({socket:{remoteAddress:ip},get:k=>({'X-Forwarded-Host':host,Host:'127.0.0.1:3006',Origin:origin})[k]});
 assert.equal(probe('main.opentill.io'),true);
 assert.equal(probe('other, main.opentill.io:443'),true);
 assert.equal(probe('main.opentill.io, node1.opentill.io'),false);
 assert.equal(probe('main.opentill.io','https://other.example'),false);
 assert.equal(probe('main.opentill.io',undefined,'192.0.2.1'),false);
 assert.equal(probe(null),false);
});
test('site setup rejects merchants, preview sessions and admin on another origin',async()=>{
 for(const req of [{user:{role:'merchant_owner',status:'active'}},{user:{role:'super_admin',status:'active'},merchantPreview:true},
   {user:{role:'super_admin',status:'active'},get:()=> 'https://other.example'}])
   await assert.rejects(manageSite(req),{status:403});
});
test('only a single-use verified Isolex link can produce a hosted charge',async()=>{
 const url='https://app.hel.io/charge/'+a.charge_token;
 const make=link=>createSiteCharge(a,profile,async(_,path,body)=>{
   if(path.startsWith('/paylink')){assert.equal(body.price,a.raw_amount);assert.equal(body.maxTransactions,1);return link;}
   assert.equal(body.paymentRequestId,a.paylink_id);return {pageUrl:url,id:a.charge_id};
 },async(o,changes)=>({...o,...changes}));
 for(const m of [{company:{id:'other'}},{dynamic:true},{price:'100'},{recipients:[]}])await assert.rejects(make({...paylink(a),...m}));
 const ready=await make(paylink(a));
 assert.equal(siteView(ready,true).checkout_url,undefined);
 const open={...ready,state:'open',expires_at_ms:Date.now()+60000};
 assert.equal(siteView(open,true).checkout_url,url+'?cardonly=true');
 assert.equal(siteView(open,false).checkout_url,undefined);
 assert.equal(siteView(open,true).settlement_wallet,undefined);
});
test('provider success also requires a matching, finalized, full net native USDC deposit',async()=>{
 const paid=async()=>charge(a,true);
 assert.equal((await inspectSiteCharge(a,profile,paid,rpc)).status,'paid');
 assert.equal((await inspectSiteCharge(a,profile,paid,{...rpc,getParsedTransaction:async()=>null})).status,'pending');
 assert.equal((await inspectSiteCharge(a,profile,async()=>charge(a,false),rpc)).status,'expired');
 await assert.rejects(inspectSiteCharge({...a,fees_confirmed:false},profile,paid,rpc));
 await assert.rejects(inspectSiteCharge(a,profile,paid,{...rpc,getGenesisHash:async()=>'devnet'}));
 await assert.rejects(inspectSiteCharge(a,profile,paid,{...rpc,getParsedTransaction:async()=>chainTx(a,'1')}));
 await assert.rejects(inspectSiteCharge(a,profile,paid,{...rpc,getParsedTransaction:async()=>{
   const tx=chainTx(a);tx.meta.preTokenBalances=[{...tx.meta.postTokenBalances[0],accountIndex:3}];return tx;}}));
 for(const change of [c=>c.requestAmount='1',c=>c.paylinkTx.meta.recipientPK='other',c=>c.paylinkTx.fee='1',c=>c.token='other']){
   const c=charge(a,true);change(c);await assert.rejects(inspectSiteCharge(a,profile,async()=>c,rpc));
 }
});
function memory(){
 const records=new Map();
 const set=(type,r)=>records.set(type+':'+r.id,structuredClone(r));
 const get=(type,id)=>records.get(type+':'+id);
 const db={query:async(sql,v)=>{
   if(sql.startsWith('SELECT id,record_json'))return [[...records.entries()].filter(([k,r])=>k.startsWith(v[0]+':')&&(v.length===1||r.id===v[1])).map(([,r])=>({id:r.id,record_json:JSON.stringify(r)}))];
   if(sql.startsWith('INSERT INTO entity_records'))set(v[0],JSON.parse(v[2]));
   else if(sql.startsWith('UPDATE entity_records'))set(v[1],JSON.parse(v[0]));
   else if(sql.startsWith('SELECT attempt FROM site_support_billing'))return [[]];
   else if(sql.startsWith('SELECT id FROM north_payment_attempts'))return [[]];
   else if(sql.startsWith('SELECT record_json FROM ad_campaigns'))return [[{record_json:get('campaign',v[0])}]];
   else if(sql.startsWith('UPDATE ad_campaigns'))set('campaign',JSON.parse(v[4]));
   else if(sql.startsWith('INSERT INTO ad_payment_quotes'))set('quote',JSON.parse(v[5]));
   else if(sql.startsWith('UPDATE ad_payment_quotes'))set('quote',JSON.parse(v[2]));
   else if(sql.startsWith('SELECT record_json FROM chip_purchase_orders'))return [[{record_json:get('chip','q')}]];
   else if(sql.startsWith('UPDATE chip_purchase_orders'))set('chip',JSON.parse(v[3]));
   else if(!sql.includes('audit_logs'))throw Error(sql);
   return [{}];
 }};
 return {db,set,get,records};
}
for(const provider of ['moonpay_site','stripe_site']){
const isStripe=provider==='stripe_site';
const a={...sampleAttempt,fees_confirmed:true,...(isStripe?{provider}:{})};
const receipt={status:'paid',signature:isStripe?'stripe:pi_12345678':'4'.repeat(87)};
test(provider+' · support invoice validates the original capability, locks out DUC, and activates one monthly period',async()=>{
 const {db,get,set}=memory(),req={body:{invoice_id:'i',token:'a'.repeat(64)}};
 set('Merchant',{id:'m',status:'active'});
 set('Invoice',{id:'i',merchant_id:'m',invoice_type:'subscription_plan_change',pay_token:req.body.token,to_plan:'plus',amount:25,status:'pending'});
 await assert.rejects(sitePlan.locate(db,{body:{invoice_id:'i',token:'b'.repeat(64)}}));
 const t=await sitePlan.locate(db,req);
 const order={...a,target_id:t.id,owner:t.owner,terms:await sitePlan.reserve(db,req,t,a)};
 assert.equal((await sitePlan.locate(db,req)).attempt,a.id);
 await assert.rejects(applyDUCSubscriptionReceipt(db,req,t.i,{},'duc'));
 await assert.rejects(sitePlan.finish(db,req,{...order,owner:'other'},receipt));
 await sitePlan.finish(db,req,order,receipt);
 assert.equal(get('Invoice','i').payment_provider,provider);assert.equal(get('Merchant','m').subscription_plan,'plus');
 await assert.rejects(sitePlan.finish(db,req,order,receipt));
});
test(provider+' · ad owner pays server-priced placements once and still needs final review',async()=>{
 const {db,set,get}=memory(),req={user:{id:'me',status:'active'},body:{campaign_id:a.id,revision:1,amount:1}};
 set('campaign',{id:a.id,owner_key:'user:me',revision:1,status:'draft',title:'test',placements:[{placement:'home',media_id:'x'},{placement:'wallet',media_id:'y'}]});
 set('AdPlacementSettings',{id:'platform-ad-placements',placements:['home','wallet'].map(id=>({id,enabled:true,usd_price:'15.00',duration_days:7}))});
 await assert.rejects(siteAd.locate(db,{...req,user:{id:'other'}}));
 const target=await siteAd.locate(db,req),terms=await siteAd.reserve(db,req,target,a);
 assert.equal(terms.amount,'30.00');
 const order={...a,target_id:target.id,owner:target.owner,terms};
 await siteAd.finish(db,req,order,receipt);
 assert.equal(get('campaign',a.id).status,'pending_review');assert.equal(get('quote',a.id).status,'paid');assert.equal(get('campaign',a.id).payment_provider,provider);
 await assert.rejects(siteAd.finish(db,req,order,receipt));
});
test(provider+' · paid Chip needs a separate verified NFT, expired mint keeps the paid order and cannot collect twice',async()=>{
 const {db,set,get}=memory(),query=pool.query;
 pool.query=async()=>[{}];
 try{
   const order={...a,owner:'m',user_id:'u',target_id:'c',terms:{amount:'12.34',order:'q',wallet:'w'}};
   set('chip',{id:'q',user_id:'u',merchant_id:'m',chip_id:'c',site_attempt_id:a.id,wallet:'w',usd_amount:'12.34',status:'site_pending',payment_provider:provider});
   await assert.rejects(siteChip.finish(db,{}, {...order,target_id:'other'},receipt));
   await siteChip.finish(db,{},order,receipt);
   const q=get('chip','q');assert.equal(q.status,'site_paid');assert.equal(paidSubscription(q),false);
   await assert.rejects(siteChip.finish(db,{},order,receipt));
   await reconcile(db,{}, {...q,status:'prepared',mint:a.settlement_wallet,last_height:1},{getSignaturesForAddress:async()=>[],getBlockHeight:async()=>10});
   assert.equal(get('chip','q').status,'site_paid');assert.equal(get('chip','q').site_signature,receipt.signature);
   assert.equal(paidSubscription({...q,status:'active',signature:'5'.repeat(87),activated_at:'today',ends_at:'tomorrow',billing_type:'RECURRING',interval:'MONTH',pricing_currency:'USD',recurring:true}),true);
 }finally{pool.query=query;}
});

}
