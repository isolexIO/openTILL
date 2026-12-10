import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletProof } from '../../src/lib/walletProof.js';
import { openTILL } from '../../src/api/openTILLClient.js';

test('signs exact server challenge and submits only nonce, address and signature', async () => {
  const calls = [];
  const result = { success: true, user: { id: 'u1' }, token: 'verified-token' };
  const request = async (path, options) => {
    calls.push([path, JSON.parse(options.body)]);
    return calls.length === 1 ? { nonce: 'server-nonce', message: 'Server challenge\nwith origin and expiry' } : result;
  };
  assert.equal(await walletProof(request, {
    address: 'wallet-address',
    signMessage: async bytes => {
      assert.equal(new TextDecoder().decode(bytes), 'Server challenge\nwith origin and expiry');
      return Uint8Array.from([1, 2, 3]);
    },
  }), result);
  assert.deepEqual(calls, [
    ['/api/wallet/challenge', { address: 'wallet-address', purpose: 'login' }],
    ['/api/wallet/verify', { nonce: 'server-nonce', address: 'wallet-address', signature: [1, 2, 3] }],
  ]);
});

test('a rejected signature, changed wallet or failed challenge cannot verify', async () => {
  for (const scenario of ['rejected', 'changed', 'challenge']) {
    let requests = 0;
    await assert.rejects(walletProof(async () => {
      requests++;
      if (scenario === 'challenge') throw new Error('Challenge unavailable');
      return { nonce: 'nonce', message: 'challenge' };
    }, {
      address: 'address',
      isCurrent: () => scenario !== 'changed',
      signMessage: async () => { throw new Error('User rejected'); },
    }));
    assert.equal(requests, 1);
  }
});

test('stores only a successful login token, clears stale PIN identity, and preserves session on failures', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const storage = new Map([['opentill_access_token', 'old'], ['pinSessionToken', 'stale'], ['pinLoggedInUser', 'stale']]);
  const localStorage = { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  globalThis.window = { localStorage, sessionStorage: { getItem: () => null, removeItem: () => {} } };
  let fail = false;
  globalThis.fetch = async (path) => new Response(JSON.stringify(path.endsWith('/challenge')
    ? { nonce: 'nonce', message: 'server challenge' }
    : fail ? { error: 'Wallet not linked' } : { success: true, user: { id: 'u1' }, token: 'verified' }), {
      status: fail && path.endsWith('/verify') ? 403 : 200,
      headers: { 'content-type': 'application/json' },
    });
  try {
    const options = { address: 'address', signMessage: async () => new Uint8Array(64) };
    fail = true;
    await assert.rejects(openTILL.auth.authenticateWallet(options), /Wallet not linked/);
    assert.equal(storage.get('opentill_access_token'), 'old');
    assert.equal(storage.get('pinLoggedInUser'), 'stale');
    fail = false;
    await openTILL.auth.authenticateWallet(options);
    assert.equal(storage.get('opentill_access_token'), 'verified');
    assert.equal(storage.has('pinSessionToken'), false);
    assert.equal(storage.has('pinLoggedInUser'), false);
    window.sessionStorage.getItem = () => 'original-admin-token';
    await assert.rejects(openTILL.auth.authenticateWallet(options), /Exit merchant preview/);
  } finally {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('validated identities populate dashboard session state for every role and replace stale identities', async () => {
  const originalWindow = globalThis.window, originalFetch = globalThis.fetch;
  const storage = new Map([['pinLoggedInUser', JSON.stringify({ role: 'customer', id: 'old' })]]);
  globalThis.window = { localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, sessionStorage: { getItem: () => null, removeItem: () => {} } };
  try {
    for (const role of ['builder', 'super_admin', 'root_admin', 'admin', 'ambassador', 'dealer_admin', 'merchant_owner', 'merchant_admin', 'merchant_manager', 'staff', 'employee', 'customer']) {
      const user = { id: role + '-account', role, merchant_id: 'merchant-1' };
      globalThis.fetch = async () => new Response(JSON.stringify(user), { status: 200, headers: { 'Content-Type': 'application/json' } });
      assert.deepEqual(await openTILL.auth.me(), user);
      assert.deepEqual(JSON.parse(storage.get('pinLoggedInUser')), user);
    }
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Expired' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(openTILL.auth.me(), { status: 401 });
    assert.equal(storage.has('pinLoggedInUser'), false);
    storage.set('pinLoggedInUser', 'old'); storage.set('pinSessionToken', 'old'); storage.set('opentill_access_token', 'old');
    openTILL.auth.logout();
    assert.equal(storage.has('pinLoggedInUser'), false);
    assert.equal(storage.has('opentill_access_token'), false);
  } finally { globalThis.window = originalWindow; globalThis.fetch = originalFetch; }
});
