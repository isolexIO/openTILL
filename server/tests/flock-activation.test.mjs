import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import jwt from 'jsonwebtoken';
import { flockActivationId } from '../flock-invitations.js';
import { acceptanceStatement, getSignupTerms, initializeSignupTerms } from '../signup-terms.js';

// Intercept the pool module itself, before dotenv or any MySQL driver can run.
// The router, signature checks, terms, token binding and membership checks are real.
const dbUrl = new URL('../db.js', import.meta.url).href;
const shim = registerHooks({load(url, context, next) {
  if (url === dbUrl) return {shortCircuit:true, format:'module', source:'export default {};'};
  return next(url, context);
}});
const {default:pool} = await import('../db.js');
shim.deregister();
const hash = input => createHash('sha256').update(input).digest('hex');

async function fixture(t, {flock = true, active = false} = {}) {
  const db = new DatabaseSync(':memory:');
  const env = process.env;
  process.env = {...env, JWT_SECRET:randomBytes(32).toString('hex'), JWT_EXPIRES_IN:'5m',
    PUBLIC_APP_URL:'https://main.opentill.io', NODE_ENV:'test'};
  t.after(() => { process.env = env; db.close(); });
  db.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,email TEXT,role TEXT,status TEXT,profile TEXT);
    CREATE TABLE user_wallets(wallet_address TEXT PRIMARY KEY,user_id TEXT);
    CREATE TABLE account_activation_tokens(id TEXT PRIMARY KEY,user_id TEXT,token_hash TEXT UNIQUE,expires_at INTEGER,used_at TEXT);
    CREATE TABLE wallet_challenges(nonce_hash TEXT PRIMARY KEY,wallet_address TEXT,purpose TEXT,user_id TEXT,message TEXT,expires_at INTEGER,used_at TEXT);
    CREATE TABLE flock_nodes(id INTEGER PRIMARY KEY,operator_id TEXT,status TEXT);
    CREATE TABLE audit_logs(user_id TEXT,action TEXT,entity_name TEXT,record_id TEXT,details TEXT);
    CREATE TABLE entity_records(entity_name TEXT,id TEXT,record_json TEXT,PRIMARY KEY(entity_name,id));
    INSERT INTO entity_records VALUES ('Employee','staff','{"is_active":false,"status":"pending"}');
  `);
  const query = async (sql, params=[]) => {
    const statement = db.prepare(sql.replace(/ ENGINE=InnoDB.*/g,'').replace(', INDEX idx_terms_role (role)','')
      .replaceAll(' CHARACTER SET ascii COLLATE ascii_bin','').replace('INSERT IGNORE','INSERT OR IGNORE')
      .replaceAll('BINARY ','').replaceAll(' FOR UPDATE','').replaceAll('NOW()','CURRENT_TIMESTAMP'));
    return [/^SELECT/.test(sql) ? statement.all(...params) : statement.run(...params)];
  };
  const conn = {query, beginTransaction:() => db.exec('BEGIN'), commit:() => db.exec('COMMIT'),
    rollback:async () => db.exec('ROLLBACK'), release() {}};
  Object.assign(pool, {query, getConnection:async () => conn});
  await initializeSignupTerms(pool);
  const user = {id:'invited', name:'Invited', email:'operator@example.test', role:active?'builder':'customer',
    status:active?'active':'pending', profile:JSON.stringify({employee_record_id:'staff', ...(flock && !active && {flock_signup:true})})};
  db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(user.id,user.name,user.email,user.role,user.status,user.profile);
  if (flock) db.prepare("INSERT INTO flock_nodes VALUES(2,?,'pending')").run(user.id);
  const invitation = randomBytes(32).toString('hex');
  const id = flock ? flockActivationId(invitation,user,2) : randomUUID();
  db.prepare('INSERT INTO account_activation_tokens VALUES(?,?,?,?,NULL)').run(id,user.id,hash(invitation),Date.now()+60000);
  const terms = await getSignupTerms(pool,user.role);
  const acceptance = {accepted:true,version:terms.version,sha256:terms.sha256};
  const wallet = nacl.sign.keyPair(), address = bs58.encode(wallet.publicKey);
  const app = express();
  // Separate router instances keep per-IP throttling enabled and isolated per test.
  const {default:router} = await import('../wallet-auth.js?fixture=' + randomUUID());
  app.use(express.json());
  app.use('/api/wallet',router);
  app.use((error,_req,res,_next) => res.status(error.status || 500).json({error:'Request rejected'}));
  const server = app.listen(0,'127.0.0.1');
  await new Promise((resolve,reject) => server.once('listening',resolve).once('error',reject));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  async function post(path,body) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/wallet/' + path, {
      method:'POST', redirect:'error', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    });
    return {status:response.status, data:await response.json(), cache:response.headers.get('cache-control')};
  }
  const challenge = (patch={}) => post('challenge',{address,purpose:'activate',invitation,terms_acceptance:acceptance,...patch});
  const verify = proof => post('verify',proof);
  const sign = (message, key=wallet) => Array.from(nacl.sign.detached(Buffer.from(message),key.secretKey));
  async function proof(patch) {
    const {status,data,cache} = await challenge(patch);
    assert.equal(status,200);
    assert.equal(cache,'no-store');
    assert.ok(!JSON.stringify(data).includes(invitation));
    return {address, nonce:data.nonce, signature:sign(data.message)};
  }
  function untouched() {
    assert.equal(db.prepare('SELECT status FROM users').get().status,user.status);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM user_wallets').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM signup_terms_acceptances').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_logs').get().n,0);
    assert.equal(db.prepare('SELECT used_at FROM account_activation_tokens').get()?.used_at ?? null,null);
  }
  return {db,user,address,challenge,verify,proof,sign,untouched,acceptance,invitation};
}

test('Flock activation requires current role terms and a one-use wallet proof without granting unrelated access', async t => {
  const {db,user,address,challenge,verify,proof,untouched,acceptance,invitation} = await fixture(t);
  assert.equal((await challenge({terms_acceptance:null})).status,428);
  assert.equal((await challenge({terms_acceptance:{...acceptance,version:'previous'}})).status,409);
  const signed = await proof(), second = await proof();
  untouched();
  const stored = db.prepare('SELECT message FROM wallet_challenges WHERE nonce_hash=?').get(hash(signed.nonce)).message;
  assert.ok(!stored.includes(invitation) && !stored.includes(user.email));
  assert.equal(JSON.parse(stored).flock_activation.node,2);
  const {status,data} = await verify(signed);
  assert.equal(status,200);
  assert.equal(data.user.id,user.id);
  assert.equal(data.user.status,'active');
  assert.equal(data.user.flock_operator,true);
  const claims = jwt.verify(data.token,process.env.JWT_SECRET,{issuer:'opentill-smpf'});
  assert.equal(claims.sub,user.id);
  assert.ok(claims.wallet_auth === address);
  const receipt = db.prepare('SELECT * FROM signup_terms_acceptances').get();
  assert.equal(receipt.role,user.role);
  assert.equal(receipt.terms_sha256,acceptance.sha256);
  assert.equal(receipt.version_id,acceptance.version);
  assert.ok(receipt.nonce_hash === hash(signed.nonce));
  assert.ok(receipt.signed_message.startsWith(acceptanceStatement));
  assert.ok(!receipt.signed_message.includes(invitation));
  assert.equal(JSON.parse(db.prepare('SELECT record_json FROM entity_records').get().record_json).is_active,false);
  assert.equal(db.prepare('SELECT status FROM flock_nodes').get().status,'pending');
  assert.equal((await verify(signed)).status,401);
  assert.equal((await verify(second)).status,401);
  assert.equal((await challenge()).status,401);
  const login = await verify(await proof({purpose:'login',invitation:undefined,terms_acceptance:undefined}));
  assert.equal(login.status,200);
  assert.equal(login.data.user.flock_operator,true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM signup_terms_acceptances').get().n,1);
});

test('an active walletless builder may link their first wallet without changing the account role', async t => {
  const {proof,verify,db} = await fixture(t,{active:true});
  const response = await verify(await proof());
  assert.equal(response.status,200);
  assert.equal(response.data.user.role,'builder');
  assert.equal(response.data.user.flock_operator,true);
  assert.equal(db.prepare('SELECT role FROM signup_terms_acceptances').get().role,'builder');
});

test('a different address or signature cannot redeem the link, and a rejected signature consumes its nonce', async t => {
  const {db,proof,verify,untouched,sign} = await fixture(t);
  const other = nacl.sign.keyPair();
  const first = await proof();
  assert.equal((await verify({...first,address:bs58.encode(other.publicKey)})).status,401);
  const message = (await import('../signup-terms.js')).walletSigningMessage(db.prepare('SELECT message FROM wallet_challenges').get().message);
  assert.equal((await verify({...first,signature:sign(message,other)})).status,401);
  assert.equal((await verify(first)).status,401);
  untouched();
  assert.equal((await verify(await proof())).status,200);
});

test('expired or reassigned invitations fail before signing and cannot authorize a later verification', async t => {
  const {db,proof,challenge,verify,untouched} = await fixture(t);
  const signed = await proof();
  for (const [change, restore] of [
    ["UPDATE flock_nodes SET operator_id='someone-else'", "UPDATE flock_nodes SET operator_id='invited'"],
    ["UPDATE flock_nodes SET status='paused'", "UPDATE flock_nodes SET status='pending'"],
    ["UPDATE users SET email='another@example.test'", "UPDATE users SET email='operator@example.test'"],
    ["UPDATE users SET role='super_admin'", "UPDATE users SET role='customer'"],
    ['UPDATE account_activation_tokens SET expires_at=0','UPDATE account_activation_tokens SET expires_at=9999999999999'],
  ]) {
    db.exec(change);
    assert.equal((await challenge()).status,401);
    assert.equal((await verify(signed)).status,401);
    untouched();
    db.exec(restore);
  }
  db.exec('UPDATE wallet_challenges SET expires_at=0');
  assert.equal((await verify(signed)).status,401);
  untouched();
});

test('a wallet linked after challenge issuance prevents a second wallet being attached', async t => {
  const {db,proof,verify} = await fixture(t);
  const signed = await proof();
  db.prepare('INSERT INTO user_wallets VALUES (?,?)').run(bs58.encode(nacl.sign.keyPair().publicKey),'invited');
  assert.equal((await verify(signed)).status,409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM user_wallets').get().n,1);
  assert.equal(db.prepare('SELECT used_at FROM account_activation_tokens').get().used_at,null);
});

test('ordinary invitations retain standard activation without granting Flock membership', async t => {
  const {db,proof,verify} = await fixture(t,{flock:false});
  const signed = await proof({flock:true,node_id:2});
  const response = await verify({...signed,flock_operator:true});
  assert.equal(response.status,200);
  assert.equal(response.data.user.flock_operator,false);
  assert.equal(JSON.parse(db.prepare('SELECT record_json FROM entity_records').get().record_json).is_active,true);
  assert.equal((await verify(signed)).status,401);
});
