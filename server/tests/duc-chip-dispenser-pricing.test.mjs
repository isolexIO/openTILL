import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {chipTerms} from '../../shared/chip-policy.js';
import {publicChip} from '../public-catalog.js';
import {dispenserQuoteAmounts} from '../duc-dispenser-routes.js';
import pool from '../db.js';
after(()=>pool.end());
const chip={id:'test',name:'Test',status:'PUBLISHED',is_active:true,billing_type:'ONE_TIME',feature_flags:['paypal'],price_usd:'1.00',price_duc:'999999'};
const market={usd_per_duc:'0.03',price_usd:0.03,source:'coingecko_onchain'};
test('Chip USD price controls its estimate and legacy DUC prices never become USD',()=>{
 const terms=chipTerms(chip),item=publicChip(chip,market);assert.equal(terms.usd_amount,'1.00');assert.equal(item.price_duc,'33.333333334');assert.equal(item.price_usd,'1.00');assert.equal(item.purchase_enabled,true);
 const legacy={...chip};delete legacy.price_usd;assert.throws(()=>chipTerms(legacy),/USD/);assert.equal(publicChip(legacy,market).purchase_enabled,false);
});
test('Chip market outage hides paid conversion but preserves USD and free activation',()=>{
 const unavailable=publicChip(chip);assert.equal(unavailable.price_usd,'1.00');assert.equal(unavailable.price_duc,null);assert.equal(unavailable.purchase_enabled,false);
 const free=publicChip({...chip,billing_type:'FREE'});assert.equal(free.price_duc,'0');assert.equal(free.purchase_enabled,true);
});
test('Recurring Chip uses USD recurring terms and preserves positive subcent prices',()=>{
 const recurring={...chip,billing_type:'RECURRING',interval:'MONTHLY',recurring_price_usd:'0.00090757',recurring_price_duc:'1'};
 assert.equal(chipTerms(recurring).usd_amount,'0.00090757');assert.equal(publicChip(recurring,market).recurring_price_duc,'0.030252334');
 for(const price of ['-1','NaN','0.000000001','1e3'])assert.throws(()=>chipTerms({...recurring,recurring_price_usd:price}));
});
test('Dispenser uses actual mint decimals, rounds delivery down and separates promo bonus',()=>{
 const six=dispenserQuoteAmounts(1_000_000n,6,10,market);assert.equal(six.base,33_333_333n);assert.equal(six.bonus,3_333_333n);assert.equal(six.output,36_666_666n);
 const nine=dispenserQuoteAmounts(1_000_000n,9,0,market);assert.equal(nine.output,33_333_333_333n);
 assert.throws(()=>dispenserQuoteAmounts(1_000_000n,6,0,null));assert.throws(()=>dispenserQuoteAmounts(1_000_000n,6,10001,market));
});

test('unrepresentable DUC amounts disable paid Chip purchase without discarding its USD price',()=>{
 const item=publicChip({...chip,price_usd:'999999999'},{usd_per_duc:'0.0000000000000000001',price_usd:1e-19});
 assert.equal(item.purchase_enabled,false);assert.equal(item.price_duc,null);assert.equal(item.price_usd,'999999999');assert.match(item.activation_note,/token transfer limits/);
});
