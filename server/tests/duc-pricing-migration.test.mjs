import test from 'node:test';import assert from 'node:assert/strict';
import {migrateChipUSD,validateChipUSDPrices} from '../duc-pricing-migration.js';
const now=Date.parse('2026-11-23T19:00:00Z');
const market={available:true,source:'coingecko_onchain',usd_per_duc:'0.0009075667457',observed_at:new Date(now).toISOString(),expires_at:new Date(now+90000).toISOString()};
test('legacy DUC prices become equivalent USD values without reinterpreting the numbers',()=>{
  const old={id:'paypal',billing_type:'RECURRING',status:'PUBLISHED',is_active:true,price_duc:0,recurring_price_duc:5000};
  const changed=migrateChipUSD(old,market,'migration-1',now);
  assert.equal(changed.recurring_price_usd,'4.53783373');assert.equal(changed.price_usd,'0');assert.equal(changed.pricing_migration.legacy_recurring_price_duc,5000);assert.equal(old.recurring_price_duc,5000);assert.ok(!Object.hasOwn(changed,'recurring_price_duc'));assert.equal(migrateChipUSD(changed,market,'again',now),null);
});
test('fractional cent prices stay positive; existing USD overrides are preserved',()=>{
  assert.equal(migrateChipUSD({price_duc:1,recurring_price_duc:1},market,'1',now).price_usd,'0.00090757');
  assert.equal(migrateChipUSD({price_duc:100,price_usd:'10.50',recurring_price_duc:1},market,'1',now).price_usd,'10.50');
  assert.equal(migrateChipUSD({billing_type:'FREE',price_duc:100},market,'1',now).price_usd,'0');
});
test('stale or untrusted migration rates are rejected; invalid new USD prices cannot be published',()=>{
  assert.throws(()=>migrateChipUSD({},market,'1',now+90000));assert.throws(()=>migrateChipUSD({},{...market,source:'fixed'},'1',now));
  for(const price of ['-1','NaN','1.000000001','Infinity',1000000000])assert.throws(()=>validateChipUSDPrices({price_usd:price}));
  assert.throws(()=>validateChipUSDPrices({is_active:true,status:'PUBLISHED',billing_type:'ONE_TIME',price_duc:100}));
  assert.equal(validateChipUSDPrices({price_usd:'0.00000001'}).price_usd,'0.00000001');
});
test('missing or blank original paid prices never migrate into free purchases',()=>{
  for(const billing_type of ['ONE_TIME','RECURRING'])for(const missing of [undefined,null,'']){
    const old={billing_type,status:'PUBLISHED',is_active:true,price_duc:missing,recurring_price_duc:missing};
    assert.throws(()=>migrateChipUSD(old,market,'1',now),/Missing original paid Chip price/);
  }
  assert.equal(migrateChipUSD({billing_type:'ONE_TIME',price_duc:0},market,'1',now).price_usd,'0');
});
