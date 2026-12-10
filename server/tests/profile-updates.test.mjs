import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileUpdates, mergeProfile } from '../profile-updates.js';

test('rejects identity and payout edits in both supported request shapes', () => {
  for (const key of ['role', 'merchant_id', 'merchantId', 'dealer_id', 'ambassador_id', 'builder_id', 'permissions', 'wallet_address', 'stripe_connected_account_id', '__proto__']) {
    for (const body of [JSON.parse(`{"${key}":"attacker"}`), { profile: JSON.parse(`{"${key}":"attacker"}`) }]) {
      assert.throws(() => profileUpdates(body), { status: 400 }, key);
    }
  }
});

test('saves flat frontend preferences while preserving trusted metadata', () => {
  const { name, patch } = profileUpdates({ full_name: ' New Name ', pos_settings: { hardware_devices: [] }, favorite_product_ids: ['p1'] });
  assert.equal(name, 'New Name');
  assert.deepEqual(mergeProfile('{"merchant_id":"m1","dealer_id":"d1","permissions":["read"],"theme":"dark"}', patch), {
    merchant_id: 'm1', dealer_id: 'd1', permissions: ['read'], theme: 'dark',
    pos_settings: { hardware_devices: [] }, favorite_product_ids: ['p1']
  });
});

test('accepts nested preferences, rejects malformed and oversized updates', () => {
  assert.deepEqual(profileUpdates({ profile: { pos_settings: {} } }).patch, { pos_settings: {} });
  for (const body of [null, [], { profile: [] }, { pos_settings: null }, { name: '' }, { name: 5 },
    { favorite_product_ids: [1] }, { favorite_product_ids: Array(1001).fill('id') },
    { pos_settings: { x: 'a'.repeat(65536) } }, { pos_settings: {}, profile: { pos_settings: {} } }]) {
    assert.throws(() => profileUpdates(body), { status: 400 });
  }
});

test('corrupt stored identity fails closed rather than being replaced', () => {
  assert.throws(() => mergeProfile('{bad', {}));
  assert.throws(() => mergeProfile('[]', {}));
  assert.deepEqual(mergeProfile(null, {}), {});
});
