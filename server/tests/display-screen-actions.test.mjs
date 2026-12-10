import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {orderCurrency} from '../../shared/currency.js';

// Run the actual UI event handlers without rendering JSX. Direct entity writes
// fail the test; all actions must go once through the parent display workflow.
for (const [file, handler, endMarker, callback, argument] of [
  ['ApprovalScreen', 'handleApprove', '\n  return (', 'onApprove', undefined],
  ['TipScreen', 'handleTipSelection', '\n  const handleCustomTipSubmit', 'onTipSelected', 2],
  ['PaymentMethodSelectionScreen', 'handleSelectMethod', '\n  if (!order)', 'handleMethodSelected', 'card'],
]) {
  test(`${file} awaits exactly one authorized display action`, async () => {
    const text = fs.readFileSync(new URL(`../../src/components/customer-display/${file}.jsx`, import.meta.url), 'utf8');
    const start = text.indexOf(`  const ${handler} =`);
    const end = text.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start);
    const calls = [];
    let completed = false;
    const context = vm.createContext({
      console: { log() {}, error() {} },
      alert: message => assert.fail(message),
      openTILL: { entities: { Order: { update() { assert.fail('Direct Order write bypasses display authorization'); } } } },
      order: { id: 'o1', currency: 'USD', items: [{ tippable: true }] },
      currency: orderCurrency({currency: 'USD'}), isEbtEnabled: true, isSolanaPayEnabled: false,
      cardsAvailable: true, ebtAvailable: true, paypalAvailable: false,
      setApproving() {}, setSubmitting() {}, setSelecting() {}, setError() {},
      [callback]: async value => { calls.push(value); await Promise.resolve(); completed = true; },
    });
    vm.runInContext(text.slice(start, end) + `\nglobalThis.action = ${handler};`, context);
    await context.action(argument);
    assert.deepEqual(calls, [argument]);
    assert.equal(completed, true);
  });
}

for (const ready of [true, false]) {
  test(`customer display rejects hosted card methods when online gateways are ${ready ? 'ready' : 'unavailable'}`, async () => {
    const text = fs.readFileSync(new URL('../../src/components/customer-display/PaymentMethodSelectionScreen.jsx', import.meta.url), 'utf8');
    const start = text.indexOf('  const handleSelectMethod =');
    const end = text.indexOf('\n  if (!order)', start);
    const calls = [];
    const context = vm.createContext({
      console: {log() {}, error() {}},
      cardsAvailable: ready, paypalAvailable: ready, commerceAvailable: ready, ebtAvailable: false,
      currency: orderCurrency({currency: 'USD'}), isEbtEnabled: false, isSolanaPayEnabled: false,
      setSelecting() {}, setError() {},
      handleMethodSelected: async method => calls.push(method),
    });
    vm.runInContext(text.slice(start,end)+'\nglobalThis.action=handleSelectMethod;',context);
    await context.action('paypal');
    await context.action('moonpay_commerce');
    await context.action('north');
    assert.deepEqual(calls,[]);
  });
}

test('display method handler rejects USD-only methods for foreign currency and all methods for an invalid recorded currency', async () => {
  const text = fs.readFileSync(new URL('../../src/components/customer-display/PaymentMethodSelectionScreen.jsx', import.meta.url), 'utf8');
  const start = text.indexOf('  const handleSelectMethod ='), end = text.indexOf('\n  if (!order)', start);
  for (const code of ['EUR', 'invalid-currency']) {
    const calls = [], currency = orderCurrency({currency: code});
    const context = vm.createContext({
      console: {log() {}, error() {}}, currency, cardsAvailable: true, ebtAvailable: true,
      isEbtEnabled: currency === 'USD', isSolanaPayEnabled: currency === 'USD',
      setSelecting() {}, setError() {}, handleMethodSelected: async method => calls.push(method),
    });
    vm.runInContext(text.slice(start, end) + '\nglobalThis.action=handleSelectMethod;', context);
    await context.action('ebt'); await context.action('solana_pay'); await context.action('card');
    assert.deepEqual(calls, code === 'EUR' ? ['card'] : []);
  }
});
