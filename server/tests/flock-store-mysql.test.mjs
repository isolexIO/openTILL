import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {
  addOperatorNode, authenticateAgent, autoBalance, effectiveEntry, enroll, initializeFlock, issueCode, manageFlock,
  operatorMembership, overview, proofFor,
} from '../flock-store.js';
import {initializeFlockPayments, managePayments, processFlockPayments, withPayments} from '../flock-payouts.js';

// Opt in explicitly with FLOCK_MYSQL_TEST=1 and the application's MYSQL_* settings.
// A single dedicated connection owns every fixture and drops them all on close.
async function temporaryStore(t, payments = false) {
  const {default: mysql} = await import('mysql2/promise');
  const env = process.env;
  assert.ok(env.MYSQL_USER && env.MYSQL_DATABASE, 'Set MYSQL_USER and MYSQL_DATABASE');
  const connection = await mysql.createConnection({
    host: env.MYSQL_HOST || '127.0.0.1', port: Number(env.MYSQL_PORT || 3306),
    user: env.MYSQL_USER, database: env.MYSQL_DATABASE, password: env.MYSQL_PASSWORD,
    timezone: 'Z', charset: 'utf8mb4', multipleStatements: false,
  }).catch(e => { throw new Error('MySQL test connection failed (' + e.code + ')'); });
  t.after(() => connection.end());
  const prefix = 'tmp_flock_' + randomBytes(10).toString('hex') + '_';
  const core = ['users', 'entity_records', 'audit_logs','user_wallets'];
  const processors = {stripe_merchant_payments: 'stripe-merchant-payments',
    paypal_payment_attempts: 'paypal-payments', moonpay_commerce_attempts: 'moonpay-commerce-payments'};
  const allowed = new Set([...core, 'flock_nodes', 'flock_policy', 'flock_assignments', 'flock_coverage',
    'flock_budgets', 'flock_awards', 'flock_routes', 'merchant_copy', ...Object.keys(processors)]);
  const created = new Set();
  async function query(sql, params = []) {
    assert.match(sql, /^\s*(SELECT |INSERT |UPDATE |CREATE TABLE IF NOT EXISTS )/i);
    assert.doesNotMatch(sql, /;|--|\/\*|`/);
    const ddl = /^\s*CREATE TABLE IF NOT EXISTS /i.test(sql);
    const names = new Set();
    // MySQL cannot join the same temporary table twice. Mirror only the merchant
    // side of the receipt query and leave its target and all predicates intact.
    if (sql.includes('FROM audit_logs a')) sql = sql.replace('JOIN entity_records m ON', 'JOIN merchant_copy m ON');
    const mapped = sql.replace(/(^\s*(?:CREATE TABLE IF NOT EXISTS|UPDATE)|\b(?:JOIN|FROM|INTO))\s+(\w+)/gi, (_, keyword, name) => {
      assert.ok(allowed.has(name) && (ddl || created.has(name)), 'Unmapped test table');
      assert.ok(!names.has(name), 'Cannot reopen a temporary table within one statement');
      names.add(name);
      return (ddl ? 'CREATE TEMPORARY TABLE' : keyword) + ' ' + prefix + name;
    });
    if (!names.size) assert.match(sql, /^SELECT UTC_TIMESTAMP\(3\) AS now$/i);
    if (ddl) assert.ok(names.size === 1 && mapped.startsWith('CREATE TEMPORARY TABLE ' + prefix));
    const result = await connection.query(mapped, params).catch(e => {
      throw new Error('Temporary fixture query failed for ' + [...names].join(', ') + ' (' + e.code + ')');
    });
    if (ddl) created.add([...names][0]);
    return result;
  }
  // Use the actual schema literals, without importing db.js or inspecting real tables.
  const source = await readFile(new URL('../db.js', import.meta.url), 'utf8');
  for (const name of core) {
    const start = source.indexOf('CREATE TABLE IF NOT EXISTS ' + name + ' (');
    assert.ok(start >= 0);
    let definition = source.slice(start, source.indexOf('`', start));
    if (name === 'user_wallets') {
      // Reproduce the deployed default and the address-only ALTER from db.js
      // directly in the temporary DDL. Core user IDs use unicode_ci instead.
      definition = definition.replace('wallet_address VARCHAR(64) PRIMARY KEY',
        'wallet_address VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY')
        .replace(/DEFAULT CHARSET=utf8mb4\s*$/, 'DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci');
    }
    await query(definition);
  }
  if (payments) {
    const start = source.indexOf('CREATE TABLE IF NOT EXISTS entity_records (');
    await query(source.slice(start, source.indexOf('`', start)).replace('entity_records', 'merchant_copy'));
    for (const [table, script] of Object.entries(processors)) {
      const file = await readFile(new URL('../' + script + '.js', import.meta.url), 'utf8');
      const start = file.indexOf('CREATE TABLE IF NOT EXISTS ' + table);
      assert.ok(start >= 0);
      // Pin the MySQL 8 default, preserving explicit provider ascii_bin columns.
      await query(file.slice(start, file.indexOf('`', start))
        .replace(/DEFAULT CHARSET=utf8mb4\s*$/, 'DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci'));
    }
  }
  const db = {
    query, getConnection: async () => db, release() {},
    beginTransaction: () => connection.beginTransaction(),
    commit: () => connection.commit(), rollback: () => connection.rollback(),
  };
  await initializeFlock(db);
  if (payments) await initializeFlockPayments(db);
  return db;
}

test('Flock MySQL one operator reserves and enrolls a separate node without disturbing existing agents', {
  skip: process.env.FLOCK_MYSQL_TEST !== '1', timeout: 30_000,
}, async t => {
  const db = await temporaryStore(t);
  const relay = {
    peers: new Map(), sweep() {}, close(id) { this.peers.delete(id); },
    live(id, fingerprint) { return this.peers.get(id)?.fingerprint === fingerprint; },
  };
  const account = role => ({id: randomUUID(), role, status: 'active', email: role + '@example.test'});
  const admin = account('super_admin'), alice = account('builder'), bob = account('ambassador');
  const req = (user, body = {}) => ({user, body, loginWallet:user.id, ip: '127.0.0.1'});
  const manage = (action, fields) => manageFlock(db, relay, req(admin, {action, ...fields}));
  const code = (user, node_id) => issueCode(db, relay, req(user, {node_id}));
  const status = (node_id, status) => manage('status', {node_id, status});
  const denied = (promise, status) => assert.rejects(promise, e => e.status === status);
  await db.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES ?',
    [[admin, alice, bob].map(u => [u.id, u.role, u.email, 'fixture', u.role, u.status, '{}'])]);
  await db.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES ?',[[[alice.id,alice.id],[bob.id,bob.id]]]);
  assert.equal(await operatorMembership(db, req(alice)), false);
  await denied(manageFlock(db, relay, req(alice, {action: 'create', email: bob.email})), 403);
  assert.equal((await manage('create', {email: alice.email})).hostname, 'node2.opentill.io');
  assert.equal((await manage('create', {email: bob.email})).hostname, 'node3.opentill.io');
  assert.equal(await operatorMembership(db, req(alice)), true);
  assert.equal(await operatorMembership(db, {...req(alice),loginWallet:bob.id}), false);
  await denied(issueCode(db,relay,{...req(alice,{node_id:2}),loginWallet:bob.id}),403);
  await denied(code(bob, 2), 403);
  const add = (after_node_id, extra={}) => addOperatorNode(db,req(alice,{action:'add_node',after_node_id,...extra}));
  await denied(add(2),409);
  async function start(id) {
    const ticket = await code(alice,id);
    await denied(enroll(db,ticket.code,'node3.opentill.io'),403);
    const identity = await enroll(db,ticket.code,'node'+id+'.opentill.io');
    const agent = await authenticateAgent(db,identity.token,'1.2.0');
    assert.equal(agent.id,id);
    await denied(status(id,'active'),409);
    await proofFor(db,agent).confirm(null);
    relay.peers.set(id,agent);
    await status(id,'active');
    return identity;
  }
  const original=await start(2);
  const own=()=>overview(db,relay,req(alice),false);
  assert.equal((await own()).add_node_blocker,null);
  await denied(add(2,{operator_id:bob.id}),400);
  await denied(add(2,{status:'active'}),400);
  await denied(addOperatorNode(db,{...req(alice,{action:'add_node',after_node_id:2}),loginWallet:bob.id}),403);
  await denied(add(3),409);
  assert.deepEqual(await add(2),{success:true,node_id:4,hostname:'node4.opentill.io'});
  await denied(add(2),409);
  await denied(add(4),409);
  const waiting=await own();
  assert.match(waiting.add_node_blocker,/pending/);
  assert.deepEqual(waiting.nodes.map(n=>[n.id,n.status,n.enrolled]),[[2,'active',true],[4,'pending',false]]);
  assert.deepEqual((await overview(db,relay,req(bob),false)).nodes.map(n=>n.id),[3]);
  await denied(code(bob,4),403);
  const next=await start(4);
  assert.deepEqual((await own()).nodes.map(n=>[n.id,n.healthy]),[[2,true],[4,true]]);
  await denied(add(2),409);
  await code(alice,4);
  assert.equal((await authenticateAgent(db,original.token,'1.1.1')).id,2);
  await denied(authenticateAgent(db,next.token,'1.2.0'),401);
  assert.deepEqual([...relay.peers.keys()],[2]);
  await start(4);
  await db.query('INSERT INTO flock_nodes (id,operator_id) VALUES (?,?)',[20,bob.id]);
  await denied(add(4),409);
  assert.match((await own()).add_node_blocker,/reserved/);
  assert.equal((await db.query("SELECT record_id FROM audit_logs WHERE action='flock.add_node'"))[0].length,1);
});

test('Flock MySQL lifecycle uses isolated operator identities, verified assignment and bounded coverage', {
  skip: process.env.FLOCK_MYSQL_TEST !== '1', timeout: 30_000,
}, async t => {
  const db = await temporaryStore(t);
  const relay = {
    peers: new Map(), sweep() {}, close(id) { this.peers.delete(id); },
    live(id, fingerprint) { return this.peers.get(id)?.fingerprint === fingerprint; },
  };
  const account = role => ({id: randomUUID(), role, status: 'active', email: role + '@example.test'});
  const admin = account('super_admin'), alice = account('builder'), bob = account('ambassador');
  const req = (user, body = {}) => ({user, body, loginWallet:user.id, ip: '127.0.0.1'});
  const manage = (action, fields) => manageFlock(db, relay, req(admin, {action, ...fields}));
  const code = (user, node_id) => issueCode(db, relay, req(user, {node_id}));
  const status = (node_id, status) => manage('status', {node_id, status});
  const assign = (node_id, merchant_id) => manage('assign', {node_id, merchant_id});
  const denied = (promise, status) => assert.rejects(promise, e => e.status === status);
  await db.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES ?',
    [[admin, alice, bob].map(u => [u.id, u.role, u.email, 'fixture', u.role, u.status, '{}'])]);
  await db.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES ?',[[[alice.id,alice.id],[bob.id,bob.id]]]);
  assert.equal(await operatorMembership(db, req(alice)), false);
  await denied(manageFlock(db, relay, req(alice, {action: 'create', email: bob.email})), 403);
  assert.equal((await manage('create', {email: alice.email})).hostname, 'node2.opentill.io');
  assert.equal((await manage('create', {email: bob.email})).hostname, 'node3.opentill.io');
  assert.equal(await operatorMembership(db, req(alice)), true);
  assert.equal(await operatorMembership(db, {...req(alice),loginWallet:bob.id}), false);
  await denied(issueCode(db,relay,{...req(alice,{node_id:2}),loginWallet:bob.id}),403);
  await denied(code(bob, 2), 403);
  const expired = await code(alice, 2);
  await db.query('UPDATE flock_nodes SET expires_at=UTC_TIMESTAMP(3)-INTERVAL 1 MINUTE WHERE id=2');
  await denied(enroll(db, expired.code), 403);
  const issued = [], tokens = [], agents = [];
  for (const [id, user] of [[2, alice], [3, bob]]) {
    const ticket = await code(user, id);
    const identity = await enroll(db, ticket.code);
    await denied(enroll(db, ticket.code), 403);
    issued.push(ticket.code);
    tokens.push(identity.token);
    const agent = await authenticateAgent(db, identity.token, '1.0.0');
    assert.equal(agent.id, id);
    assert.equal(identity.hostname, 'node' + id + '.opentill.io');
    const proof = proofFor(db, agent);
    assert.deepEqual(await proof.cards(), []);
    await denied(status(id, 'active'), 409);
    await proof.confirm(null);
    await denied(status(id, 'active'), 409);
    relay.peers.set(id, agent);
    await status(id, 'active');
    agents.push({agent, proof});
  }

  await db.query("UPDATE flock_policy SET launched_at='2025-01-01 00:00:00' WHERE id=1");
  const shops = [
    ['old', {}, '2024-12-01'], ['first', {}, '2025-01-02'], ['second', {}, '2025-01-03'],
    ['demo', {is_demo: true}, '2025-01-04'], ['inactive', {status: 'inactive'}, '2025-01-05'],
  ];
  await db.query('INSERT INTO entity_records (entity_name,id,record_json,created_at) VALUES ?',
    [shops.map(([id, props, date]) => ['Merchant', id, JSON.stringify({
      business_name: id, status: 'active', settings: {secret: 'fixture-private'}, ...props,
    }), date])]);
  assert.equal(await autoBalance(db, relay), 2);
  assert.equal(await autoBalance(db, relay), 0);
  const [{agent, proof}, other] = agents;
  // Exercise the production route query and repairs against the shared MySQL
  // schema. Login remains on main for this whole sequence.
  const route = () => effectiveEntry(db,relay,'first');
  assert.deepEqual(await route(), {home:2,node:2});
  relay.close(2);
  assert.deepEqual(await route(), {home:2,node:3});
  assert.deepEqual(await route(), {home:2,node:3});
  relay.close(3);
  assert.deepEqual(await route(), {home:2,node:null});
  assert.deepEqual(await route(), {home:2,node:null});
  relay.peers.set(3,other.agent);
  assert.deepEqual(await route(), {home:2,node:3});
  relay.peers.set(2,agent);
  assert.deepEqual(await route(), {home:2,node:2});
  await autoBalance(db,relay);
  assert.deepEqual(await proof.cards(), [{id: 'first', business_name: 'first'}]);
  assert.deepEqual(await other.proof.cards(), [{id: 'second', business_name: 'second'}]);
  await denied(assign(2, 'demo'), 400);
  assert.equal((await manage('rebalance')).assigned, 1);
  await assign(null, 'old');
  assert.equal(await autoBalance(db, relay), 0);
  // Run overviews before coverage exists. The separate rewards suite provides
  // distinct entity fixtures for its self-join and all payment-provider tables.
  const own = await overview(db, relay, req(alice), false);
  assert.deepEqual(own.nodes.map(n => [n.id, n.merchant_count, n.healthy]), [[2, 1, true]]);
  assert.ok(!own.merchants && !own.nodes[0].operator_email);
  const all = await manage('overview');
  assert.deepEqual(all.nodes.map(n => n.id), [2, 3]);
  assert.deepEqual(all.merchants.map(m => [m.id, m.node_id]), [['first', 2], ['old', null], ['second', 3]]);
  const [audits] = await db.query('SELECT details FROM audit_logs');
  const [stored] = await db.query('SELECT token_hash,code_hash FROM flock_nodes');
  assert.ok(stored.every(row => row.code_hash === null && row.token_hash?.length === 64));
  const visible = JSON.stringify({own, all, audits, stored});
  for (const value of [...issued, ...tokens, 'fixture-private']) assert.equal(visible.includes(value), false);

  await status(2, 'paused');
  assert.ok(!relay.peers.has(2));
  assert.deepEqual(await proof.cards(), []);
  await denied(assign(2, 'old'), 409);
  await denied(status(2, 'active'), 409);
  relay.peers.set(2, agent);
  await proof.confirm(null);
  await status(2, 'active');
  const coverage = async () => (await db.query('SELECT * FROM flock_coverage ORDER BY starts_at'))[0];
  await manage('rate', {enabled: true, rate_duc: 12.3456});
  const first = await proof.confirm(null);
  assert.deepEqual(await coverage(), []);
  const confirm = async timestamp => {
    await wait(15);
    return proof.confirm({timestamp, ids: ['first', 'second', 'old']});
  };
  const second = await confirm(first);
  const third = await confirm(second);
  const rows = await coverage();
  assert.deepEqual(rows.map(r => [r.node_id, r.merchant_id, +r.starts_at, +r.ends_at, Number(r.rate_duc)]),
    [[2, 'first', first, third, 12.3456]]);
  await manage('rate', {enabled: true, rate_duc: 30});
  const [[policy]] = await db.query('SELECT changed_at FROM flock_policy');
  const fourth = await confirm(third);
  const windows = await coverage();
  assert.equal(windows.length, 2);
  assert.equal(+windows[0].ends_at, third);
  assert.equal(+windows[1].starts_at, +policy.changed_at);
  assert.equal(+windows[1].ends_at, fourth);
  assert.equal(Number(windows[1].rate_duc), 30);
  await db.query('UPDATE flock_nodes SET verified_at=UTC_TIMESTAMP(3)-INTERVAL 90 SECOND WHERE id=2');
  const [[offline]] = await db.query('SELECT verified_at FROM flock_nodes WHERE id=2');
  await denied(assign(2, 'old'), 409);
  await confirm(+offline.verified_at);
  assert.deepEqual(await coverage(), windows);
  await code(alice, 2);
  await denied(authenticateAgent(db, tokens[0], '1.0.0'), 401);
  await denied(proof.confirm(null), 403);
  assert.deepEqual(await proof.cards(), []);
  const fresh='invite@example.test';
  const reserved=await manage('create',{email:fresh,role:'super_admin'});
  const [[pending]]=await db.query('SELECT id,role,status FROM users WHERE email=?',[fresh]);
  assert.equal(pending.role,'customer');
  assert.equal(pending.status,'pending');
  await denied(code(pending,reserved.node_id),403);
  await denied(manage('create',{email:fresh}),400);
});

test('Flock MySQL settles an approved award once and holds uncertain payments with their reservations', {
  skip: process.env.FLOCK_MYSQL_TEST !== '1', timeout: 30_000,
}, async t => {
  const db = await temporaryStore(t, true);
  const wallet = 'A'.repeat(44), other = 'B'.repeat(44);
  const operator = {id: randomUUID(), role: 'builder', status: 'active'};
  const admin = {id: randomUUID(), role: 'super_admin', status: 'active'};
  const req = (user, body = {}) => ({user, body, ip: '127.0.0.1'});
  const relay = {live: () => false};
  const view = async isAdmin => withPayments(db,
    await overview(db, relay, req(isAdmin ? admin : operator), isAdmin), isAdmin);
  const budget = async () => (await db.query('SELECT * FROM flock_budgets ORDER BY seq DESC LIMIT 1'))[0][0];
  const awards = async () => (await db.query('SELECT * FROM flock_awards'))[0];
  await db.query('INSERT INTO users (id,name,email,password_hash,role,profile) VALUES (?,?,?,?,?,?)',
    [operator.id, 'Builder', 'builder@example.invalid', 'fixture', operator.role, JSON.stringify({smpf_wallet_address: wallet})]);
  await db.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES (?,?)', [wallet, operator.id]);
  await db.query("INSERT INTO flock_nodes (id,operator_id,status) VALUES (2,?,'active')", [operator.id]);
  const [[userColumns]] = await db.query('SELECT COLLATION(id) AS id_kind FROM users');
  const [[walletColumns]] = await db.query('SELECT COLLATION(user_id) AS id_kind,COLLATION(wallet_address) AS address_kind FROM user_wallets');
  assert.equal(userColumns.id_kind, 'utf8mb4_unicode_ci');
  assert.equal(walletColumns.id_kind, 'utf8mb4_0900_ai_ci');
  assert.equal(walletColumns.address_kind, 'ascii_bin');
  assert.equal((await view(false)).nodes[0].payout_wallet, wallet);
  await db.query('UPDATE user_wallets SET wallet_address=? WHERE user_id=?', [wallet.toLowerCase(),operator.id]);
  assert.equal((await view(false)).nodes[0].wallet_ready, false);
  await db.query('UPDATE user_wallets SET wallet_address=?,user_id=? WHERE user_id=?', [wallet,admin.id,operator.id]);
  assert.equal((await view(false)).nodes[0].wallet_ready, false);
  await db.query('UPDATE user_wallets SET user_id=? WHERE user_id=?', [operator.id,admin.id]);
  assert.equal((await view(false)).nodes[0].wallet_ready, true);

  // A synthetic covered $1,000 order yields 4 DUC through the actual receipt SQL.
  const merchant = JSON.stringify({id: 'shop', status: 'active'});
  await db.query("INSERT INTO merchant_copy (entity_name,id,record_json) VALUES ('Merchant','shop',?)", [merchant]);
  await db.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('Merchant','shop',?),('Order','order1',?)",
    [merchant, JSON.stringify({id: 'order1', merchant_id: 'shop', total: 1000, currency: 'USD', status: 'completed',
      payment_status: 'paid', payment_provider: 'stripe', payment_details: {provider: 'stripe'},
      transaction_id: 'receipt', paid_at: '2026-12-01T10:00:03.500Z', stripe_merchant_payment_id: 'attempt',
      stripe_payment: {account: 'acct', status: 'succeeded'}})]);
  await db.query(`INSERT INTO flock_coverage (node_id,merchant_id,starts_at,ends_at,rate_duc)
    VALUES (2,'shop','2026-12-01 10:00:01.500','2026-12-01 10:00:11.000',4)`);
  await db.query(`INSERT INTO stripe_merchant_payments (id,merchant_id,target_type,target_id,environment,
    amount_cents,account_id,status,payment_intent_id,currency,request_hash)
    VALUES ('attempt','shop','order','order1','live',100000,'acct','paid','receipt','usd','fixture')`);
  await db.query(`INSERT INTO audit_logs (action,entity_name,record_id,created_at,details)
    VALUES ('stripe.merchant.payment.verified','Order','order1',FROM_UNIXTIME(?),?)`,
    [Date.parse('2026-12-01T10:00:03Z') / 1000, JSON.stringify({payment_id: 'attempt', payment_intent_id: 'receipt'})]);
  assert.equal((await view(false)).nodes[0].available_duc, 4);

  // Only chain interactions are mocked. No Solana module, credentials or RPC.
  const sent = [], built = [], results = new Map();
  const chain = {
    async prepareFlockBudget(input) {
      assert.deepEqual([input.amount, input.daily_duc, input.fee_sol], ['10.0000', '5.0000', '0.020000000']);
      return {vault: input.signer, source: 'fixture-source', payer: input.id, cipher: 'fixture-private-cipher',
        transaction: 'fixture-unsigned-' + input.id, policy: 'fixture-policy', last_height: 100};
    },
    async signFlockBudget({budget: b, signed}) {
      assert.equal(b.transaction, 'fixture-unsigned-' + b.id);
      assert.equal(signed, 'fixture-signed-' + b.id);
      return {signature: 'fund-' + b.id, raw: signed};
    },
    async buildFlockPayment({id, wallet: to, amount, budget: b}) {
      assert.equal(to, wallet);
      assert.equal(amount, '1.2500');
      assert.equal(b.transaction, 'fixture-unsigned-' + b.id);
      built.push(id);
      return {signature: 'award-' + id, raw: 'fixture-payment-' + id, gross_duc: '1.2501',
        cost_lamports: 5000, last_height: 200};
    },
    async flockTxStatus(signature, height) {
      assert.equal(Number(height), signature.startsWith('fund-') ? 100 : 200);
      return results.get(signature) ?? 'pending';
    },
    async broadcastFlock(raw) { sent.push(raw); },
  };
  const manage = (action, data) => managePayments(db, req(admin, {action, ...data}), chain);
  const tick = () => processFlockPayments(db, chain);
  const terms = {amount: '10', daily_duc: '5', fee_sol: '0.02', signer: other};
  await assert.rejects(managePayments(db, req(operator, {action: 'prepare_budget', ...terms}), chain), {status: 403});
  const failed = await manage('prepare_budget', terms);
  await manage('fund_budget', {id: failed.id, signed: 'fixture-signed-' + failed.id});
  results.set('fund-' + failed.id, 'failed');
  await tick();
  assert.equal((await budget()).status, 'failed');
  const prepared = await manage('prepare_budget', terms);
  const id = prepared.id, signed = 'fixture-signed-' + id;
  assert.equal((await budget()).status, 'prepared');
  assert.ok(!prepared.cipher);
  await assert.rejects(manage('autopay', {id, enabled: true}), {status: 409});
  await manage('fund_budget', {id, signed});
  await assert.rejects(manage('fund_budget', {id, signed}), {status: 409});
  const funding = await budget();
  assert.equal(funding.status, 'funding');
  assert.equal(funding.raw_tx, signed);
  assert.equal(sent.length, 0);
  await tick();
  assert.deepEqual(sent, [signed]);
  results.set(funding.signature, 'finalized');
  await tick();
  const funded = await budget();
  assert.equal(funded.status, 'funded');
  assert.equal(funded.raw_tx, null);
  assert.ok(!funded.enabled);
  const approval = {node_id: 2, amount: '1.25', previous_approved: '0', payout_wallet: wallet};
  await assert.rejects(managePayments(db, req(operator, {action: 'approve_reward', ...approval}), chain), {status: 403});
  await assert.rejects(manage('approve_reward', {...approval, payout_wallet: other}), {status: 409});
  await assert.rejects(manage('approve_reward', {...approval, amount: '4.0001'}), {status: 409});
  await manage('approve_reward', approval);
  await assert.rejects(manage('approve_reward', approval), {status: 409});
  await tick();
  assert.equal((await awards())[0].status, 'approved');
  assert.equal(built.length, 0);
  await manage('autopay', {id, enabled: true});
  await tick();
  const [submitted] = await awards();
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.raw_tx, 'fixture-payment-' + submitted.id);
  assert.equal((await budget()).remaining_duc, '8.7499');
  assert.equal(Number((await budget()).remaining_lamports), 19_995_000);
  assert.deepEqual(sent, [signed]);
  await tick();
  await tick();
  assert.deepEqual(sent, [signed, submitted.raw_tx, submitted.raw_tx]);
  assert.deepEqual(built, [submitted.id]);
  results.set(submitted.signature, 'finalized');
  await tick();
  await tick();
  const [paid] = await awards();
  assert.equal(paid.status, 'paid');
  assert.equal(paid.raw_tx, null);
  assert.ok(paid.paid_at);
  const own = await view(false), all = await view(true);
  assert.equal(own.nodes[0].paid_duc, 1.25);
  assert.equal(own.nodes[0].available_duc, 2.75);
  assert.ok(!own.budget);
  assert.equal(all.budget.id, id);
  const [audit] = await db.query('SELECT details FROM audit_logs');
  assert.doesNotMatch(JSON.stringify({own, all, audit}), /fixture-private-cipher|fixture-signed-|fixture-payment-|fixture-unsigned-/);
  await manage('approve_reward', {...approval, previous_approved: '1.2500'});
  await tick();
  const pending = (await awards()).find(a => a.status === 'submitted');
  assert.ok(pending);
  results.set(pending.signature, 'expired');
  await tick();
  await tick();
  const held = await budget();
  assert.equal(held.status, 'review');
  assert.ok(!held.enabled);
  assert.equal(held.remaining_duc, '7.4998');
  assert.equal(Number(held.remaining_lamports), 19_990_000);
  assert.equal((await awards()).find(a => a.id === pending.id).status, 'review');
  assert.equal((await view(false)).nodes[0].payout_hold, true);
  assert.equal(built.length, 2);
});
