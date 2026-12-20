import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifiedBatch,progress,realMerchant,sourceGateway,checkProcessingSource,recordBatch,reviewQueue,ownReferrals,customerOffer,merchantReferrals,recheckProcessing} from '../referral-batches.js';
import {networkSourceKinds} from '../ambassador-network-policy.js';
import {projectPayable} from '../ambassador-recoveries.js';
import {referralGateways} from '../../shared/referral-gateways.js';
const batch={gateway:'stripe',merchant_id:'m',reference:'card-abc',currency:'USD',verified:true,status:'settled',environment:'live',tender:'credit_debit',settled_on:'2025-03-10',net_usd:'999.99'};
const a={id:'a',user_id:'owner',status:'active'},m={id:'m',user_id:'client',status:'active',ambassador_id:'a'};
const req={user:{role:'super_admin',status:'active',id:'admin'},body:batch};
const entity=r=>({id:r.id,record_json:r});
test('only reviewed settled live credit/debit USD batches, integer cents and unique evidence',()=>{
 assert.equal(verifiedBatch(batch).cents,99999);
 assert.equal(verifiedBatch({...batch,net_usd:'-4.02'}).cents,-402);
 assert.equal(verifiedBatch({...batch,reference:'CARD-ABC'}).hash,verifiedBatch(batch).hash);
 for(const change of [{net_usd:1000},{net_usd:'1e3'},{net_usd:'1.005'},{net_usd:'0'},{status:'pending'},{status:'void'},{environment:'test'},{currency:'CAD'},{tender:'cash'},{tender:'ebt'},{tender:'wallet'},{gateway:'moonpay_commerce'},{gateway:'paypal'},{gateway:'solana_pay'},{verified:false},{settled_on:'2025-02-29'},{settled_on:'2099-01-01'},{reference:'xx'},{qualified:true}]){
   assert.throws(()=>verifiedBatch({...batch,...change}));
 }
 assert.equal(progress(99999).met,false);assert.equal(progress(100000).met,true);assert.equal(progress(100001).met,true);
 for(const v of [{is_demo:true},{environment:'sandbox'},{is_deleted:true},{is_test:true},{status:'disabled'}])assert.equal(realMerchant({...m,...v}),false);
});
test('four common gateway rates, North cannot bypass AppSubmit through the new kinds',()=>{
 assert.deepEqual(referralGateways.map(p=>p.id).sort(),['cardpointe','north','shift4','stripe']);
 for(const gateway of referralGateways.map(p=>p.id))for(const k of ['residual','bonus']){
   const kind=(gateway==='north'?'north_':'card_')+k;
   assert.equal(sourceGateway({gateway,kind,card_verified:true}),gateway);
   assert.equal(networkSourceKinds.has(kind),true);
 }
 for(const gateway of ['north','paypal','moonpay_commerce','solana_pay',undefined])assert.throws(()=>sourceGateway({gateway,kind:'card_bonus',card_verified:true}));
 assert.throws(()=>sourceGateway({kind:'north_residual',gateway:'paypal',card_verified:true}));
 assert.throws(()=>sourceGateway({kind:'platform_commission',gateway:'stripe'}));
 const p={id:'p',kind:'card_residual',ambassador_id:'a',amount_cents:400};
 assert.equal(projectPayable(p,{payout_id:'p',ambassador_id:'a',reason:'residual',delta_cents:300,balance_cents:0}).amount_cents,100);
});
test('one merchant across two processors, refunds, wrong assignee and recheck before release',async()=>{
 const rows=[{gateway:'stripe',net_cents:60000},{gateway:'cardpointe',net_cents:40000}];
 const db={async query(sql,args){
   if(sql.includes('FROM entity_records'))return [[entity(args[0]==='Merchant'?m:a)]];
   if(sql.includes('FROM referral_payment_sources'))return [[{merchant_id:'m',gateway:'stripe',started:'2025-03-10'}]];
   assert.match(sql,/merchant_id=\?.*FOR UPDATE/);assert.equal(args[0],'m');assert.equal(args[2].includes('moonpay_commerce'),false);assert.equal(args[2].includes('paypal'),false);return [rows];
 }};
 const check=(id='m',g='stripe',bonus=true)=>checkProcessingSource(db,a,id,g,'2025-03-10',bonus);
 assert.equal((await check()).net_cents,100000);
 await assert.rejects(check('wrong'));await assert.rejects(check('m','paypal'));
 await assert.rejects(checkProcessingSource(db,{...a,id:'other'},'m','stripe','2025-03-10',true));
 const payout={id:'p',ambassador_id:'a',kind:'card_bonus'};
 await recheckProcessing(db,payout);
 rows.push({gateway:'stripe',net_cents:-1});
 await assert.rejects(check(),/1,000/);await assert.rejects(recheckProcessing(db,payout),/1,000/);
 assert.equal((await check('m','stripe',false)).net_cents,99999);
});
test('admin and tenant boundaries, duplicate prevention, no payments in review workflow',async()=>{
 for(const ctx of [{actor:{}},{merchantContext:{}},{merchantPreview:true},{demoSession:true},{user:{role:'admin'}},{user:{role:'merchant_owner'}},{user:{role:'super_admin',is_impersonating:true}}]){
   for(const fn of [recordBatch,reviewQueue])await assert.rejects(fn({}, {...req,...ctx}),e=>e.status===403);
 }
 await assert.rejects(merchantReferrals({},req),e=>e.status===403);
 const keys=new Set();let audit=0;
 const db={async query(sql,args){
   if(sql.includes('FROM users'))return [[req.user]];
   if(sql.includes('FROM entity_records'))return [[entity(args[0]==='Merchant'?m:a)]];
   if(sql.includes('FROM signup_referrals'))return [[]];
   if(sql.includes('FROM referral_card_batches'))return [[{net_cents:99999,gateway:'stripe'}]];
   if(sql.startsWith('INSERT INTO referral_card_batches')){
     if(keys.has(args[3]))throw Object.assign(Error(),{code:'ER_DUP_ENTRY'});
     keys.add(args[3]);return [{}];
   }
   if(sql.startsWith('INSERT INTO audit_logs')){audit++;return [{}];}
   throw Error('unexpected query');
 }};
 assert.equal((await recordBatch(db,req)).remaining_cents,1);
 await assert.rejects(recordBatch(db,req),/already recorded/);assert.equal(audit,1);
});
test('signup attribution only gives referrers volume status and configured customer offer',async()=>{
 const db={async query(sql,args){
  if(sql.includes('PlatformSettings'))return [[{record_json:{setting_value:{reward_duc:5000}}}]];
  assert.match(sql,/m.id=CAST\(s.account_id AS BINARY\)/);assert.match(sql,/s.referrer_type=\? AND s.referrer_id=CAST\(\? AS BINARY\)/);assert.deepEqual(args.slice(1),['Customer','c']);
  return [[{record_json:m,account_id:'m',cents:100000},{record_json:m,account_id:'other',cents:99999}]];
 }};
 assert.deepEqual(await customerOffer(db,'c'),{reward_duc:5000,qualified:1});
 assert.equal((await ownReferrals(db,'Customer','c')).get('other'),false);
});
test('grouping and common terms retain the existing administration routes',()=>{
 const read=f=>readFileSync(new URL('../../'+f,import.meta.url),'utf8');
 const ui=read('src/pages/SuperAdmin.jsx');
 assert.equal(ui.match(/<PaymentSettingsManager/g).length,1);
 for(const text of ['Commissions & referrals','Referrals &amp; card batches','Sub-ambassadors','Website & demo','<NorthCompensationPanel admin'])assert.ok(ui.includes(text));
 const routes=read('server/ambassador-stripe-routes.js');
 assert.match(routes,/if\(gateway==='north'\)[\s\S]+appsubmit_source[\s\S]+reviewedTerms\(db,gateway,a\.id,req\.body\.terms_revision\)[\s\S]+bindProcessingSource/);
 assert.equal((read('server/ambassador-usdc-routes.js').match(/await recheckProcessing/g)||[]).length,2);
 assert.equal(read('docs/opentill-user-guide.md'),read('public/opentill-user-guide.md'));
});
