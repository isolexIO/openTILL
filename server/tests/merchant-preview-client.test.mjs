import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTILL } from '../../src/api/openTILLClient.js';

const originalKey = 'opentill_preview_original_token';
const tokenKey = 'opentill_access_token';
const storage = entries => {
  const data = new Map(entries);
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
};
async function browser(run, handler) {
  const previousWindow = globalThis.window, previousFetch = globalThis.fetch;
  globalThis.window = { localStorage: storage([[tokenKey, 'preview'], ['pinLoggedInUser', 'stale']]),
    sessionStorage: storage([[originalKey, 'admin'], ['opentill_preview_merchant_name', 'Old merchant']]) };
  globalThis.fetch = handler;
  try { await run(window); }
  finally { globalThis.window = previousWindow; globalThis.fetch = previousFetch; }
}
const response = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('a stalled revocation request times out and still restores the administrator', async () => {
  await browser(async win => {
    const result = await openTILL.auth.stopMerchantPreview();
    assert.equal(win.localStorage.getItem(tokenKey), 'admin');
    assert.equal(openTILL.auth.isMerchantPreview(), false);
    assert.equal(result.revocation_pending, true);
  }, async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
  }));
});

test('return restores admin and clears banner after expiry, revocation failure, or offline exit', async () => {
  for (const status of [200, 401, 403, 500, 'offline']) {
    await browser(async win => {
      await openTILL.auth.stopMerchantPreview();
      assert.equal(win.localStorage.getItem(tokenKey), 'admin');
      assert.equal(openTILL.auth.isMerchantPreview(), false);
      assert.equal(win.sessionStorage.getItem('opentill_preview_merchant_name'), null);
      assert.equal(win.localStorage.getItem('pinLoggedInUser'), null);
    }, async (_url, options) => {
      assert.equal(options.headers.get('Authorization'), 'Bearer preview');
      if (status === 'offline') throw new TypeError('Failed to fetch');
      return response(status, status === 200 ? { success: true } : { error: 'Rejected' });
    });
  }
});

test('switching merchants exits old session and starts new session with restored admin token', async () => {
  const paths = [];
  await browser(async win => {
    await openTILL.auth.startMerchantPreview('new-merchant', 'full');
    assert.equal(win.localStorage.getItem(tokenKey), 'new-preview');
    assert.equal(win.sessionStorage.getItem(originalKey), 'admin');
  }, async (url, options) => {
    paths.push(url);
    if (url === '/api/auth/me') return response(200, { is_impersonating: true });
    if (url.endsWith('/stop')) return response(401, { error: 'Expired' });
    assert.equal(options.headers.get('Authorization'), 'Bearer admin');
    return response(200, { token: 'new-preview', merchant_name: 'New merchant' });
  });
  assert.deepEqual(paths, ['/api/auth/me', '/api/admin/merchant-session/stop', '/api/admin/merchant-preview/start']);
});

test('stale preview marker never overwrites a newly authenticated administrator session', async () => {
  await browser(async win => {
    win.localStorage.setItem(tokenKey, 'new-admin');
    await openTILL.auth.startMerchantPreview('merchant');
    assert.equal(win.sessionStorage.getItem(originalKey), 'new-admin');
  }, async (url, options) => {
    if (url === '/api/auth/me') return response(200, { role: 'super_admin' });
    assert.ok(url.endsWith('/start'));
    assert.equal(options.headers.get('Authorization'), 'Bearer new-admin');
    return response(200, { token: 'preview', merchant_name: 'Merchant' });
  });
});

test('authenticated admin identity clears stale banner metadata on page load', async () => {
  await browser(async () => {
    await openTILL.auth.me();
    assert.equal(openTILL.auth.isMerchantPreview(), false);
  }, async () => response(200, { role: 'super_admin' }));
});

test('signing in clears old preview state only after authentication succeeds', async () => {
  for (const status of [200, 401]) {
    await browser(async win => {
      const login = openTILL.auth.login({ email: 'admin@example.com', password: 'test-password' });
      if (status === 401) {
        await assert.rejects(login);
        assert.equal(win.localStorage.getItem(tokenKey), 'preview');
        assert.equal(openTILL.auth.isMerchantPreview(), true);
      } else {
        await login;
        assert.equal(win.localStorage.getItem(tokenKey), 'new-admin');
        assert.equal(openTILL.auth.isMerchantPreview(), false);
      }
    }, async () => response(status, status === 200 ? { token: 'new-admin', user: { role: 'super_admin' } } : { error: 'Invalid login' }));
  }
});
