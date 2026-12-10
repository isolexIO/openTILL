import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {seal} from '../north-core.js';
import {verifiedPayPalChip,publicPayPalConfig,authorizePayPalConfiguration,validatePayPalConfigInput,requirePayPalConfig,getPayPalReadiness,testPayPalConfiguration,savePayPalConfiguration,hasPayPalChip} from '../paypal-config.js';
after(()=>pool.end());
const admin=body=>({user:{id:'admin-test',role:'super_admin'},ip:'127.0.0.1',body});
const config={merchant_id:'m1',client_id:'merchant-client-id-fixture-long',client_secret_cipher:'not-public',paypal_merchant_id:'MERCHANT12345',environment:'live',enabled:1,version:2,verified_at:'2026-01-01 00:00:00'};
const body={merchant_id:'m1',client_id:config.client_id,client_secret:'',paypal_merchant_id:config.paypal_merchant_id,environment:'live',enabled:true,version:2};
const purchase={id:'p1',merchant_id:'m1',chip_id:'opentill-feature-paypal',status:'active',features:['paypal'],signature:'verified-chain-signature',wallet:'11111111111111111111111111111111',mint:'So11111111111111111111111111111111111111112'};
const ownership=async()=>new Set([purchase.mint]);
const install={merchant_id:'m1',chip_id:purchase.chip_id,purchase_id:purchase.id,is_active:true,source:'verified_chip_nft'};
test('PayPal entitlement requires a verified active purchase and matching active installation, never just a feature toggle',()=>{
 assert.equal(verifiedPayPalChip([purchase],[install]),true);
 for(const q of [{...purchase,status:'submitted'},{...purchase,signature:null},{...purchase,mint:null},{...purchase,features:['north_payments']},{...purchase,ends_at:'invalid'},{...purchase,ends_at:'2020-01-01'}])assert.equal(verifiedPayPalChip([q],[install]),false);
 for(const i of [{...install,merchant_id:'other'},{...install,source:'admin_manual'},{...install,purchase_id:'other'},{...install,is_active:false},{...install,expires_at:'invalid'},{...install,expires_at:'2020-01-01'}])assert.equal(verifiedPayPalChip([purchase],[i]),false);
 assert.equal(verifiedPayPalChip([],[]),false);
});
test('only the tenant owner and unimpersonated Super Admin can manage PayPal credentials',()=>{
 assert.equal(authorizePayPalConfiguration(admin(body)),'m1');
 assert.equal(authorizePayPalConfiguration({body,user:{role:'merchant_owner',merchant_id:'m1'}}),'m1');
 for(const role of ['merchant_admin','merchant_manager','staff','customer','admin'])assert.throws(()=>authorizePayPalConfiguration({body,user:{role,merchant_id:'m1'}}),{status:403});
 assert.throws(()=>authorizePayPalConfiguration({body,user:{role:'merchant_owner',merchant_id:'other'}}),{status:403});
 assert.throws(()=>authorizePayPalConfiguration({...admin(body),merchantPreview:true}),{status:403});
 assert.throws(()=>authorizePayPalConfiguration({...admin(body),merchantContext:{merchant_id:'m1'}}),{status:403});
 assert.throws(()=>authorizePayPalConfiguration({body}),{status:401});
});
test('PayPal settings never return secret ciphertext and enforce stale-edit, environment and re-verification guards',()=>{
 const safe=publicPayPalConfig(config);assert.equal(safe.has_client_secret,true);assert.equal(JSON.stringify(safe).includes(config.client_secret_cipher),false);
 assert.equal(validatePayPalConfigInput(body,config).changed,false);
 assert.throws(()=>validatePayPalConfigInput({...body,version:1},config),{status:409});
 assert.throws(()=>validatePayPalConfigInput({...body,client_secret:'new-fixture-secret-123456789'},config),{status:409});
 assert.throws(()=>validatePayPalConfigInput({...body,environment:'sandbox'},config),{status:409});
 assert.throws(()=>validatePayPalConfigInput({...body,merchant_secret:'no'},config),{status:400});
 assert.equal(validatePayPalConfigInput({...body,enabled:false,client_secret:'new-fixture-secret-123456789'},config).changed,true);
});
function fixture(){
 const secret='paypal-config-test-secret-'.repeat(3);const row={...config,client_secret_cipher:seal('merchant-private-fixture-secret',secret,'paypal-credential')};
 const data={row,merchant:{id:'m1',status:'active'},purchases:[purchase],installs:[install],audits:[],pending:[]};
 const db={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},getConnection:async()=>db,query:async(sql,v)=>{
  if(sql.includes('FROM paypal_merchant_configs'))return [[data.row].filter(Boolean)];
  if(sql.includes('FROM card_gateway_availability'))return [[{provider:'paypal',enabled:data.gatewayEnabled!==false?1:0,version:0}]];
  if(sql.includes('FROM paypal_payment_attempts'))return [data.pending];
  if(sql.includes('FROM chip_purchase_orders'))return [data.purchases.map(record_json=>({record_json}))];
  if(sql.includes("entity_name='MotherboardInstall'"))return [data.installs.map(record_json=>({record_json}))];
  if(sql.includes("entity_name='ChipEntitlement'"))return [(data.revocations||[]).map(record_json=>({record_json}))];
  if(sql.startsWith('SELECT id,record_json'))return [[{id:'m1',record_json:data.merchant}]];
  if(sql.startsWith('UPDATE paypal_merchant_configs')){data.row.verified_at='2026-01-02 00:00:00';data.row.version++;return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){data.audits.push(v);return [{}];}
  throw Error('Unexpected query: '+sql);
 }};return {secret,data,db};
}
test('live PayPal needs a current Chip, enabled verified live credentials and active merchant; existing receipt reconciliation remains possible',async()=>{
 const f=fixture(),old=process.env.JWT_SECRET;process.env.JWT_SECRET=f.secret;
 try{
  assert.equal((await getPayPalReadiness('m1',{db:f.db,ownership})).ready,true);
  assert.equal((await requirePayPalConfig('m1',{db:f.db,ownership})).clientSecret,'merchant-private-fixture-secret');
  f.data.merchant.currency='EUR';assert.equal((await getPayPalReadiness('m1',{db:f.db,ownership})).reason,'unsupported_catalog_currency');await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{code:'PAYMENT_CURRENCY_UNSUPPORTED'});assert.equal((await requirePayPalConfig('m1',{db:f.db,existing:true,ownership})).merchantId,'m1');delete f.data.merchant.currency;
  f.data.gatewayEnabled=false;await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{code:'CARD_GATEWAY_DISABLED'});assert.equal((await requirePayPalConfig('m1',{db:f.db,existing:true,ownership})).merchantId,'m1');f.data.gatewayEnabled=true;
  f.data.purchases=[];await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{status:403});
  assert.equal((await getPayPalReadiness('m1',{db:f.db,ownership})).reason,'activate_paypal_chip');
  assert.equal((await requirePayPalConfig('m1',{db:f.db,existing:true,ownership})).merchantId,'m1');
  f.data.purchases=[purchase];f.data.row.environment='sandbox';await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{status:409});
  f.data.row.environment='live';f.data.row.enabled=0;await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{status:409});
  f.data.row.enabled=1;f.data.merchant.is_demo=true;await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{status:409});
 }finally{if(old===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old;}
});
test('PayPal connection testing uses only official OAuth and never returns or audits token or secret',async()=>{
 const f=fixture(),old=process.env.JWT_SECRET;process.env.JWT_SECRET=f.secret;
 try{
  const result=await testPayPalConfiguration(admin({merchant_id:'m1'}),{db:f.db,fetcher:async(url,o)=>{
   assert.equal(url,'https://api-m.paypal.com/v1/oauth2/token');assert.equal(o.method,'POST');assert.equal(o.body,'grant_type=client_credentials');assert.ok(o.headers.Authorization.startsWith('Basic '));
   return {ok:true,json:async()=>({access_token:'private-test-token',token_type:'Bearer'})};
  }});
  assert.equal(result.configuration.version,3);assert.equal(result.configuration.has_client_secret,true);
  assert.ok(!JSON.stringify([result,f.data.audits]).includes('private-test-token'));assert.ok(!JSON.stringify([result,f.data.audits]).includes('merchant-private-fixture-secret'));
  await assert.rejects(testPayPalConfiguration(admin({merchant_id:'m1'}),{db:f.db,fetcher:async()=>({ok:false,json:async()=>({error:'unsafe-private-test-token'})})}),e=>e.status===409&&!e.message.includes('unsafe'));
 }finally{if(old===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old;}
});
test('pending PayPal checkout prevents receiving-account or credential replacement',async()=>{
 const f=fixture();f.data.pending=[{id:'pending-1'}];
 await assert.rejects(savePayPalConfiguration(admin({...body,enabled:false,client_secret:'replacement-fixture-secret-long'}),f.db),e=>e.status===409&&e.message.includes('Reconcile'));
 assert.equal(f.data.audits.length,0);
});

test('PayPal new charges require current Chip ownership and respect revocation; existing reconciliation remains available',async()=>{
 const f=fixture(),old=process.env.JWT_SECRET;process.env.JWT_SECRET=f.secret;
 try{
  assert.equal(await hasPayPalChip('m1',f.db,{ownership}),true);
  const lost=async()=>new Set();
  assert.equal(await hasPayPalChip('m1',f.db,{ownership:lost}),false);
  assert.equal((await getPayPalReadiness('m1',{db:f.db,ownership:lost})).reason,'activate_paypal_chip');
  await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership:lost}),{status:403});
  assert.equal((await requirePayPalConfig('m1',{db:f.db,ownership:lost,existing:true})).merchantId,'m1');
  f.data.revocations=[{chip_id:'paypal',status:'revoked'}];
  assert.equal(await hasPayPalChip('m1',f.db,{ownership}),false);
  await assert.rejects(requirePayPalConfig('m1',{db:f.db,ownership}),{status:403});
  assert.equal((await requirePayPalConfig('m1',{db:f.db,ownership,existing:true})).merchantId,'m1');
 }finally{if(old===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old;}
});
