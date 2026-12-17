import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chipCents,effectiveRate,paidSubscription,reviewChipCommission,saveRate,rateSettings,recheckChipCommission,accrueChipCommission} from '../chip-commissions.js';
import {sourceGateway,verifiedBatch} from '../referral-batches.js';

const now='2026-01-02',q={id:'p',user_id:'mowner',merchant_id:'merchant',status:'active',billing_type:'RECURRING',pricing_currency:'USD',
 interval:'MONTHLY',recurring:true,chip_id:'paypal',signature:'s1',activated_at:now,ends_at:'2026-02-02',usd_amount:'75',payment:{mint:'duc',recipient:'v'},net_units:'1000'};
test('default rate and override are independent of processing residuals and floor once at cents',()=>{
 const def={ambassador_id:'*',share_bps:1000,version:1},custom={ambassador_id:'a',share_bps:1250,version:4};
 assert.equal(chipCents(q.usd_amount,effectiveRate([def,custom],'b').share_bps),750);
 assert.equal(chipCents(q.usd_amount,effectiveRate([def,custom],'a').share_bps),937);
 assert.equal(effectiveRate([def,{...custom,share_bps:0}],'a').share_bps,0);
 assert.equal(effectiveRate([def,{...custom,share_bps:null}],'a').share_bps,1000);
 assert.equal(chipCents('10.99999999',1000),109);
 assert.equal(chipCents('0.00001',1000),0);
 for(const [price,rate] of [['1e2',1000],['-1',1000],['10',10001],['10',-1],['10',0.12]])assert.throws(()=>chipCents(price,rate));
});
test('PayPal and MoonPay subscriptions qualify, neither gateway processes commissionable batches',()=>{
 for(const id of ['paypal','moonpay_commerce']){
  assert.equal(paidSubscription({...q,chip_id:id}),true);
  for(const kind of ['card_residual','card_bonus'])assert.throws(()=>sourceGateway({gateway:id,card_verified:true,kind}));
  assert.throws(()=>verifiedBatch({gateway:id,reference:'stmt01',merchant_id:'m',settled_on:now,net_usd:'1200',status:'settled',verified:true,environment:'live',currency:'USD',tender:'credit_debit'}));
 }
 assert.ok(paidSubscription({...q,renewal:true,interval:'YEARLY'}));
 for(const change of [{recurring:false},{billing_type:'INCLUDED'},{included:true},{is_demo:true},{is_test:true},{refunded:true},{status:'prepared'},{status:'failed'},{status:'submitted'},{billing_type:'FREE'},{billing_type:'ONE_TIME'},{net_units:'0'},{payment:null},{usd_amount:'0'},{signature:''},{pricing_currency:'EUR'}]){
  assert.ok(!paidSubscription({...q,...change}));
 }
});
test('no auto-credit to a self, conflicting or unaudited referrer',async()=>{
 const merchant={id:'merchant',user_id:q.user_id,ambassador_id:'a',status:'active'};
 const ambassador={id:'a',user_id:'owner',status:'active'};
 const ref={referrer_type:'Ambassador',referrer_id:'a',user_id:q.user_id};
 let writes=0;
 for(const opts of [{m:{is_demo:true}},{a:{user_id:q.user_id}},{a:{is_demo:true}},{m:{dealer_id:'other'}},{refs:[ref,ref]},{refs:[]},{refs:[{...ref,referrer_id:'other'}]},{same:true}]){
  const db={async query(sql,args){
   if(sql.includes('FROM entity_records')){const r=args[0]==='Merchant'?{...merchant,...opts.m}:{...ambassador,...opts.a};return [[{id:r.id,record_json:r}]];}
   if(sql.includes('FROM signup_referrals'))return [opts.refs||[ref]];
   if(sql.includes('FROM users'))return [[{id:'owner',status:'active',role:'ambassador'}]];
   if(sql.includes('FROM user_wallets'))return [[{shared:opts.same?1:0}]];
   if(sql.includes('FROM audit_logs'))return [[]];
   writes++;return [[]];
  }};
  await accrueChipCommission(db,{},q);
 }
 assert.equal(writes,0);
});
test('administration rejects forged roles, preview sessions, invalid rates and unconfirmed review',async()=>{
 for(const context of [{actor:{}},{merchantPreview:true},{demoSession:true},{user:{role:'admin'}},{user:{role:'ambassador'}},{user:{role:'merchant_owner'}}]){
  for(const fn of [reviewChipCommission,saveRate,rateSettings])await assert.rejects(fn({},{user:{role:'super_admin'},...context}),e=>e.status===403);
 }
 const user={id:'r',status:'active',role:'root_admin'},db={query:async()=>[[user]]};
 for(const percent of [null,'-1','100.01','NaN','10.001'])await assert.rejects(saveRate(db,{user,body:{ambassador_id:'*',version:1,percent}}));
 await assert.rejects(reviewChipCommission(db,{user,body:{amount:1}}));
 await assert.rejects(recheckChipCommission(db,{kind:'chip_commission',id:'bad'}));
});
test('receipt verification precedes accrual and transfers recheck paid orders',()=>{
 const src=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
 assert.match(src('chip-purchase-routes.js'),/if\(!chipReceiptMatches\(q,receipt\)\)throw[\s\S]+q.status='active'[\s\S]+await accrueChipCommission\(db,req,q\)/);
 assert.equal(src('ambassador-usdc-routes.js').match(/await recheckChipCommission\(db,p\)/g).length,2);
 assert.match(src('ambassador-stripe-routes.js'),/chipEarnings\(pool,a.id\)/);
});
