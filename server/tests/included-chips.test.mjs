import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {chipTerms,assertChipPurchaseAllowed,assertIncludedChipAdmin} from '../../shared/chip-policy.js';
import {includedChipEntitlements} from '../../shared/included-chips.js';
import {validateChipUSDPrices} from '../duc-pricing-migration.js';
import {publicChip} from '../public-catalog.js';
import {projectChipLicenses,merchantChipAccess,merchantFeatureScope} from '../chip-access.js';
import {buildChipTransaction} from '../chip-chain.js';
import {cleanSubmission} from '../chip-submission-service.js';
import {hasPayPalChip,getPayPalReadiness} from '../paypal-config.js';
after(()=>pool.end());

const now=Date.parse('2026-12-03T12:00:00Z');
const merchant={id:'merchant-a',status:'active',features_enabled:['pos']};
const chip={id:'core-reports',name:'Reporting',billing_type:'INCLUDED',is_active:true,status:'PUBLISHED',feature_flags:['reports'],price_usd:'999',recurring_price_usd:'999',interval:'MONTHLY'};

test('Included and Free are both zero USD but only Free is a wallet claim',()=>{
 const included=validateChipUSDPrices(chip),free=validateChipUSDPrices({...chip,billing_type:'FREE'});
 for(const value of [included,free]){assert.equal(value.price_usd,'0');assert.equal(value.recurring_price_usd,'0');assert.equal(value.interval,null);assert.equal(chipTerms(value,now).recurring,false);}
 assert.equal(included.require_chip_nft,false);assert.equal(free.require_chip_nft,true);
 const a=publicChip(included),b=publicChip(free);
 assert.equal(a.included,true);assert.equal(a.purchase_enabled,false);assert.equal(a.activation_available,true);assert.equal(a.price_duc,'0');
 assert.equal(b.included,false);assert.equal(b.purchase_enabled,true);assert.equal(b.price_duc,'0');
 assert.throws(()=>validateChipUSDPrices({...chip,feature_flags:['super_admin']}),{status:400});
});

test('only live Super Admin can assign Included, including drafts and publication changes',()=>{
 for(const role of ['merchant_owner','merchant_admin','merchant_manager','builder','ambassador','staff','admin']){
  for(const status of ['DRAFT','PUBLISHED'])assert.throws(()=>assertIncludedChipAdmin({user:{role}},{...chip,status}),{status:403});
 }
 for(const role of ['super_admin','root_admin']){
  assert.doesNotThrow(()=>assertIncludedChipAdmin({user:{role}},chip));
  for(const context of [{merchantContext:{}},{merchantPreview:{}},{demoSession:true},{user:{role,is_impersonating:true}},{user:{role,demo_session:true}}])assert.throws(()=>assertIncludedChipAdmin({user:{role},...context},chip),{status:403});
 }
 assert.throws(()=>assertIncludedChipAdmin(undefined,chip),{status:403});
 for(const input of [{pricing_model:'included'},{billing_type:'INCLUDED'},{included:true}])assert.throws(()=>cleanSubmission(input),{status:403});
});

test('included entitlement is idempotent and never creates a wallet NFT or recurring bill',()=>{
 const before=structuredClone(chip),first=includedChipEntitlements(merchant,[chip,chip],[],now);
 assert.equal(first.length,1);
 assert.deepEqual(includedChipEntitlements(merchant,[chip,chip],[],now+86400000),first);
 assert.deepEqual(chip,before);
 assert.equal(first[0].source,'included_core');assert.equal(first[0].activation_status,'active');
 for(const field of ['wallet','mint','signature'])assert.equal(first[0][field],null);
 assert.equal(first[0].ownership_verified,false);assert.equal(first[0].recurring,false);assert.equal(first[0].usd_amount,'0');
 assert.equal(first[0].merchant_id,merchant.id);
});

test('existing and newly created active merchants receive their own included access without writes or RPC',async()=>{
 for(const id of ['merchant-a','new-merchant']){
  const queries=[];
  const db={query:async(sql,args)=>{
   queries.push(sql);assert.match(sql,/^SELECT /);
   if(sql.includes("entity_name='Chip'")){assert.deepEqual(args,[]);return [[{id:chip.id,record_json:chip}]];}
   assert.equal(args[0],id);
   if(sql.includes("entity_name='Merchant'"))return [[{record_json:{...merchant,id}}]];
   return [[]];
  }};
  const result=await merchantChipAccess(id,{db,now,ownership:async()=>{throw Error('Included access must not request wallet ownership');}});
  assert.deepEqual(result.features,['pos','reports']);assert.equal(result.items.length,1);assert.equal(result.items[0].merchant_id,id);
  assert.equal(queries.some(sql=>/INSERT|UPDATE|DELETE/.test(sql)),false);
 }
});

test('inactive merchants, unpublished, disabled, malformed, scoped or scheduled Chips receive no included grants',()=>{
 for(const status of ['suspended','disabled','pending','deleted'])assert.deepEqual(includedChipEntitlements({...merchant,status},[chip],[],now),[]);
 assert.deepEqual(includedChipEntitlements({...merchant,is_demo:true},[chip],[],now),[]);
 for(const change of [{status:'DRAFT'},{status:'UNPUBLISHED'},{is_active:false},{is_active:'true'},{billing_type:'FREE'},{feature_flags:[]},{feature_flags:['super_admin']},{merchant_id:'other-merchant'},{start_time:'2027-01-01'},{end_time:'2026-01-01'},{end_time:'invalid'},{id:'../invalid'}])assert.deepEqual(includedChipEntitlements(merchant,[{...chip,...change}],[],now),[],JSON.stringify(change));
});

test('merchant-specific revocations cannot leak between tenants and cannot be overridden by core inclusion',async()=>{
 const revoked={merchant_id:merchant.id,chip_id:chip.id,status:'revoked'};
 const result=await projectChipLicenses(merchant,[],[],[revoked],{includedChips:[chip],now});
 assert.deepEqual(result.features,['pos']);assert.equal(result.items[0].activation_status,'revoked');
 const other=await projectChipLicenses({...merchant,id:'merchant-b'},[],[],[revoked],{includedChips:[chip],now});
 assert.deepEqual(other.features,['pos','reports']);assert.equal(other.items[0].merchant_id,'merchant-b');
 const featureRevoked=await projectChipLicenses(merchant,[],[],[{...revoked,chip_id:'reports'}],{includedChips:[chip],now});
 assert.deepEqual(featureRevoked.features,['pos']);
 assert.equal(merchantFeatureScope({user:{role:'staff',merchant_id:merchant.id},query:{merchant_id:'merchant-b'}}),merchant.id);
 assert.throws(()=>merchantFeatureScope({user:{role:'builder',merchant_id:merchant.id}}),{status:403});
});

test('included initial purchases and renewals cannot construct a payment or NFT transaction',async()=>{
 for(const renewal of [false,true]){
  assert.throws(()=>assertChipPurchaseAllowed({...chip,renewal}),{status:409});
  let rpcCalls=0;
  await assert.rejects(buildChipTransaction({...chip,renewal,usd_amount:'0'},null,{getGenesisHash:async()=>{rpcCalls++;throw Error('Must not call RPC');}}),{status:409});
  assert.equal(rpcCalls,0);
 }
 assert.doesNotThrow(()=>assertChipPurchaseAllowed({...chip,billing_type:'FREE'}));
});

test('changing an included catalog entry does not rewrite, fabricate or renew previous paid NFT orders',async()=>{
 const purchase={id:'old',merchant_id:merchant.id,chip_id:chip.id,status:'active',recurring:true,ends_at:'2026-01-01',signature:'previous-receipt',wallet:'previous-wallet',mint:'previous-mint',features:['reports']};
 const before=structuredClone(purchase);
 const result=await projectChipLicenses(merchant,[purchase],[],[],{includedChips:[chip],now,ownership:async()=>{throw Error('Expired purchase must not refresh');}});
 assert.deepEqual(purchase,before);assert.deepEqual(result.features,['pos','reports']);
 assert.equal(result.items.find(item=>item.id==='old').activation_status,'expired');
 assert.equal(result.items.find(item=>item.source==='included_core').signature,null);
});

test('included PayPal entitlement does not waive credential verification, live mode or gateway approval',async()=>{
 const included={...chip,id:'paypal-core',feature_flags:['paypal']};
 let config=null,revoked=[];
 const db={query:async(sql,args)=>{
  if(sql.includes('FROM paypal_merchant_configs'))return [config?[config]:[]];
  if(sql.includes('FROM card_gateway_availability'))return [[{provider:'paypal',enabled:1,version:0}]];
  if(sql.includes('FROM chip_purchase_orders')||sql.includes("entity_name='MotherboardInstall'"))return [[]];
  if(sql.includes("entity_name='ChipEntitlement'"))return [revoked.map(record_json=>({record_json}))];
  if(sql.includes("entity_name='Chip'"))return [[{id:included.id,record_json:included}]];
  if(sql.startsWith('SELECT id,record_json')&&args[0]==='Merchant')return [[{id:merchant.id,record_json:merchant}]];
  throw Error('Unexpected query '+sql);
 }};
 assert.equal(await hasPayPalChip(merchant.id,db),true);
 let result=await getPayPalReadiness(merchant.id,{db});assert.equal(result.chip_active,true);assert.equal(result.ready,false);assert.equal(result.reason,'configure_paypal');
 config={merchant_id:merchant.id,enabled:true,environment:'sandbox',verified_at:'2026-01-01'};
 result=await getPayPalReadiness(merchant.id,{db});assert.equal(result.ready,false);assert.equal(result.reason,'sandbox_only');
 revoked=[{merchant_id:merchant.id,chip_id:included.id,status:'revoked'}];
 assert.equal(await hasPayPalChip(merchant.id,db),false);
});
