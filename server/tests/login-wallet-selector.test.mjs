import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loginWalletPlatform, selectLoginWallet } from '../../src/lib/loginWalletSelector.js';
import { openTILL } from '../../src/api/openTILLClient.js';

test('wallet selection distinguishes older Android, targeted builds, iOS and desktop', () => {
  for (const ua of ['Android 14', 'Solana Mobile Web Shell', 'SolanaMobileWebShell']) {
    assert.deepEqual(loginWalletPlatform(ua), { targeted: false, android: true, ios: false });
  }
  assert.deepEqual(loginWalletPlatform('Android openTILLWalletSelector/1'), { targeted: true, android: true, ios: false });
  assert.equal(loginWalletPlatform('Android openTILLWalletSelector/10').targeted, false);
  assert.deepEqual(loginWalletPlatform('iPhone'), { targeted: false, android: false, ios: true });
  assert.deepEqual(loginWalletPlatform('Windows'), { targeted: false, android: false, ios: false });
});

function bridge() {
  const root = new EventTarget();
  const sent = [];
  root.OpenTillNative = { postMessage: data => sent.push(JSON.parse(data)) };
  const acknowledge = wallet => root.dispatchEvent(Object.assign(new Event('opentill-wallet-selected'), { detail: { wallet } }));
  return { root, sent, acknowledge };
}

test('only an exact wallet acknowledgment permits a handoff, without account or invite data', async () => {
  for (const wallet of ['Jupiter', 'Solflare', 'Other']) {
    const { root, sent, acknowledge } = bridge();
    let ready = false;
    const task = selectLoginWallet(wallet, new AbortController().signal, root).then(() => { ready = true; });
    assert.deepEqual(sent, [{ action: 'selectLoginWallet', wallet }]);
    acknowledge('unrelated');
    await Promise.resolve();
    assert.equal(ready, false);
    acknowledge(wallet);
    await task;
    assert.equal(ready, true);
  }
});

test('unsupported providers, missing bridge, timeout and cancellation never select another app', async () => {
  const { root, sent, acknowledge } = bridge();
  const controller = new AbortController();
  await assert.rejects(selectLoginWallet('unknown', controller.signal, root));
  assert.deepEqual(sent, []);
  await assert.rejects(selectLoginWallet('Other', controller.signal, new EventTarget()));
  await assert.rejects(selectLoginWallet('Jupiter', controller.signal, root));
  const cancelled = selectLoginWallet('Solflare', controller.signal, root);
  controller.abort();
  acknowledge('Solflare');
  await assert.rejects(cancelled);
  assert.deepEqual(sent.map(s => s.wallet), ['Jupiter', 'Solflare']);
});

test('a delayed verification response after cancellation cannot replace the signed-in account', async () => {
  const oldWindow = globalThis.window, oldFetch = globalThis.fetch;
  const writes = [];
  const storage = { getItem: () => null, setItem: key => writes.push(key), removeItem: key => writes.push(key) };
  const controller = new AbortController();
  globalThis.window = { localStorage: storage, sessionStorage: storage };
  globalThis.fetch = async (path, options) => {
    assert.equal(path, '/api/wallet/verify');
    assert.equal(options.signal, controller.signal);
    controller.abort();
    return Response.json({ success: true, token: 'test', user: { role: 'merchant_owner' } });
  };
  try {
    await assert.rejects(openTILL.auth.verifyWalletChallenge({}, { signal: controller.signal }), /cancelled/);
    assert.deepEqual(writes, []);
  } finally {
    globalThis.window = oldWindow;
    globalThis.fetch = oldFetch;
  }
});
