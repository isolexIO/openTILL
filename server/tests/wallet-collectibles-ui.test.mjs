import test from 'node:test';
import assert from 'node:assert/strict';
import { collectibleExplorerUrl, chipArtworkUrl, chipLicenseState, walletChipLicenses } from '../../src/lib/walletCollectibles.js';

test('collectible links cannot navigate to metadata-supplied scripts or impersonated explorers', () => {
  for (const value of ['javascript:alert(1)', 'http://explorer.solana.com/address/abc', 'https://explorer.solana.com.evil.test/abc', 'https://evil.test/?url=https://explorer.solana.com', 'https://token@explorer.solana.com/address/abc', 'https://127.0.0.1/']) assert.equal(collectibleExplorerUrl(value), null);
  assert.equal(collectibleExplorerUrl('https://explorer.solana.com/address/abc'), 'https://explorer.solana.com/address/abc');
  assert.equal(collectibleExplorerUrl('https://explorer.aurora.dev/token/0x1'), 'https://explorer.aurora.dev/token/0x1');
});

test('Chip artwork accepts platform artwork only', () => {
  assert.equal(chipArtworkUrl('/chips/online_ordering.svg'), '/chips/online_ordering.svg');
  assert.equal(chipArtworkUrl('https://main.opentill.io/chips/online_ordering.svg'), 'https://main.opentill.io/chips/online_ordering.svg');
  for (const value of ['//evil.test/chip.svg', 'https://evil.test/chips/chip.svg', '/chips/../private.svg', 'https://main.opentill.io/chips/a.svg?token=secret', 'data:image/svg+xml,<svg/>']) assert.equal(chipArtworkUrl(value), null);
});

test('an active database label alone never displays verified POS activation', () => {
  assert.equal(chipLicenseState({ status: 'active' }), 'ownership_unavailable');
  assert.equal(chipLicenseState({ activation_status: 'active', ownership_verified: false }), 'ownership_unavailable');
  assert.equal(chipLicenseState({ activation_status: 'active', ownership_verified: true }), 'active');
  assert.equal(chipLicenseState({ activation_status: 'not_owned', ownership_verified: false }), 'not_owned');
});

test('expired or malformed subscription periods cannot display active', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const license = { activation_status: 'active', ownership_verified: true };
  assert.equal(chipLicenseState({ ...license, ends_at: '2026-12-02T12:00:00Z' }, now), 'expired');
  assert.equal(chipLicenseState({ ...license, ends_at: 'not a date' }, now), 'expired');
  assert.equal(chipLicenseState({ ...license, ends_at: '2026-12-03T12:00:00Z' }, now), 'active');
});

test('wallet cards exclude other wallets and retain active access while renewal is pending', () => {
  const active = { id: 'paid', chip_id: 'kitchen', wallet: 'mine', activation_status: 'active', ownership_verified: true };
  const pending = { id: 'renewal', chip_id: 'kitchen', wallet: 'mine', activation_status: 'pending' };
  const other = { ...active, id: 'other', chip_id: 'online', wallet: 'another-wallet' };
  assert.deepEqual(walletChipLicenses([pending, other, active], 'mine'), [active]);
  assert.deepEqual(walletChipLicenses([active], ''), []);
  assert.deepEqual(walletChipLicenses([pending, { ...active, activation_status: 'expired' }], 'mine'), [pending]);
});
