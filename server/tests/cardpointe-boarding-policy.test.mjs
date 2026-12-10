import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cardPointeCoPilotMerchantId, cardPointeProcessingMid,
  validateCardPointeBoardingBinding, cardPointeBoardingReadiness,
  cardPointeBoardingLifecycle,
} from '../../shared/cardpointe-boarding-policy.js';

const config = {
  environment: 'sandbox', sales_code: 'TESTISO10', allowed_sales_codes: ['TESTISO10'],
  copilot: {username: 'test-api-user', password: 'test-password', clientSecret: 'test-secret', clientId: 'merchapi', apiVersion: '1.0', dedicatedApiUser: true},
};

test('IDs preserve leading zeroes and reject precision loss, route injection and oversized input', () => {
  assert.equal(cardPointeCoPilotMerchantId('000123'), '000123');
  assert.equal(cardPointeProcessingMid('000009876543210'), '000009876543210');
  for (const value of [123, 9007199254740993, '../123', '1/2', '1?x=y', '1'.repeat(20), null, '']) {
    assert.throws(() => cardPointeCoPilotMerchantId(value), {code: 'CARDPOINTE_BOARDING_INPUT'});
  }
});

test('binding preserves distinct IDs and requires the private environment sales-code allowlist', () => {
  const binding = {copilot_merchant_id: '0123', processing_mid: '00000009876', sales_code: 'TESTISO10'};
  assert.deepEqual(validateCardPointeBoardingBinding(binding, config), binding);
  assert.throws(() => validateCardPointeBoardingBinding({...binding, sales_code: 'OTHER'}, config), {code: 'CARDPOINTE_SALES_CODE'});
  assert.throws(() => validateCardPointeBoardingBinding(binding, {...config, allowed_sales_codes: []}), {code: 'CARDPOINTE_SALES_CODE_CONFIG'});
  assert.throws(() => validateCardPointeBoardingBinding({...binding, ambassador_id: 'attacker'}, config), {code: 'CARDPOINTE_BOARDING_INPUT'});
  assert.throws(() => validateCardPointeBoardingBinding({...binding, approved: true}, config), {code: 'CARDPOINTE_BOARDING_INPUT'});
  assert.throws(() => validateCardPointeBoardingBinding({...binding, copilot_merchant_id: 0}, config), {code: 'CARDPOINTE_BOARDING_INPUT'});
  assert.throws(() => validateCardPointeBoardingBinding(Object.create(binding), config), {code: 'CARDPOINTE_BOARDING_INPUT'});
});

test('public readiness never includes credentials or treats portal access/configuration as working API access', () => {
  const result = cardPointeBoardingReadiness(config);
  assert.equal(result.configured, true);
  assert.equal(result.attribution_ready, true);
  assert.equal(result.provider_contract_available, false);
  assert.equal(result.automatic_boarding_available, false);
  for (const secret of ['test-api-user', 'test-password', 'test-secret']) assert.equal(JSON.stringify(result).includes(secret), false);
  const noDedicatedUser = cardPointeBoardingReadiness({...config, copilot: {...config.copilot, dedicatedApiUser: false}});
  assert.ok(noDedicatedUser.missing.includes('dedicated_copilot_api_user'));
});

test('unknown provider statuses and even approval-looking values cannot approve a merchant', () => {
  assert.equal(cardPointeBoardingLifecycle('INPROG').stage, 'application_in_progress');
  assert.equal(cardPointeBoardingLifecycle('OFS').merchant_signature_pending, true);
  for (const code of ['APPROVED', 'LIVE', 'BOARDED', 'COMPLETE', undefined]) assert.equal(cardPointeBoardingLifecycle(code).approved, false);
});

