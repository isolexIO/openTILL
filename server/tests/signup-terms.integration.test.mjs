import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import pool from '../db.js';
import walletRoutes from '../wallet-auth.js';
import termsRoutes from '../signup-terms-routes.js';
import { optionalAuth, signToken } from '../auth.js';
import { initializeSignupTerms, termsHash, acceptanceStatement } from '../signup-terms.js';
import { initializeCustomerAuth } from '../customer-auth-routes.js';
import { cleanupWalletSignupCustomer } from './customer-wallet-fixtures.mjs';
import { tokenHash } from '../wallet-invitations.js';

test('each role signs a short Solana confirmation with a private verifiable receipt; missing consent and unsigned terms cannot create accounts', { skip: process.env.WALLET_DB_TEST !== '1' }, async () => {
  await initializeSignupTerms(pool);
  await initializeCustomerAuth(pool);
  const users = [], nonces = [], emails = [], app = express();
  app.use(express.json()); app.use(optionalAuth); app.use((req, res, next) => { Object.defineProperty(req, 'ip', { value: crypto.randomUUID() }); next(); });
  app.use('/wallet', walletRoutes); app.use('/terms', termsRoutes);
  app.use((e, req, res, next) => res.status(e.status || 500).json({ error: e.message }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  async function request(path, body, token, method = body ? 'POST' : 'GET') {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  try {
    for (const role of ['builder', 'merchant_owner', 'customer', 'ambassador']) {
      {
        const key = nacl.sign.keyPair();
        const address = bs58.encode(key.publicKey);
        const email = crypto.randomUUID() + '@example.invalid'; emails.push(email);
        const registration = { role, name: 'Terms test', email, company: 'Test business' };
        const t = (await request(`/terms/${role}`)).body;
        const terms_acceptance = { accepted: true, version: t.version, sha256: t.sha256 };
        assert.equal((await request('/wallet/challenge', { address, purpose: 'signup', registration })).status, 428);
        assert.equal((await request('/wallet/challenge', { address, purpose: 'signup', registration, terms_acceptance: { ...terms_acceptance, version: 'stale' } })).status, 409);
        const challenge = await request('/wallet/challenge', { address, purpose: 'signup', registration, terms_acceptance });
        assert.equal(challenge.status, 200, JSON.stringify(challenge.body)); nonces.push(tokenHash(challenge.body.nonce));
        assert.ok(challenge.body.message.startsWith(acceptanceStatement));
        assert.ok(challenge.body.message.length < 220);
        assert.ok(!challenge.body.message.includes(email) && !challenge.body.message.includes(t.content));
        const signature = Array.from(nacl.sign.detached(new TextEncoder().encode(challenge.body.message), key.secretKey));
        const proof = { address, nonce: challenge.body.nonce, signature, terms: { role: 'super_admin', content: 'forged' } };
        const result = await request('/wallet/verify', proof);
        assert.equal(result.status, 200, JSON.stringify(result.body)); users.push(result.body.user.id);
        assert.equal(result.body.user.role, role);
        const receipt = await request('/terms/receipt', null, result.body.token);
        assert.equal(receipt.status, 200); assert.equal(receipt.body.acceptance.signed_message, challenge.body.message);
        assert.equal(receipt.body.acceptance.terms_sha256, t.sha256); assert.equal(receipt.body.acceptance.version_id, t.version);
        const { challenge_json, terms } = receipt.body.acceptance;
        assert.equal(termsHash(terms), t.sha256);
        assert.equal(terms.content,t.content);
        assert.equal(JSON.parse(challenge_json).terms.sha256, t.sha256);
        assert.ok(challenge.body.message.endsWith(crypto.createHash('sha256').update(challenge_json).digest('base64url')));
        assert.equal((await request('/wallet/verify', proof)).status, 401);
        assert.equal((await request('/terms/receipt')).status, 401);
        assert.equal((await request('/terms/receipt?user_id=another-account', null, result.body.token)).status, 403);
        const edit = await request('/terms/admin/' + role, { title: 'Unauthorized', content: 'Bad terms', base_version: t.version }, result.body.token, 'PUT');
        assert.equal(edit.status, 403);
      }
    }
    // A challenge issued before terms existed must not create an unsigned agreement.
    const wallet = nacl.sign.keyPair(), nonce = crypto.randomBytes(32).toString('hex'), email = crypto.randomUUID() + '@example.invalid'; emails.push(email); nonces.push(tokenHash(nonce));
    const message = JSON.stringify({ registration: { role: 'customer', name: 'Unsigned terms', email }, purpose: 'signup' });
    await pool.query('INSERT INTO wallet_challenges (nonce_hash,wallet_address,purpose,message,expires_at) VALUES (?,?,?,?,?)', [tokenHash(nonce), bs58.encode(wallet.publicKey), 'signup', message, Date.now() + 60000]);
    const unsigned = await request('/wallet/verify', { nonce, address: bs58.encode(wallet.publicKey), signature: Array.from(nacl.sign.detached(new TextEncoder().encode(message), wallet.secretKey)) });
    assert.equal(unsigned.status, 400);
    const [none] = await pool.query('SELECT id FROM users WHERE email=?', [email]); assert.equal(none.length, 0);
    // Ordinary platform admins cannot publish terms either.
    const adminId = crypto.randomUUID(); users.push(adminId);
    await pool.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)', [adminId, 'Terms permission test', adminId + '@example.invalid', '!wallet-only', 'admin', 'active', '{}']);
    assert.equal((await request('/terms/admin/customer', { title: 'Bad', content: 'Bad', base_version: 'v1' }, signToken({ id: adminId, role: 'admin' }), 'PUT')).status, 403);
  } finally {
    server.closeAllConnections(); await new Promise(r => server.close(r));
    for (const id of users) {
      await cleanupWalletSignupCustomer(pool, id);
      await pool.query('DELETE FROM signup_terms_acceptances WHERE user_id=?', [id]);
      await pool.query("DELETE FROM entity_records WHERE entity_name IN ('Builder','Ambassador','Merchant') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.user_id'))=?", [id]);
      await pool.query('DELETE FROM user_wallets WHERE user_id=?', [id]);
      await pool.query('DELETE FROM audit_logs WHERE user_id=?', [id]);
      await pool.query('DELETE FROM users WHERE id=?', [id]);
    }
    for (const hash of nonces) await pool.query('DELETE FROM wallet_challenges WHERE nonce_hash=?', [hash]);
    await pool.end();
  }
});
