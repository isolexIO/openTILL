import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertDedicatedCurrencyChange} from '../merchant-currency-guard.js';
import {normalizeMerchantCountry,MERCHANT_COUNTRIES} from '../../shared/merchant-country.js';
import {setupFields} from '../merchant-setup-routes.js';
test('generic merchant writes cannot relabel catalog amounts',()=>{
 for(const updated of [{currency:'EUR'},{settings:{currency:'CAD'}},{currency:'invalid'}])assert.throws(()=>assertDedicatedCurrencyChange({},updated),/dedicated payment setup/);
 assert.doesNotThrow(()=>assertDedicatedCurrencyChange({currency:'EUR'},{currency:'EUR',settings:{theme:'dark'}}));
 assert.doesNotThrow(()=>assertDedicatedCurrencyChange({},{settings:{currency:'usd'}}));
});
test('business setup accepts actual ISO countries without guessing from currency',()=>{
 assert.equal(normalizeMerchantCountry(' ca '),'CA');assert.equal(normalizeMerchantCountry('ZZ'),null);assert.equal(normalizeMerchantCountry('USA'),null);
 assert.equal(new Set(MERCHANT_COUNTRIES.map(c=>c.code)).size,249);
 const details={business_name:'Sample',owner_name:'Owner',owner_email:'owner@example.com',phone:'',address:'',business_type:'shop',payment_preference:'cash_wallet'};
 assert.equal(setupFields({...details,country:'CA'}).country,'CA');assert.throws(()=>setupFields({...details,country:'ZZ'}),/country/);
 assert.equal(setupFields(details).country,undefined);
});

import {assertChipMerchantEligibility} from '../../shared/chip-policy.js';
test('Stripe NFT claims require merchant country and allow US merchants before wallet fees',()=>{
 const chip={feature_flags:['stripe_payments']};
 for(const country of [null,'','invalid'])assert.throws(()=>assertChipMerchantEligibility(chip,{status:'active',country}),/country/);
 for(const country of ['US','CA'])assert.doesNotThrow(()=>assertChipMerchantEligibility(chip,{status:'active',country}));
 assert.doesNotThrow(()=>assertChipMerchantEligibility({feature_flags:['inventory']},{status:'active',country:'US'}));
});
