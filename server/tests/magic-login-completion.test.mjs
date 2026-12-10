import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createMagicLoginCompletion } from '../magic-login-completion.js';

const token = 'a'.repeat(64);
const expires = 1800000900000;
const user = { id: 'u1', email: 'user@example.com', status: 'active', password_hash: 'private' };
function fixture({ account = user, stored = { id: 't1', expires_at: expires, used_at: null }, affectedRows = 1, signingFailure = false, connectionFailure = false, auditFailure = false } = {}) {
  const calls = [];
  let error;
  let response;
  const conn = {
    beginTransaction: async () => calls.push('begin'),
    query: async (sql, params) => {
      calls.push([sql, params]);
      if (sql.startsWith('SELECT * FROM users')) return [account ? [account] : []];
      if (sql.startsWith('SELECT id, expires_at')) return [stored ? [stored] : []];
      if (sql.startsWith('UPDATE magic_login_tokens')) return [{ affectedRows }];
      if (sql.startsWith('INSERT INTO audit_logs') && auditFailure) throw new Error('audit unavailable');
      return [{}];
    },
    commit: async () => calls.push('commit'),
    rollback: async () => calls.push('rollback'),
    release: () => calls.push('release'),
  };
  const handler = createMagicLoginCompletion({
    pool: { getConnection: async () => { if (connectionFailure) throw new Error('database unavailable'); return conn; } },
    signToken: value => { assert.equal(value, account); if (signingFailure) throw new Error('signing unavailable'); return 'signed-token'; },
    publicUser: value => ({ id: value.id }),
    now: () => 1800000000000,
  });
  return {
    calls,
    run: async (body = { email: ' USER@example.com ', token, exp: String(expires) }) => {
      await handler({ body, ip: 'test-ip' }, { set: (key, value) => {
        assert.equal(key, 'Cache-Control'); assert.equal(value, 'no-store');
        return { json: value => { response = value; } };
      } }, value => { error = value; });
      return { error, response };
    },
  };
}

test('consumes a hashed, account-bound link in a transaction before returning a session', async () => {
  const f = fixture();
  const { response, error } = await f.run();
  assert.equal(error, undefined);
  assert.deepEqual(response, { success: true, user: { id: 'u1' }, token: 'signed-token' });
  const queries = f.calls.filter(Array.isArray);
  assert.match(queries[0][0], /FOR UPDATE$/);
  assert.deepEqual(queries[0][1], ['user@example.com']);
  assert.match(queries[1][0], /FOR UPDATE$/);
  assert.deepEqual(queries[1][1], [crypto.createHash('sha256').update(token).digest('hex'), 'u1']);
  assert.deepEqual(queries[2][1], ['t1']);
  assert.deepEqual(f.calls.slice(-2), ['commit', 'release']);
  assert.equal(JSON.stringify(queries).includes(token), false);
});

test('rejects malformed or expired input without acquiring a connection', async () => {
  for (const patch of [{ email: null }, { token: [] }, { token: 'wrong' }, { exp: '1800000900000suffix' }, { exp: 1800000000000 }, { exp: null }]) {
    const f = fixture();
    const { error, response } = await f.run({ email: user.email, token, exp: expires, ...patch });
    assert.equal(error.status, 401);
    assert.equal(response, undefined);
    assert.deepEqual(f.calls, []);
  }
});

test('missing, inactive, replayed, mismatched and expired links fail with the same response', async () => {
  for (const options of [
    { account: null }, { account: { ...user, status: 'disabled' } }, { stored: null },
    { stored: { id: 't1', expires_at: expires, used_at: 'already consumed' } },
    { stored: { id: 't1', expires_at: expires + 1 } },
    { stored: { id: 't1', expires_at: 1800000000000 } }, { affectedRows: 0 },
  ]) {
    const f = fixture(options);
    const { error, response } = await f.run();
    assert.equal(error.status, 401);
    assert.match(error.message, /Invalid or expired/);
    assert.equal(response, undefined);
    assert.equal(f.calls.includes('commit'), false);
    assert.deepEqual(f.calls.slice(-2), ['rollback', 'release']);
  }
});

test('database, signing and audit failures never return a session', async () => {
  for (const options of [{ connectionFailure: true }, { signingFailure: true }, { auditFailure: true }]) {
    const f = fixture(options);
    const { error, response } = await f.run();
    assert.ok(error);
    assert.equal(response, undefined);
    assert.equal(f.calls.includes('commit'), false);
    if (!options.connectionFailure) assert.deepEqual(f.calls.slice(-2), ['rollback', 'release']);
  }
});

test('concurrent consumers of the same link return exactly one session', async () => {
  let used = false;
  let lock = Promise.resolve();
  const handler = createMagicLoginCompletion({
    now: () => expires - 1,
    publicUser: value => ({ id: value.id }),
    signToken: () => 'signed',
    pool: { getConnection: async () => {
      let unlock;
      let acquired = false;
      const releaseLock = () => { if (acquired) { acquired = false; unlock(); } };
      return {
        beginTransaction: async () => {},
        query: async sql => {
          if (sql.startsWith('SELECT * FROM users')) {
            assert.match(sql, /FOR UPDATE$/);
            const previous = lock;
            lock = new Promise(resolve => { unlock = resolve; });
            await previous;
            acquired = true;
            return [[user]];
          }
          if (sql.startsWith('SELECT id, expires_at')) return [[{ id: 't1', expires_at: expires, used_at: used ? 'used' : null }]];
          if (sql.startsWith('UPDATE')) { used = true; return [{ affectedRows: 1 }]; }
          return [{}];
        },
        commit: async () => releaseLock(),
        rollback: async () => releaseLock(),
        release: () => releaseLock(),
      };
    } },
  });
  const consume = async () => {
    let outcome;
    await handler({ body: { email: user.email, token, exp: expires }, ip: 'test' },
      { set: () => ({ json: result => { outcome = result; } }) },
      error => { outcome = { status: error.status }; });
    return outcome;
  };
  const results = await Promise.all([consume(), consume()]);
  assert.equal(results.filter(result => result.success).length, 1);
  assert.equal(results.filter(result => result.status === 401).length, 1);
});
