import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPricing, FUNDING} from './pricing.js';
import {floorPercent} from './feeEngine.js';

const rule = {
  status:'active', legal_review_status:'approved', surcharge_status:'allowed', dual_pricing_status:'allowed',
  maximum_state_pct:4, maximum_network_pct:3, maximum_acquirer_pct:3, maximum_processor_pct:3,
};
const prefs = {enable_dual_pricing:true, pricing_mode:'surcharge'};
const preview = (overrides = {}, preferences = {}) => buildPricing({
  settings:{
    pricing_and_surcharge:{...prefs,...preferences},
    payment_gateways:{stripe:{processing_rate_percent:50,platform_fee_percent:30,processing_flat_fee:4}},
  },
  rule, subtotalDollars:30, discountDollars:10.01, taxDollars:3, tipDollars:7,
  cardFundingType:FUNDING.CREDIT, verifiedCostCents:121, ...overrides,
});

test('no credit fee or pending amount without verified funding and transaction costs', () => {
  for (const pricing_mode of ['cash_discount','surcharge']) {
    for (const cardFundingType of [FUNDING.UNKNOWN, FUNDING.PREPAID, FUNDING.DEBIT,
      FUNDING.UNREGULATED_DEBIT, FUNDING.REGULATED_DEBIT, FUNDING.GIFT, FUNDING.ACH, FUNDING.EBT, 'other']) {
      const value = preview({cardFundingType}, {pricing_mode});
      assert.equal(value.cardTotal, value.cashTotal);
      assert.equal(value.surchargeAmount, '0.00');
      assert.equal(value.pendingSurcharge, '0.00');
    }
  }
  for (const verifiedCostCents of [undefined, null, '199', 0, -1, 99.5, Infinity, NaN]) {
    assert.equal(preview({verifiedCostCents}).surchargeAmount, '0.00');
  }
});

test('all caps floor to whole cents on discounted subtotal only', () => {
  const price = preview();
  assert.equal(price.cashTotal, '29.99');
  assert.equal(price.surchargeAmount, '0.59');
  assert.equal(price.cardTotal, '30.58');
  assert.equal(price.merchantAbsorbed, '0.62');
  for (const cap of ['maximum_network_pct','maximum_processor_pct','maximum_state_pct','maximum_acquirer_pct']) {
    assert.equal(preview({rule:{...rule,[cap]:1.25}}).surchargeAmount, '0.24');
    assert.equal(preview({rule:{...rule,[cap]:undefined}}).surchargeAmount, '0.00');
  }
  assert.equal(preview({}, {merchant_cap_pct:0.8}).surchargeAmount, '0.15');
  assert.equal(preview({}, {sync_with_payments:false,cc_surcharge_percent:0.09}).surchargeAmount, '0.01');
  assert.equal(preview({discountDollars:30}).surchargeAmount, '0.00');
  assert.equal(floorPercent(10000, 2.55), 255);
  assert.equal(floorPercent(33, 3), 0);
});

test('no merchant rate or flat fee increases verified cost, even for a legacy preview', () => {
  for (const pricing_mode of ['surcharge','cash_discount']) {
    const value = preview({verifiedCostCents:11}, {pricing_mode, sync_with_payments:false, cc_surcharge_percent:12, flat_fee_amount:3});
    assert.equal(value.surchargeAmount, '0.11');
    assert.equal(value.cardTotal, '30.10');
    assert.equal(value.processingFee, '0.11');
  }
});

test('incomplete, unapproved, conditional and stale reviews do not produce an adjustment', () => {
  for (const fields of [{status:'retired'}, {legal_review_status:undefined}, {surcharge_status:'conditional'},
    {surcharge_status:'prohibited'}, {expiration_date:'invalid'}, {expiration_date:'2020-01-01'},
    {effective_date:'2099-01-01'}]) {
    assert.equal(preview({rule:{...rule,...fields}}).surchargeAmount, '0.00');
  }
});
