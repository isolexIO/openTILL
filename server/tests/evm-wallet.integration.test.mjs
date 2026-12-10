import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import router from '../wallet-auth.js';

test('EVM signup, signin, activation, linking and verification are rejected before database access', async () => {
  const app = express(); app.use(express.json()); app.use('/wallet', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const address = '0x1234567890123456789012345678901234567890';
  async function post(path, body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/wallet/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 400);
    return response.json();
  }
  try {
    for (const purpose of ['signup', 'login', 'activate', 'link']) {
      assert.equal((await post('challenge', { address, purpose })).error, 'Invalid wallet challenge');
    }
    assert.equal((await post('verify', { address, nonce: 'a'.repeat(64), signature: '0x' + 'b'.repeat(130) })).error, 'Invalid wallet proof');
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
});
