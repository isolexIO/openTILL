import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pool from '../db.js';
import {checkConsent,checkBillingFree,verifyCycle,billingAction,syncBilling,consentVersion} from '../support-renewals.js';
import {createCard,inspectCard} from '../site-card.js';
import {catalogDevices} from '../../shared/device-shop.js';
import {STRIPE_INTERNET_READERS} from '../../shared/stripe-merchant-policy.js';
const m={id:'merchant',status:'active',subscription_plan:'support'},u={id:'u',status:'active',role:'merchant_owner',merchant_id:m.id};
const i={invoice_type:'subscription_plan_change',currency:'USD',amount:20,merchant_id:m.id};
const consent={auto_renew:true,consent_version:consentVersion,consent_cents:2000};
const profile={ready:true,account:'acct_Site'};
const id='df2257dd-70bb-408b-aa6a-098e053d40fa';
const order={...consent,id,provider:'stripe_site',kind:'plan',amount_cents:2000,recurring:true,card_account:profile.account,expires_at_ms:Date.now()+1920000};
const sid='cs_live_0123456789',subId='sub_12345678',customer='cus_12345678';
const b={subscription:subId,merchant:m.id,account:profile.account,plan:'support',attempt:id,consent:{amount_cents:2000},customer};
const start=Math.floor(Date.now()/1000),end=start+30*86400;
const price={id:'price_1',unit_amount:2000,currency:'usd',recurring:{interval:'month',interval_count:1}};
function subscription(){
 const ch={id:'ch_01234567',payment_intent:'pi_01234567',amount:2000,amount_captured:2000,amount_refunded:0,currency:'usd',status:'succeeded',
  paid:true,captured:true,disputed:false,refunded:false,livemode:true,payment_method_details:{type:'card'}};
 const pi={id:ch.payment_intent,livemode:true,status:'succeeded',amount:2000,amount_received:2000,currency:'usd',customer,latest_charge:ch};
 const inv={id:'in_1234567',subscription:subId,customer,status:'paid',paid:true,currency:'usd',amount_paid:2000,amount_due:2000,total:2000,amount_remaining:0,
  livemode:true,billing_reason:'subscription_create',lines:{data:[{price,amount:2000,period:{start,end}}]},payment_intent:pi};
 return {id:subId,customer,livemode:true,status:'active',metadata:{kind:'plan',opentill_site:id,consent_version:consentVersion},currency:'usd',
  current_period_start:start,current_period_end:end,collection_method:'charge_automatically',items:{data:[{price,quantity:1}]},latest_invoice:inv};
}
test('billing requires explicit current amount, correct owner and no paid overlap',async()=>{
 assert.equal(checkConsent({user:u,body:consent},m,i,2000).approved_by,u.id);
 for(const diff of [{auto_renew:false},{auto_renew:1},{consent_cents:21},{consent_version:'old'}])
  assert.throws(()=>checkConsent({user:u,body:{...consent,...diff}},m,i,2000));
 for(const diff of [{merchant_id:'other'},{role:'customer'},{role:'super_admin'},{is_impersonating:true},{demo_session:true}])
  assert.throws(()=>checkConsent({user:{...u,...diff},body:consent},m,i,2000));
 assert.throws(()=>checkConsent({user:u,body:consent},{...m,subscription_next_due:new Date(Date.now()+60000).toISOString()},i,2000));
 await assert.rejects(checkBillingFree({query:async()=>[[{attempt:id}]]},m.id));
});
test('Stripe subscription is payment-bound and can only be created for support',async()=>{
 const s={id:sid,client_reference_id:id,metadata:{kind:'plan',opentill_site:id},livemode:true,object:'checkout.session',currency:'usd',mode:'subscription',
 amount_total:2000,amount_subtotal:2000,payment_method_types:['card'],expires_at:Math.floor(order.expires_at_ms/1000),
 url:'https://checkout.stripe.com/g/pay/'+sid,status:'open',payment_status:'unpaid'};
 const result=await createCard(order,async(path,{params})=>{
   assert.equal(params.mode,'subscription');assert.equal(params['line_items[0][price_data][recurring][interval]'],'month');
   assert.equal(params['subscription_data[metadata][opentill_site]'],id);
   assert.ok(!Object.keys(params).some(k=>k.startsWith('payment_intent_data')));return s;
 });
 for(const kind of ['invoice','ad','chip'])await assert.rejects(createCard({...order,kind},async()=>s));
 const cycle=await inspectCard({...order,...result},profile,false,async path=>path.startsWith('subscriptions/')?subscription():
   {...s,status:'complete',payment_status:'paid',subscription:subId,customer,invoice:'in_1234567'});
 assert.equal(cycle.cycle.end,end);assert.equal(cycle.signature,'stripe:pi_01234567');
});
test('unpaid, discounted, disputed, unbound and foreign renewals never grant service',()=>{
 for(const change of [s=>s.customer='cus_Other',s=>s.livemode=false,s=>s.status='past_due',s=>s.metadata.opentill_site='other',
   s=>s.latest_invoice.amount_paid=0,s=>s.latest_invoice.paid_out_of_band=true,s=>s.latest_invoice.payment_intent.latest_charge.disputed=true,
   s=>s.latest_invoice.lines.data[0].period.end++,s=>s.latest_invoice.status='void',s=>s.latest_invoice.payment_intent.latest_charge.refunded=true]){
  const s=subscription();change(s);assert.throws(()=>verifyCycle(s,b));
 }
});
test('verified renewal extends once, a replay grants no extra time and cancellation stops at period end',async t=>{
 let row={subscription:subId,state:'active',record_json:{...b,end:start,cancel:false,invoice:'in_previous'}},periods=0;
 const records={Merchant:{...m},Subscription:{id:'s',merchant_id:m.id,support_attempt:id,status:'active',auto_renew:true}};
 const db={async beginTransaction(){},async commit(){},release(){},async rollback(){},async query(sql,v){
   if(sql.startsWith('SELECT id,record_json'))return [[{id:records[v[0]].id,record_json:records[v[0]]}]];
   if(sql.startsWith('SELECT * FROM site_support_billing'))return [[structuredClone(row)]];
   if(sql.startsWith('UPDATE entity_records'))records[v[1]]=JSON.parse(v[0]);
   else if(sql.startsWith('INSERT INTO site_support_periods'))periods++;
   else if(sql.startsWith('UPDATE site_support_billing SET merchant'))row={...row,state:v[2],record_json:JSON.parse(v[4])};
   else if(!/^(INSERT INTO audit_logs|CREATE TABLE|UPDATE site_support_billing SET state)/.test(sql))throw Error(sql);
   return [{affectedRows:1}];
 }};
 t.mock.method(pool,'query',db.query);t.mock.method(pool,'getConnection',async()=>db);
 const sub=subscription();sub.latest_invoice.billing_reason='subscription_cycle';
 await syncBilling(row,profile,async()=>sub);await syncBilling(row,profile,async()=>sub);
 assert.equal(periods,1);assert.equal(records.Merchant.subscription_next_due,new Date(end*1000).toISOString());
 const req={user:u,body:{action:'cancel',attempt:id},ip:null};
 await assert.rejects(billingAction({...req,body:{action:'cancel',attempt:'other'}},profile,async()=>sub));
 let call;
 const stopped=await billingAction(req,profile,async(path,opts)=>{if(!opts)return sub;call={path,...opts};return {...sub,cancel_at_period_end:true};});
 assert.equal(call.path,'subscriptions/'+subId);assert.deepEqual(call.params,{cancel_at_period_end:'true'});
 assert.equal(stopped.state,'ending');assert.equal(stopped.end,new Date(end*1000).toISOString());
});
test('merchant reader purchase choices are supported Stripe hardware and quote requests are user-submitted',()=>{
 const models=catalogDevices([],'stripe').map(r=>r.device_type);
 assert.deepEqual(models.sort(),Object.keys(STRIPE_INTERNET_READERS).sort());
 const read=f=>fs.readFileSync(new URL('../../src/'+f,import.meta.url),'utf8');
 const readers=read('components/payment/ProcessorReaders.jsx');
 assert.match(readers,/https:\/\/dashboard\.stripe\.com\/terminal\/shop/);
 assert.match(readers,/processor==='stripe'&&canBuy&&Object.hasOwn\(STRIPE_INTERNET_READERS,p.device_type\)/);
 assert.match(readers,/Support\?reader=/);
 assert.match(read('pages/Support.jsx'),/Object.hasOwn\(STRIPE_INTERNET_READERS,reader\)/);
});

test('Isolex checkout is a standalone billing destination and stays out of merchant gateway setup',async()=>{
 const {readFileSync}=await import('node:fs');
 const read=p=>readFileSync(new URL('../../src/'+p,import.meta.url),'utf8');
 const admin=read('pages/SuperAdmin.jsx'),gateways=read('components/superadmin/PaymentSettingsManager.jsx');
 assert.match(admin,/activeTab === 'platform-payments'[\s\S]*Isolex Corporation · openTILL SMPF[\s\S]*<SiteCardSettings\s*\/>[\s\S]*<SiteCommerceProfile/);
 assert.match(read('lib/superAdminInsights.js'),/'platform-payments'/);
 assert.doesNotMatch(gateways,/SiteCardSettings|SiteCommerceProfile/);
 assert.match(gateways,/tab=platform-payments/);
});
