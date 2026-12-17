import test from 'node:test';
import assert from 'node:assert/strict';
import {commerceChipId,chipTerms} from '../../shared/chip-policy.js';
import {newCommerceChip,installCommerceChip} from '../scripts/moonpay-commerce-chip.mjs';
import {publicChip} from '../public-chip-projection.js';
import {commerceCredentials} from '../moonpay-commerce-api.js';
import {getMoonPayCommerceReadiness,requireMoonPayCommerceConfig,requireCommerceChipEligibility} from '../moonpay-commerce-config.js';
import {hasCommerceChip} from '../moonpay-commerce-chip.js';

const market={usd_per_duc:'0.03',price_usd:0.03,source:'coingecko_onchain'};
const env={MOONPAY_COMMERCE_API_KEY:'fixture-public-key',MOONPAY_COMMERCE_API_SECRET:'fixture-private-secret',MOONPAY_COMMERCE_PLATFORM_APPROVED:'true',MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED:'true',MOONPAY_COMMERCE_ENABLED:'true'};

test('Commerce is a $75 monthly USD subscription with a live DUC quote, closed until ready',()=>{
  const chip=newCommerceChip();
  const preview=publicChip(chip,market);
  assert.equal(preview.usd_amount,'75');
  assert.equal(preview.interval,'MONTHLY');
  assert.equal(Number(preview.recurring_price_duc),2500);
  assert.equal(preview.purchase_enabled,false);
  assert.equal(publicChip(chip,null,null,{commerceAvailable:true}).purchase_enabled,false);
  assert.equal(publicChip(chip,market,null,{commerceAvailable:true}).purchase_enabled,true);
  for(const change of [{billing_type:'FREE'},{billing_type:'INCLUDED'},{interval:'YEARLY'},{id:'fake'},{feature_flags:['paypal']},{recurring_price_usd:'0'}])
    assert.throws(()=>chipTerms({...chip,...change}));
  assert.equal(chipTerms({...chip,recurring_price_usd:'55'}).usd_amount,'55');
});

test('catalog installation is insert-only and preserves future admin edits',async()=>{
  const rows=[];
  const db={async query(sql,args){
    if(sql.startsWith('SELECT'))return [rows];
    if(sql.startsWith('INSERT INTO entity_records'))rows.push({id:args[0],record_json:JSON.parse(args[1])});
    else assert.match(sql,/INSERT INTO audit_logs/);
  }};
  assert.equal(await installCommerceChip(db),true);
  assert.equal(rows[0].record_json.recurring_price_usd,'75');
  rows[0].record_json.recurring_price_usd='95';
  assert.equal(await installCommerceChip(db),false);
  assert.equal(rows.length,1);
  assert.equal(rows[0].record_json.recurring_price_usd,'95');
  rows[0].id='different';
  await assert.rejects(installCommerceChip(db),/conflicting/);
});

function fixture(){
  const merchant={id:'m1',status:'active',features_enabled:['moonpay_commerce']};
  const row={company_id:'company',settlement_wallet:'recipient',wallet_id:'w1',currency_id:'usdc',
    credential_id:commerceCredentials(env).credentialId,verified_at:'2026-12-01',card_payments_approved:1,enabled:1};
  const review={status:'linked',company_id:row.company_id,active_company_id:row.company_id,settlement_wallet:row.settlement_wallet};
  const purchase={...chipTerms(newCommerceChip()),id:'p1',merchant_id:merchant.id,chip_id:commerceChipId,status:'active',mint:'mint',signature:'receipt',wallet:'owner',ends_at:new Date(Date.now()+86400000).toISOString()};
  const install={merchant_id:merchant.id,chip_id:commerceChipId,purchase_id:purchase.id,source:'verified_chip_nft',is_active:true,expires_at:purchase.ends_at};
  const records=[{entity_name:'MotherboardInstall',record_json:install}];
  const orders=[{record_json:purchase}];
  const gateway={provider:'moonpay_commerce',enabled:1,version:0};
  const db={async query(sql,args){
    if(sql.includes('FROM card_gateway_availability'))return [[gateway]];
    if(sql.includes('FROM moonpay_commerce_configs'))return [[row]];
    if(sql.includes('FROM moonpay_commerce_onboarding'))return [[review]];
    if(sql.includes('FROM chip_purchase_orders')){assert.deepEqual(args,[merchant.id,commerceChipId]);return [orders];}
    if(sql.includes('MotherboardInstall'))return [records];
    if(sql.includes('entity_name=?'))return [[{id:merchant.id,record_json:merchant}]];
    throw Error('Unexpected query in Commerce fixture');
  }};
  const ownership=async wallet=>new Set(wallet==='owner'?['mint']:[]);
  return {db,merchant,review,row,install,purchase,records,orders,gateway,options:{db,env,ownership}};
}

test('paid subscription checks merchant, receipt, installation, revocation, time and current NFT owner',async()=>{
  for(const change of [
    f=>f.orders.pop(), f=>f.purchase.merchant_id='m2', f=>f.purchase.signature=null, f=>f.purchase.recurring=false,
    f=>f.purchase.usd_amount='0', f=>f.purchase.ends_at=new Date(0).toISOString(), f=>f.install.is_active=false,
    f=>f.install.merchant_id='m2', f=>f.install.purchase_id='old', f=>f.purchase.wallet='other',
    f=>f.options.ownership=async()=>{throw Error('RPC down');},
    f=>f.records.push({entity_name:'ChipEntitlement',record_json:{merchant_id:'m1',chip_id:'moonpay_commerce',status:'revoked'}})
  ]){
    const f=fixture(); change(f);
    assert.equal(await hasCommerceChip('m1',f.db,f.options),false,String(change));
  }
});

test('unlicensed merchant can qualify before enabling, but only an approved account may subscribe',async()=>{
  const f=fixture();f.orders.pop();f.row.enabled=0;
  await requireCommerceChipEligibility(f.db,f.merchant,env);
  f.review.active_company_id='other';
  await assert.rejects(requireCommerceChipEligibility(f.db,f.merchant,env),/review/);
  f.review.active_company_id=f.row.company_id;
  await assert.rejects(requireCommerceChipEligibility(f.db,f.merchant,{}));
  f.row.card_payments_approved=0;
  await assert.rejects(requireCommerceChipEligibility(f.db,f.merchant,env));
  f.row.card_payments_approved=1;f.gateway.enabled=0;
  await assert.rejects(requireCommerceChipEligibility(f.db,f.merchant,env));
});

test('active Chip permits approved checkout, expiry stops new payments but preserves reconciliation',async()=>{
  const f=fixture();
  assert.equal((await getMoonPayCommerceReadiness('m1',f.options)).ready,true);
  assert.equal((await requireMoonPayCommerceConfig('m1',f.options)).companyId,'company');
  f.purchase.ends_at=new Date(0).toISOString();
  const expired=await getMoonPayCommerceReadiness('m1',f.options);
  assert.equal(expired.chip_active,false);
  assert.equal(expired.ready,false);
  assert.equal(expired.reason,'activate_moonpay_commerce_chip');
  await assert.rejects(requireMoonPayCommerceConfig('m1',f.options),/Chip/);
  assert.equal((await requireMoonPayCommerceConfig('m1',{...f.options,existing:true})).companyId,'company');
});
