import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import nodemailer from 'nodemailer';
import { INVITATION_LOGO_URL } from '../../shared/invitation-branding.js';
import { backfillFlockInvite, initializeFlockInvitations, sendFlockInvite, withInvitations } from '../flock-invitations.js';

const name = 'node2.opentill.io', email = 'operator@example.test';
const admin = {id:'admin', role:'super_admin', status:'active'};
const req = {user:admin, ip:'127.0.0.1'};
const login = 'https://main.opentill.io/FlockLogin';
const marker = 'sensitive-test-fixture';

// Mock the SMTP transport before constructing any invitation. Exercise real
// transactions and application SQL in memory, translating only MySQL syntax.
async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const state = {
    now:Date.parse('2026-12-15T10:00:00Z'), mail:[], transports:[], closed:0,
    reply:async () => ({accepted:[email], rejected:[], response:'250 OK'}),
  };
  const config = {
    SMTP_HOST:'smtp.example.test', SMTP_PORT:'587', SMTP_USER:'mailer@example.test',
    SMTP_PASS:marker, EMAIL_FROM:'openTILL <hello@example.test>',
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  t.mock.method(nodemailer, 'createTransport', options => {
    state.transports.push(options);
    return {
      sendMail(message) { state.mail.push(message); return state.reply(); },
      close() { state.closed++; },
    };
  });
  db.function('utc_now', () => new Date(state.now).toISOString());
  db.function('age_limit', () => new Date(state.now - 300000).toISOString());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, status TEXT, email TEXT, profile TEXT);
    CREATE TABLE flock_nodes(id INTEGER PRIMARY KEY, operator_id TEXT, status TEXT, token_hash TEXT);
    CREATE TABLE user_wallets(user_id TEXT, wallet_address TEXT);
    CREATE TABLE audit_logs(id INTEGER PRIMARY KEY,user_id TEXT,action TEXT,entity_name TEXT,record_id TEXT,ip_address TEXT,details TEXT);
    INSERT INTO users VALUES ('admin','super_admin','active','admin@example.test','{}'),
      ('operator','builder','active','operator@example.test','{}');
    INSERT INTO user_wallets VALUES ('operator','private-test-address');
    INSERT INTO flock_nodes VALUES (2,'operator','pending',NULL),(3,'operator','pending',NULL);
    INSERT INTO audit_logs VALUES (1,'admin','flock.create','Flock','2',NULL,
      '{"operator_id":"operator","hostname":"node2.opentill.io"}');`);
  let tail = Promise.resolve();
  const pool = {
    async getConnection() {
      const previous = tail;
      let release;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      return {...pool, beginTransaction:() => db.exec('BEGIN'), commit:() => db.exec('COMMIT'),
        rollback:() => db.exec('ROLLBACK'), release};
    },
    async query(text, params = []) {
      const statement = db.prepare(text.replace(/ FOR UPDATE/g, '').replace(/\) ENGINE=.+/, ')')
        .replaceAll('UTC_TIMESTAMP(3) - INTERVAL 5 MINUTE', 'age_limit()').replaceAll('UTC_TIMESTAMP(3)', 'utc_now()'));
      return /^SELECT/.test(text) ? [statement.all(...params)] : [{affectedRows:statement.run(...params).changes}];
    },
  };
  await initializeFlockInvitations(pool);
  const snapshot = async () => (await withInvitations(pool, {nodes:[{id:2}, {id:3}]})).nodes;
  const audit = () => db.prepare('SELECT * FROM audit_logs WHERE id > 1 ORDER BY id').all();
  return {pool, db, state, snapshot, audit};
}

test('the only recipient is the assigned operator and the invitation grants no credentials', async t => {
  const {pool, state, snapshot, audit} = await fixture(t);
  assert.deepEqual((await snapshot())[0], {id:2, invitation_status:'unsent', invitation_at:null});
  const overrides = {email:'other@example.test', to:'other@example.test', url:'https://example.test', code:marker};
  const result = await sendFlockInvite(pool, {...req, body:overrides}, 2, {...overrides, initial:true});
  assert.deepEqual(result, {success:true, hostname:name, invitation_status:'accepted'});
  const [message] = state.mail;
  assert.equal(state.closed, 1);
  assert.equal(state.transports[0].requireTLS, true);
  assert.equal(message.to, email);
  assert.equal(message.disableFileAccess && message.disableUrlAccess, true);
  assert.ok(message.html.includes(INVITATION_LOGO_URL));
  assert.ok(message.html.includes('href="' + login + '"'));
  assert.ok(message.text.includes(login));
  assert.match(message.text, /wallet already linked/);
  assert.match(message.text, /node2\.opentill\.io/);
  assert.doesNotMatch(JSON.stringify(message), /other@|sensitive-test-fixture|private-test-address|invite=|token=|code=|FlockLogin[?#]/);
  const nodes = await snapshot();
  assert.deepEqual(nodes[0], {id:2, invitation_status:'accepted', invitation_at:new Date(state.now).toISOString()});
  assert.equal(nodes[1].invitation_status, 'unsent');
  assert.deepEqual(audit().map(row => row.action), ['flock.invitation.pending', 'flock.invitation.accepted']);
  assert.ok(audit().every(row => row.user_id === admin.id));
  assert.doesNotMatch(JSON.stringify([nodes, audit(), result]), /@|sensitive-test-fixture|private-test-address/);
});

test('manual sends require the signed-in Super Admin, never request flags, preview or demo', async t => {
  const {pool, state, audit} = await fixture(t);
  for (const context of [
    {}, {user:{...admin, status:'disabled'}}, {user:{...admin, role:'admin'}},
    {user:{role:'builder', status:'active'}, body:{role:'super_admin', admin:true}},
    {...req, actor:admin}, {...req, merchantContext:{}}, {...req, merchantPreview:true},
    {...req, demoSession:true}, {user:{...admin, profile:{is_impersonating:true}}},
  ]) await assert.rejects(sendFlockInvite(pool, context, 2, {backfill:true}), {status:403});
  for (const id of [0, 1, 21, 2.1, '2', null]) await assert.rejects(sendFlockInvite(pool, req, id), {status:400});
  await assert.rejects(sendFlockInvite(pool, req, 20), {status:404});
  assert.equal(state.mail.length + audit().length, 0);
});

test('unlinked, ineligible and unsafe destination accounts cannot be invited', async t => {
  const {pool, db, audit, state} = await fixture(t);
  for (const [field,value] of [
    ['status','disabled'], ['role','super_admin'], ['role','admin'], ['profile','{"is_demo":true}'],
    ['profile','{"is_impersonating":true}'], ['email','pending@wallet.invalid'],
    ['email','one@example.test,two@example.test'], ['email','one@example.test\r\nBcc:another@example.test'],
  ]) {
    db.prepare(`UPDATE users SET ${field}=? WHERE id='operator'`).run(value);
    await assert.rejects(sendFlockInvite(pool, req, 2), {status:409});
    db.exec("UPDATE users SET role='builder',status='active',profile='{}',email='operator@example.test' WHERE id='operator'");
  }
  db.exec('DELETE FROM user_wallets');
  await assert.rejects(sendFlockInvite(pool, req, 2), {status:409});
  assert.equal(state.mail.length + audit().length, 0);
});

test('overlapping requests reserve once, show pending, and limit retries per node', async t => {
  const {pool, state, snapshot} = await fixture(t);
  let finish, started;
  const ready = new Promise(resolve => { started = resolve; });
  state.reply = () => new Promise(resolve => { finish = resolve; started(); });
  const first = sendFlockInvite(pool, req, 2);
  await ready;
  assert.equal((await snapshot())[0].invitation_status, 'pending');
  await assert.rejects(sendFlockInvite(pool, req, 2), {status:429});
  await assert.rejects(backfillFlockInvite(pool, 2), {status:409});
  assert.equal(state.mail.length, 1);
  state.reply = async () => ({accepted:[email]});
  await sendFlockInvite(pool, req, 3);
  finish({accepted:[email]});
  await first;
  state.now += 300000;
  await assert.rejects(sendFlockInvite(pool, req, 2, {initial:true}), {status:409});
  await sendFlockInvite(pool, req, 2);
  assert.equal(state.mail.length, 3);
});

test('SMTP rejections and timeouts never imply acceptance or expose mail diagnostics', async t => {
  const {pool, db, state, snapshot, audit} = await fixture(t);
  for (const [result, expected] of [
    [{accepted:[], messageId:marker}, 'failed'],
    [{accepted:['other@example.test']}, 'failed'],
    [{accepted:[email], rejected:[email]}, 'failed'],
    [{accepted:[email], response:'550 rejected'}, 'failed'],
    [Object.assign(new Error(marker), {code:'EENVELOPE', accepted:[email], responseCode:550}), 'failed'],
    [Object.assign(new Error(marker), {code:'ETIMEDOUT', accepted:[email]}), 'unknown'],
    [Object.assign(new Error(marker), {code:'ECONNRESET'}), 'unknown'],
  ]) {
    state.reply = async () => { if (result instanceof Error) throw result; return result; };
    assert.deepEqual(await sendFlockInvite(pool, req, 2), {success:true, hostname:name, invitation_status:expected});
    assert.equal((await snapshot())[0].invitation_status, expected);
    state.now += 300001;
  }
  assert.doesNotMatch(JSON.stringify(audit()), /@|sensitive-test-fixture|accepted/);
  assert.equal(state.closed, state.mail.length);
  db.exec("UPDATE flock_invitations SET status='pending'");
  assert.equal((await snapshot())[0].invitation_status, 'unknown');
  db.exec("UPDATE flock_nodes SET operator_id='another' WHERE id=2");
  assert.equal((await snapshot())[0].invitation_status, 'unsent');
});

test('refuses absent configuration and Gmail transport without opening any connection', async t => {
  const {pool, state} = await fixture(t);
  for (const [key,value] of [['SMTP_HOST','smtp.gmail.com'], ['SMTP_HOST','smtp-relay.GMAIL.com.'],
    ['SMTP_HOST','smtp.googlemail.com'], ['SMTP_USER','test@gmail.com'], ['EMAIL_FROM','Test <test@gmail.com>'],
    ['SMTP_PASS','']]) {
    const old = process.env[key];
    process.env[key] = value;
    assert.equal((await sendFlockInvite(pool, req, 2)).invitation_status, 'failed');
    process.env[key] = old;
    state.now += 300001;
  }
  assert.equal(state.transports.length, 0);
});

test('server-only backfill requires the original matching creation and records a system action exactly once', async t => {
  const {pool, state, audit} = await fixture(t);
  assert.equal((await backfillFlockInvite(pool, 2)).invitation_status, 'accepted');
  assert.ok(audit().every(row => row.user_id === null && JSON.parse(row.details).creation_audit_id === 1));
  state.now += 86400000;
  await assert.rejects(backfillFlockInvite(pool, 2), {status:409});
  assert.equal(state.mail.length, 1);
});

test('backfill fails closed on mismatches, ambiguous authorization, enrollment or a previous failed attempt', async t => {
  const {pool, db, state} = await fixture(t);
  for (const mutation of [
    "UPDATE users SET role='builder' WHERE id='admin'", "UPDATE users SET status='disabled' WHERE id='admin'",
    "UPDATE audit_logs SET action='flock.assign'", "UPDATE audit_logs SET record_id='3'",
    "UPDATE audit_logs SET details='{\"operator_id\":\"other\",\"hostname\":\"node2.opentill.io\"}'",
    "UPDATE audit_logs SET details='{\"operator_id\":\"operator\",\"hostname\":\"node3.opentill.io\"}'",
    'INSERT INTO audit_logs SELECT 2,user_id,action,entity_name,record_id,ip_address,details FROM audit_logs',
    "UPDATE flock_nodes SET token_hash='nonempty'", "UPDATE flock_nodes SET status='paused'",
  ]) {
    db.exec(mutation);
    await assert.rejects(backfillFlockInvite(pool, 2), {status:409});
    db.exec("DELETE FROM audit_logs WHERE id=2; UPDATE users SET role='super_admin',status='active' WHERE id='admin';" +
      "UPDATE flock_nodes SET token_hash=NULL,status='pending'; UPDATE audit_logs SET record_id='2', action='flock.create'," +
      "details='{\"operator_id\":\"operator\",\"hostname\":\"node2.opentill.io\"}'");
  }
  assert.equal(state.mail.length, 0);
  state.reply = async () => ({accepted:[]});
  assert.equal((await backfillFlockInvite(pool, 2)).invitation_status, 'failed');
  state.now += 86400000;
  await assert.rejects(backfillFlockInvite(pool, 2), {status:409});
  assert.equal(state.mail.length, 1);
});
