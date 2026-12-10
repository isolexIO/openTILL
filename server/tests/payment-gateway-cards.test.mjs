import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentGatewayCards } from '../../src/lib/paymentGatewayCards.js';

const NOW = Date.parse('2026-11-23T12:00:00Z');
const IDS = ['stripe_payments', 'solana_pay', 'paypal', 'moonpay_commerce', 'north_payments'];
const gatewayStatus = {
  success: true,
  gateways: Object.fromEntries(IDS.map(id => [id, { status: 'available' }])),
  ebt: { status: 'coming_soon' },
  updated_at: new Date(NOW).toISOString(),
};
const fixture = (feature = 'paypal', extra = {}) => ({
  id: 'chip-' + feature,
  name: 'Published ' + feature,
  is_active: true,
  status: 'PUBLISHED',
  feature_flags: [feature],
  purchase_enabled: true,
  billing_type: 'ONE_TIME',
  price_usd: '4.54',
  price_duc: '5000',
  ...extra,
});
const cards = (chips = [], extra = {}) => paymentGatewayCards({ chips, gatewayStatus, catalogAvailable: true, now: NOW, ...extra });
const paypal = (chip, extra = {}) => cards([chip], extra).find(row => row.id === 'paypal');

test('external terminal cannot reappear on home from stale status or a published historical Chip',()=>{
 const chip=fixture('non_integrated_terminal');
 const rows=cards([chip],{gatewayStatus:{...gatewayStatus,gateways:{...gatewayStatus.gateways,non_integrated_terminal:{status:'available'}}}});
 assert.deepEqual(rows.map(row=>row.id),IDS);
 assert.equal(rows.some(row=>row.id==='non_integrated_terminal'||row.chip===chip),false);
 assert.equal(chip.status,'PUBLISHED','presentation leaves historical catalog records untouched');
});

test('only exact feature flags on active published Chips produce product cards', () => {
  const valid = fixture();
  const rows = cards([
    fixture('not_paypal', { name: 'PayPal' }),
    fixture('paypal', { status: 'DRAFT' }),
    fixture('paypal', { is_active: false }),
    fixture('paypal', { feature_flags: 'paypal' }),
    fixture('paypal_checkout'),
    valid,
  ]);
  assert.deepEqual(rows.map(row => row.id), IDS);
  assert.equal(rows.find(row => row.id === 'paypal').chip, valid);
  assert.equal(rows.find(row => row.id === 'paypal').status, 'available');
  assert.equal(rows.find(row => row.id === 'stripe_payments').name, 'openTILL PAY');
  assert.equal(rows.find(row => row.id === 'north_payments').name, 'Card & terminal payments');
});

test('unlisted MoonPay has no fabricated product, purchase link or price', () => {
  const row = cards([fixture()]).find(item => item.id === 'moonpay_commerce');
  assert.equal(row.chip, null);
  assert.equal(row.chipHref, null);
  assert.equal(row.chip_status, 'not_listed');
  assert.equal(row.price_usd, undefined);
  assert.equal(row.price_duc, undefined);
  const future = fixture('moonpay_commerce');
  assert.equal(cards([future]).find(item => item.id === 'moonpay_commerce').chip, future);
});

test('future, ended and exhausted Chip offers never appear available', () => {
  for (const [extra, expected] of [
    [{ start_time: '2026-11-24T00:00:00Z' }, 'coming_soon'],
    [{ end_time: new Date(NOW).toISOString() }, 'ended'],
    [{ total_supply: 10, mints_count: 10 }, 'sold_out'],
    [{ total_supply: '10', mints_count: '11' }, 'sold_out'],
    [{ total_supply: 0, mints_count: 50 }, 'available'],
    [{ start_time: new Date(NOW).toISOString(), end_time: '2026-12-01T00:00:00Z' }, 'available'],
  ]) assert.equal(paypal(fixture('paypal', extra)).chip_status, expected);
});

test('invalid dates, supply and unavailable pricing require setup instead of claiming availability', () => {
  for (const extra of [
    { start_time: 'invalid' },
    { end_time: 'invalid' },
    { start_time: '2026-12-02T00:00:00Z', end_time: '2026-12-01T00:00:00Z' },
    { total_supply: 'unlimited' },
    { total_supply: -1 },
    { mints_count: -1 },
    { mints_count: 0.5 },
    { purchase_enabled: false },
    { purchase_enabled: undefined },
    { id: '' },
  ]) assert.equal(paypal(fixture('paypal', extra)).chip_status, 'setup_required');
  assert.equal(paypal(fixture(), { now: NaN }).chip_status, 'setup_required');
});

test('provider readiness takes precedence over purchase eligibility but preserves product information', () => {
  for (const status of ['coming_soon', 'setup_required']) {
    const result = paypal(fixture(), {
      gatewayStatus: { ...gatewayStatus, gateways: { ...gatewayStatus.gateways, paypal: { status } } },
    });
    assert.equal(result.gateway_status, status);
    assert.equal(result.chip_status, 'available');
    assert.equal(result.status, status);
    assert.equal(result.chipHref, '/chipdetail?id=chip-paypal');
  }
});

test('missing or failed responses have unknown statuses, never guessed availability', () => {
  for (const input of [
    {},
    { chips: [fixture()], gatewayStatus, catalogAvailable: false },
    { chips: null, gatewayStatus, catalogAvailable: true },
    { chips: [fixture()], gatewayStatus: null, catalogAvailable: true },
    { chips: [fixture()], gatewayStatus: { success: false }, catalogAvailable: true },
    { chips: [fixture()], gatewayStatus: { success: true, gateways: {} }, catalogAvailable: true },
  ]) {
    for (const row of paymentGatewayCards(input)) {
      assert.equal(row.gateway_status, 'unknown');
      assert.equal(row.chip_status, 'unknown');
      assert.equal(row.status, 'unknown');
    }
  }
  const malformed = paypal(fixture(), {
    gatewayStatus: { ...gatewayStatus, gateways: { ...gatewayStatus.gateways, paypal: { status: 'connected' } } },
  });
  assert.equal(malformed.status, 'unknown');
});

test('product links remain local and cannot inject a redirect or referral query', () => {
  const id = 'x&dealer_id=attacker&redirect=https://evil.example/#test';
  const chip = fixture('paypal', { id, price_usd: '6.75', price_duc: '1234' });
  const result = paypal(chip);
  const url = new URL(result.chipHref, 'https://main.opentill.io');
  assert.equal(url.origin, 'https://main.opentill.io');
  assert.equal(url.pathname, '/chipdetail');
  assert.deepEqual([...url.searchParams.keys()], ['id']);
  assert.equal(url.searchParams.get('id'), id);
  assert.equal(url.hash, '');
  assert.equal(result.chip, chip);
  assert.equal(result.chip.price_usd, '6.75');
  assert.equal(result.chip.price_duc, '1234');
  assert.equal(result.price_usd, undefined);
});
