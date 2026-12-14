import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import bcrypt from 'bcryptjs';
import pool from '../db.js';
import { optionalAuth, signToken } from '../auth.js';
import walletRouter from '../wallet-auth.js';
import { getSignupTerms, initializeSignupTerms } from '../signup-terms.js';
import { createCustomerAuthRouter, initializeCustomerAuth } from '../customer-auth-routes.js';
import { tokenHash } from '../wallet-invitations.js';

// Exercise the HTTP routes, real Ed25519 signatures, JWT middleware, SQL
// constraints and rollback offline. The opt-in MySQL suite covers row locking.
async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.function('JSON_UNQUOTE', value => value);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY,name TEXT,email TEXT UNIQUE,role TEXT,status TEXT,password_hash TEXT,profile TEXT,created_at TEXT);
    CREATE TABLE user_wallets (wallet_address TEXT PRIMARY KEY,user_id TEXT);
    CREATE TABLE wallet_challenges (nonce_hash TEXT PRIMARY KEY,wallet_address TEXT,purpose TEXT,user_id TEXT,message TEXT,expires_at INTEGER,used_at TEXT);
    CREATE TABLE account_activation_tokens (id TEXT NOT NULL,token_hash TEXT PRIMARY KEY,user_id TEXT,expires_at INTEGER,used_at TEXT);
    CREATE TABLE entity_records (entity_name TEXT,id TEXT,record_json TEXT,PRIMARY KEY(entity_name,id));
    CREATE TABLE audit_logs (user_id TEXT,action TEXT,entity_name TEXT,record_id TEXT,details TEXT);
    CREATE TABLE signup_bonus_sessions (token_hash TEXT PRIMARY KEY,customer_id TEXT,expires_at INTEGER);
  `);
  const query = async (sql, args = []) => {
    const compatible = sql.replace(/ ENGINE=InnoDB.*/g, '').replace(/, INDEX idx_terms_role \(role\)/, '')
      .replaceAll(' CHARACTER SET ascii COLLATE ascii_bin', '').replace('INSERT IGNORE', 'INSERT OR IGNORE')
      .replaceAll('BINARY ', '').replaceAll(' FOR UPDATE', '').replaceAll('NOW()', 'CURRENT_TIMESTAMP');
    const statement = db.prepare(compatible);
    return [/^SELECT/.test(sql) ? statement.all(...args) : statement.run(...args)];
  };
  const conn = { query, beginTransaction: () => db.exec('BEGIN'), commit: () => db.exec('COMMIT'),
    rollback: () => db.exec('ROLLBACK'), release() {} };
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'getConnection', async () => conn);
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
    db.close();
  });
  await initializeCustomerAuth(pool);
  await initializeSignupTerms(pool);
  const sent = [];
  const app = express();
  app.use(express.json(), optionalAuth);
  app.use('/wallet', walletRouter);
  app.use(createCustomerAuthRouter({ pool, sendCode: async message => sent.push(message) }));
  app.use((e, _req, res, _next) => res.status(e.status || 500).json({ error: e.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const post = async (body, token, path = '/api/functions/customerAuth') => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  };
  const wallet = nacl.sign.keyPair(), address = bs58.encode(wallet.publicKey);
  const email = 'shopper@example.invalid', role = 'customer';
  async function proof(purpose) {
    const terms = await getSignupTerms(pool, role);
    const challenge = await post({ address, purpose, registration: { role, name: 'Shopper', email },
      terms_acceptance: { accepted: true, version: terms.version, sha256: terms.sha256 } }, null, '/wallet/challenge');
    assert.equal(challenge.status, 200, challenge.data.error);
    return { address, nonce: challenge.data.nonce,
      signature: Array.from(nacl.sign.detached(new TextEncoder().encode(challenge.data.message), wallet.secretKey)) };
  }
  const verify = body => post(body, null, '/wallet/verify');
  const signup = async () => {
    const response = await verify(await proof('signup'));
    assert.equal(response.status, 200, response.data.error);
    return response.data;
  };
  const portal = (body, token) => post(body, token, '/api/functions/manageCustomerPortal');
  const insert = (type, id, record) => db.prepare('INSERT INTO entity_records VALUES(?,?,?)').run(type, id, JSON.stringify(record));
  return { db, post, proof, verify, signup, portal, insert, email, address, sent, wallet };
}

test('invitation uses its signed location once and a later login cannot change it',async t=>{
  const {db,post,verify,email,address,wallet}=await fixture(t);
  const invitation=crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO users(id,name,email,role,status,profile) VALUES(?,?,?,?,?,?)')
    .run('invited','Example',email,'customer','pending','{}');
  db.prepare("INSERT INTO account_activation_tokens(id,token_hash,user_id,expires_at) VALUES('ordinary',?,?,?)")
    .run(tokenHash(invitation),'invited',Date.now()+60000);
  const terms=await getSignupTerms(pool,'customer');
  const location=()=>db.prepare("SELECT record_json FROM entity_records WHERE entity_name='AdminMapLocation'").all();
  for(const purpose of ['activate','login']){
    const challenge=await post({address,purpose,invitation,registration:{signup_location:{country:purpose==='activate'?'GB':'CA'}},
      terms_acceptance:{accepted:true,version:terms.version,sha256:terms.sha256}},null,'/wallet/challenge');
    assert.equal(challenge.status,200,challenge.data.error);
    if(purpose==='activate')assert.deepEqual(location(),[]);
    const signature=Array.from(nacl.sign.detached(new TextEncoder().encode(challenge.data.message),wallet.secretKey));
    const response=await verify({address,signature,nonce:challenge.data.nonce,signup_location:{country:'US'}});
    assert.equal(response.status,200,response.data.error);
    assert.equal(location().length,1);
    const stored=JSON.parse(location()[0].record_json);
    assert.equal(stored.subject,'user:invited');
    assert.equal(stored.country,'GB');
  }
});

test('wallet signup, reload and signed return open one portal without a second PIN or a reusable signature', async t => {
  const { db, post, proof, verify, signup, portal, email, sent } = await fixture(t);
  const { token, user } = await signup();
  const login = { action: 'wallet_login' };
  const first = await post(login, token);
  assert.equal(first.status, 200, first.data.error);
  assert.equal(first.data.customer.id, user.id);
  assert.equal((await post(login, token)).data.customer.id, user.id);
  assert.equal((await post({ action: 'lookup', identifier: email })).status, 401);
  assert.equal(sent.length, 0);
  const forged = await proof('login');
  assert.equal((await verify({ ...forged, signature: Array(64).fill(0) })).status, 401);
  assert.equal((await verify(forged)).status, 401);
  const signed = await proof('login');
  const returning = await verify(signed);
  assert.equal(returning.status, 200, returning.data.error);
  assert.equal((await verify(signed)).status, 401);
  assert.equal((await post(login, returning.data.token)).data.customer.id, user.id);
  const own = { action: 'get_portal_data', customer_id: user.id };
  const recheck = await post({ ...login, customer_id: user.id }, token);
  assert.equal(recheck.data.customer.id, user.id);
  assert.equal(recheck.data.orders, undefined);
  assert.equal((await post({ ...login, customer_id: 'elsewhere' }, token)).status, 403);
  assert.ok((await portal(own, returning.data.token)).data.referral_code);
  assert.equal((await portal({ ...own, customer_id: 'elsewhere' }, token)).status, 403);
  const bonus = await portal({ ...own, action: 'wallet_bonus_session' }, token);
  assert.ok(bonus.data.bonus_token);
  assert.equal(db.prepare('SELECT customer_id FROM signup_bonus_sessions').get().customer_id, user.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customer_portal_wallet_links').get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='customer_wallet_linked'").get().n, 1);
});

test('legacy PIN and matching signed wallet are both required before accessing existing rewards and merchant history', async t => {
  const { db, post, signup, portal, insert, email, address } = await fixture(t);
  const customer = { name: 'Shopper', email, merchant_id: 'shop', loyalty_points: 155, wallet_address: address };
  insert('Customer', 'prior', customer);
  insert('Order', 'own', { customer_id: 'prior', merchant_id: 'shop', total: 9 });
  insert('Order', 'other', { customer_id: 'prior', merchant_id: 'different', total: 15 });
  db.prepare('INSERT INTO customer_portal_auth(identifier_hash,customer_id,pin_hash) VALUES (?,?,?)')
    .run(crypto.createHash('sha256').update(email).digest('hex'), 'prior', await bcrypt.hash('5841', 4));
  const { token } = await signup();
  const login = { action: 'wallet_login' };
  const before = await post(login, token);
  assert.deepEqual(before.data, { success: true, requires_link: true, identifier: email, wallet_address: address });
  assert.equal((await portal({ action: 'wallet_bonus_session', customer_id: 'prior' }, token)).status, 403);
  const link = { action: 'link_wallet_customer', identifier: email, pin: '5841' };
  assert.equal((await post(link)).status, 401);
  assert.equal((await post({ ...link, identifier: 'other@example.invalid' }, token)).status, 403);
  assert.equal((await post({ ...link, pin: '0000' }, token)).status, 401);
  assert.equal(db.prepare('SELECT failures FROM customer_portal_auth').get().failures, 1);
  const result = await post(link, token);
  assert.equal(result.status, 200, result.data.error);
  assert.equal(result.data.customer.loyalty_points, 155);
  assert.deepEqual(result.data.orders.map(order => order.id), ['own']);
  assert.equal((await post(login, token)).data.customer.id, 'prior');
  assert.equal((await post(link, token)).status, 409);
  assert.equal((await post({ ...link, action: 'login' })).data.customer.id, 'prior');
  db.prepare("UPDATE entity_records SET record_json=? WHERE entity_name='Customer'").run(JSON.stringify({ ...customer, merchant_id: 'different' }));
  assert.equal((await post(login, token)).status, 403);
});

test('an unsigned, revoked, demo, disabled or noncustomer session cannot use the wallet bridge', async t => {
  const { db, post, signup, portal, address } = await fixture(t);
  const { user, token } = await signup();
  const login = { action: 'wallet_login', wallet_address: address, user_id: user.id, customer_id: user.id };
  assert.equal((await post(login)).status, 401);
  assert.equal((await post(login, signToken(user))).status, 401);
  assert.equal((await post(login, signToken(user, address + 'wrong'))).status, 401);
  db.exec(`UPDATE users SET profile='{"is_demo":true}'`);
  assert.equal((await post(login, token)).status, 403);
  db.exec("UPDATE users SET profile='{}',role='merchant_owner'");
  assert.equal((await post(login, token)).status, 401);
  db.exec("UPDATE users SET role='customer',status='disabled'");
  assert.equal((await post(login, token)).status, 401);
  db.exec("UPDATE users SET status='active'");
  db.exec('DELETE FROM user_wallets');
  assert.equal((await post(login, token)).status, 401);
  assert.equal((await portal({ action: 'advertising_session', customer_id: user.id }, token)).status, 401);
});

test('an older wallet account provisions once and an audit failure leaves no partial customer', async t => {
  const { db, post, email, address } = await fixture(t);
  const user = { id: crypto.randomUUID(), email, role: 'customer' };
  db.prepare("INSERT INTO users(id,email,role,status,name,profile) VALUES(?,?,'customer','active','Returning','{}')").run(user.id, email);
  db.prepare('INSERT INTO user_wallets VALUES(?,?)').run(address, user.id);
  const token = signToken(user, address);
  const login = { action: 'wallet_login' };
  assert.equal((await post({ ...login, customer_id: user.id }, token)).status, 403);
  db.exec("CREATE TRIGGER audit_fail BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'Audit unavailable'); END");
  assert.equal((await post(login, token)).status, 500);
  for (const table of ['entity_records','customer_portal_auth','customer_portal_wallet_links'])
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0);
  db.exec('DROP TRIGGER audit_fail');
  assert.equal((await post(login, token)).data.customer.id, user.id);
  assert.equal((await post(login, token)).data.customer.id, user.id);
});
