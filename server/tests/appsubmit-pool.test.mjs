// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router from '../ambassador-appsubmit.js';
import {eligibleAmbassador, allocateAppSubmit, processAppSubmitQueue, initializeAppSubmitPool, lockAppSubmitProgram, approveAppSubmit, saveAmbassadorWithAppSubmitApproval, deleteAmbassadorWithAppSubmitApproval} from '../appsubmit-pool.js';

after(() => pool.end());

test('automatic allocation requires an active, non-demo ambassador', () => {
  assert.equal(eligibleAmbassador({id: 'active', status: 'active'}), true);
  for (const status of ['pending', 'trial', 'inactive', 'suspended', 'disabled', 'deleted', 'archived', '', undefined]) {
    assert.equal(!!eligibleAmbassador({id: 'a', status}), false);
  }
  for (const flag of ['is_demo', 'demo_session_id', 'is_deleted']) {
    assert.equal(!!eligibleAmbassador({id: 'a', status: 'active', [flag]: true}), false);
  }
  assert.equal(!!eligibleAmbassador(null), false);
});

test('MySQL pool assignment preserves ownership, idempotence, FIFO order and transaction rollback', {
  skip: process.env.APPSUBMIT_DB_TEST !== '1'
}, async t => {
  // Every table used here is connection-local and shadows its production name.
  // No fixture is written through the ordinary pool or to a permanent table.
  const conn = await pool.getConnection();
  t.after(() => conn.release());
  await conn.query(`CREATE TEMPORARY TABLE north_agent_program (
    id TINYINT PRIMARY KEY, parent_agent_id VARCHAR(100) NOT NULL)`);
  await conn.query(`CREATE TEMPORARY TABLE entity_records (
    entity_name VARCHAR(80),id VARCHAR(100),record_json JSON,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(entity_name,id))`);
  await conn.query(`CREATE TEMPORARY TABLE ambassador_appsubmit_profiles (
    ambassador_id CHAR(36) PRIMARY KEY,source_id VARCHAR(100) UNIQUE NOT NULL,
    apply_url VARCHAR(500) NOT NULL,parent_agent_id VARCHAR(100) NOT NULL,
    campaign_name VARCHAR(160) NOT NULL,verification_note VARCHAR(1000) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,version INT NOT NULL DEFAULT 1,
    updated_by CHAR(36) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await conn.query(`CREATE TEMPORARY TABLE audit_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,user_id CHAR(36),action VARCHAR(100),
    entity_name VARCHAR(80),record_id VARCHAR(100),ip_address VARCHAR(45),details JSON)`);
  await conn.query("INSERT INTO north_agent_program VALUES (1,'424242')");
  await initializeAppSubmitPool({query: (sql, values) => conn.query(sql.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TEMPORARY TABLE IF NOT EXISTS'), values)});

  const request = {user: {id: 'fixture-admin', role: 'super_admin'}, ip: null};
  let auditFails = false, claimFails = false;
  const query = (sql, values) => {
    if (auditFails && sql.startsWith('INSERT INTO audit_logs')) throw Error('Fixture audit failure');
    if (claimFails && sql.startsWith('UPDATE north_appsubmit_inventory SET state=')) return Promise.resolve([{affectedRows: 0}]);
    return conn.query(sql, values);
  };
  const db = {query, beginTransaction: () => conn.beginTransaction(), commit: () => conn.commit(), rollback: () => conn.rollback(), release() {}};
  const dbPool = {getConnection: async () => db};
  const person = async (id, patch = {}, created = '2026-01-01 00:00:00') => {
    await conn.query('INSERT INTO entity_records(entity_name,id,record_json,created_at) VALUES(?,?,?,?)',
      ['Ambassador', id, JSON.stringify({id, status: 'active', updated_date: '2026-01-01T00:00:00.000Z', ...patch}), created]);
  };
  const source = async (suffix, patch = {}) => {
    const row = {source: `424242.${suffix}`, parent: '424242', state: 'available', ambassador: null, ...patch};
    await conn.query(`INSERT INTO north_appsubmit_inventory
      (source_id,apply_url,parent_agent_id,campaign_name,verification_note,state,ambassador_id,created_by)
      VALUES(?,?,?,?,?,?,?,?)`, [row.source, `https://apply.paymentshub.com/?source=${row.source}`, row.parent,
      'Fixture profile', 'Confirmed existing North profile', row.state, row.ambassador, request.user.id]);
  };
  const allocate = async id => {
    await db.beginTransaction();
    try {
      const program = await lockAppSubmitProgram(db);
      const result = await allocateAppSubmit(db, request, id, program);
      await db.commit();
      return result;
    } catch (error) {
      await db.rollback();
      throw error;
    }
  };
  const counts = async () => {
    const [[profiles]] = await conn.query('SELECT COUNT(*) AS n FROM ambassador_appsubmit_profiles');
    const [[assigned]] = await conn.query("SELECT COUNT(*) AS n FROM north_appsubmit_inventory WHERE state='assigned'");
    return [Number(profiles.n), Number(assigned.n)];
  };

  await person('oldest', {}, '2026-01-01 00:00:00');
  await person('newest', {}, '2026-01-02 00:00:00');
  await person('self-registered');
  await person('demo', {is_demo: true});
  await person('pending', {status: 'pending'});
  await person('deleted', {is_deleted: true});
  await person('demo-session', {demo_session_id: 'demo'});
  for (const id of ['demo', 'pending', 'deleted', 'demo-session']) {
    assert.equal((await allocate(id)).assignment_status, 'not_eligible');
  }
  assert.equal((await allocate('self-registered')).assignment_status, 'awaiting_approval');
  assert.equal((await allocate('oldest')).assignment_status, 'awaiting_approval');
  for (const role of ['ambassador', 'admin', 'merchant_owner']) {
    await assert.rejects(approveAppSubmit(db, {user: {id: 'fixture-admin', role}}, {id: 'oldest', status: 'active'}), error => error.status === 403);
  }
  await assert.rejects(approveAppSubmit(db, {...request, merchantPreview: true}, {id: 'oldest', status: 'active'}), error => error.status === 403);
  await conn.beginTransaction();
  auditFails = true;
  await assert.rejects(approveAppSubmit(db, request, {id: 'oldest', status: 'active'}), /audit failure/);
  await conn.rollback();
  auditFails = false;
  const [[notApproved]] = await conn.query('SELECT COUNT(*) AS n FROM north_appsubmit_approvals');
  assert.equal(Number(notApproved.n), 0);
  for (const id of ['oldest', 'newest']) {
    await conn.beginTransaction();
    await lockAppSubmitProgram(db);
    await approveAppSubmit(db, request, {id, status: 'active'});
    await conn.commit();
  }
  assert.equal((await allocate('oldest')).assignment_status, 'waiting_for_profile');
  await source(1, {state: 'paused'});
  await source(2, {parent: '999999'});
  assert.equal((await allocate('oldest')).assignment_status, 'waiting_for_profile');
  await source(3);

  auditFails = true;
  await assert.rejects(allocate('oldest'), /audit failure/);
  assert.deepEqual(await counts(), [0, 0]);
  auditFails = false;
  claimFails = true;
  await assert.rejects(allocate('oldest'), error => error.status === 409);
  assert.deepEqual(await counts(), [0, 0]);
  claimFails = false;

  assert.deepEqual(await processAppSubmitQueue({dbPool, request}), {assigned: 1});
  const [[first]] = await conn.query('SELECT * FROM ambassador_appsubmit_profiles');
  assert.equal(first.ambassador_id, 'oldest');
  assert.equal(first.source_id, '424242.3');
  assert.deepEqual(await counts(), [1, 1]);
  assert.equal((await allocate('oldest')).assignment_status, 'already_attached');
  assert.equal((await allocate('newest')).assignment_status, 'waiting_for_profile');
  assert.deepEqual(await processAppSubmitQueue({dbPool, request}), {assigned: 0});
  const [[logged]] = await conn.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action='ambassador.appsubmit.auto_assigned'");
  assert.equal(Number(logged.n), 1);

  // A paused attachment still reserves its source. Neither repeated allocation
  // nor a new profile becoming available may replace it automatically.
  await conn.query("UPDATE ambassador_appsubmit_profiles SET active=FALSE WHERE ambassador_id='oldest'");
  await source(4);
  assert.equal((await allocate('oldest')).assignment_status, 'already_attached');
  assert.deepEqual(await processAppSubmitQueue({dbPool, request}), {assigned: 1});
  const [profiles] = await conn.query('SELECT ambassador_id,source_id,active FROM ambassador_appsubmit_profiles ORDER BY ambassador_id');
  assert.equal(profiles.find(row => row.ambassador_id === 'oldest').source_id, '424242.3');
  assert.equal(profiles.find(row => row.ambassador_id === 'oldest').active, 0);
  assert.equal(profiles.find(row => row.ambassador_id === 'newest').source_id, '424242.4');
  assert.deepEqual(await counts(), [2, 2]);
  await assert.rejects(conn.query(`INSERT INTO ambassador_appsubmit_profiles
    (ambassador_id,source_id,apply_url,parent_agent_id,campaign_name,verification_note,updated_by)
    VALUES('another','424242.3','https://apply.paymentshub.com/?source=424242.3','424242','Fixture','Fixture','fixture-admin')`),
  error => error.code === 'ER_DUP_ENTRY');

  await conn.query("UPDATE north_agent_program SET parent_agent_id='999999' WHERE id=1");
  await assert.rejects(processAppSubmitQueue({dbPool, request}), error => error.status === 409);
  assert.deepEqual(await counts(), [2, 2]);
  await conn.query("UPDATE north_agent_program SET parent_agent_id='424242' WHERE id=1");

  const original = {query: pool.query, getConnection: pool.getConnection};
  pool.query = query;
  pool.getConnection = dbPool.getConnection;
  t.after(() => {pool.query = original.query; pool.getConnection = original.getConnection;});
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (req.headers['x-role']) req.user = {id: request.user.id, role: req.headers['x-role'], profile: {ambassador_id: 'oldest'}};
    if (req.headers['x-preview']) req.merchantPreview = true;
    next();
  });
  app.use(router);
  app.use((error, req, res, next) => res.status(error.status || 500).json({error: 'fixture'}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {server.closeAllConnections(); await new Promise(resolve => server.close(resolve));});
  const post = async (path, body = {}, role = 'super_admin', preview = false) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ambassador-appsubmit/${path}`, {
      method: 'POST',
      headers: {'content-type': 'application/json', ...(role ? {'x-role': role} : {}), ...(preview ? {'x-preview': '1'} : {})},
      body: JSON.stringify(body)
    });
    return {status: response.status, body: await response.json()};
  };
  const input = {source: '424242.5', campaign_name: 'Unassigned fixture', verification_note: 'Confirmed in North', confirmed_created_in_north: true};
  assert.equal((await post('pool-add', {...input, confirmed_created_in_north: false})).status, 400);
  assert.equal((await post('pool-add', {...input, source: '999999.5'})).status, 400);
  assert.equal((await post('pool-add', {...input, source: '424242.3'})).status, 409);
  assert.equal((await post('pool-add', input, 'ambassador')).status, 403);
  assert.equal((await post('pool-add', input, 'super_admin', true)).status, 403);
  const added = await post('pool-add', input);
  assert.equal(added.status, 200);
  assert.equal(added.body.external_submission, false);
  assert.equal(added.body.assigned, 0);
  assert.equal((await post('pool-add', input)).status, 409);
  assert.equal((await post('pool-state', {source_id: input.source, version: 1, state: 'paused'})).status, 200);
  assert.equal((await post('pool-state', {source_id: input.source, version: 1, state: 'available'})).status, 409);
  assert.equal((await post('pool-state', {source_id: '424242.3', version: 2, state: 'available'})).status, 409);
  assert.equal((await post('assign', {ambassador_id: 'pending'})).status, 409);
  assert.equal((await post('status', {ambassador_id: 'newest'}, 'ambassador')).status, 403);

  auditFails = true;
  assert.equal((await post('pool-add', {...input, source: '424242.6'})).status, 500);
  auditFails = false;
  const [rolledBack] = await conn.query("SELECT source_id FROM north_appsubmit_inventory WHERE source_id='424242.6'");
  assert.equal(rolledBack.length, 0);
  const listed = await post('admin');
  assert.equal(listed.status, 200);
  assert.equal(listed.body.pool_settings.available_count, 0);
  assert.equal(listed.body.pool_settings.waiting_count, 0);
  assert.equal(listed.body.ambassadors.find(a => a.id === 'self-registered').north_profile_approved, false);
  const approved = await post('assign', {ambassador_id: 'self-registered'});
  assert.equal(approved.status, 200);
  assert.equal(approved.body.assignment_status, 'waiting_for_profile');
  const [[approval]] = await conn.query("SELECT approved_by FROM north_appsubmit_approvals WHERE ambassador_id='self-registered'");
  assert.equal(approval.approved_by, request.user.id);

  // The existing ambassador edit flow must commit status, approval, assignment
  // and audit together; ordinary admin edits may not approve North allocation.
  const record = async id => {
    const [[row]] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Ambassador' AND id=?", [id]);
    return typeof row.record_json === 'string' ? JSON.parse(row.record_json) : row.record_json;
  };
  const approvalFor = async id => {
    const [rows] = await conn.query('SELECT ambassador_id FROM north_appsubmit_approvals WHERE ambassador_id=?', [id]);
    return rows.length > 0;
  };
  let saveSequence = 0;
  const save = async (next, actor = request) => {
    const current = await record(next.id);
    return saveAmbassadorWithAppSubmitApproval({...current, ...next, updated_date: new Date(Date.UTC(2026, 1, 1, 0, 0, ++saveSequence)).toISOString()}, actor, current.updated_date);
  };
  await source(6);
  await save({id: 'pending', status: 'active'});
  const activatedVersion = (await record('pending')).updated_date;
  assert.equal((await record('pending')).status, 'active');
  assert.equal(await approvalFor('pending'), true);
  const [[onApproval]] = await conn.query("SELECT source_id FROM ambassador_appsubmit_profiles WHERE ambassador_id='pending'");
  assert.equal(onApproval.source_id, '424242.6');

  auditFails = true;
  await assert.rejects(save({id: 'pending', status: 'inactive'}), /audit failure/);
  auditFails = false;
  assert.equal((await record('pending')).status, 'active');
  assert.equal(await approvalFor('pending'), true);
  await save({id: 'pending', status: 'inactive'});
  assert.equal((await record('pending')).status, 'inactive');
  assert.equal(await approvalFor('pending'), false);
  const [[reserved]] = await conn.query("SELECT state,ambassador_id FROM north_appsubmit_inventory WHERE source_id='424242.6'");
  assert.equal(reserved.state, 'assigned');
  assert.equal(reserved.ambassador_id, 'pending');
  const [[retained]] = await conn.query("SELECT source_id FROM ambassador_appsubmit_profiles WHERE ambassador_id='pending'");
  assert.equal(retained.source_id, '424242.6');
  await assert.rejects(saveAmbassadorWithAppSubmitApproval({id: 'pending', status: 'active', updated_date: '2026-03-01T00:00:00.000Z'}, request, activatedVersion), error => error.status === 409);
  assert.equal((await record('pending')).status, 'inactive');
  assert.equal(await approvalFor('pending'), false);

  await person('ordinary-admin-edit', {status: 'pending'});
  await source(7);
  await save({id: 'ordinary-admin-edit', status: 'active'}, {user: {id: 'fixture-admin', role: 'admin'}, ip: null});
  assert.equal((await record('ordinary-admin-edit')).status, 'active');
  assert.equal(await approvalFor('ordinary-admin-edit'), false);
  assert.equal((await allocate('ordinary-admin-edit')).assignment_status, 'awaiting_approval');
  // A harmless subsequent root edit of an already-active record is not an
  // approval transition. Explicit Approve and assign remains available.
  await save({id: 'ordinary-admin-edit', status: 'active', name: 'Updated fixture'});
  assert.equal(await approvalFor('ordinary-admin-edit'), false);

  await person('rollback-status', {status: 'pending'});
  auditFails = true;
  await assert.rejects(save({id: 'rollback-status', status: 'active'}), /audit failure/);
  auditFails = false;
  assert.equal((await record('rollback-status')).status, 'pending');
  assert.equal(await approvalFor('rollback-status'), false);
  const [noAttachment] = await conn.query("SELECT source_id FROM ambassador_appsubmit_profiles WHERE ambassador_id='rollback-status'");
  assert.equal(noAttachment.length, 0);
  const [[unconsumed]] = await conn.query("SELECT state,ambassador_id FROM north_appsubmit_inventory WHERE source_id='424242.7'");
  assert.equal(unconsumed.state, 'available');
  assert.equal(unconsumed.ambassador_id, null);

  const reservedVersion = (await record('pending')).updated_date;
  await assert.rejects(deleteAmbassadorWithAppSubmitApproval('pending', request, reservedVersion), error => error.status === 409);
  assert.equal((await record('pending')).status, 'inactive');
  const deleteVersion = (await record('self-registered')).updated_date;
  await assert.rejects(deleteAmbassadorWithAppSubmitApproval('self-registered', request, 'stale-version'), error => error.status === 409);
  auditFails = true;
  await assert.rejects(deleteAmbassadorWithAppSubmitApproval('self-registered', request, deleteVersion), /audit failure/);
  auditFails = false;
  assert.equal((await record('self-registered')).status, 'active');
  assert.equal(await approvalFor('self-registered'), true);
  assert.deepEqual(await deleteAmbassadorWithAppSubmitApproval('self-registered', request, deleteVersion), {success: true});
  assert.equal(await approvalFor('self-registered'), false);
  const [removedPerson] = await conn.query("SELECT id FROM entity_records WHERE entity_name='Ambassador' AND id='self-registered'");
  assert.equal(removedPerson.length, 0);
  // Simulate an externally removed fixture record: its ID still cannot take
  // ownership of a reserved North source after recreation.
  await conn.query("DELETE FROM entity_records WHERE entity_name='Ambassador' AND id='pending'");
  await assert.rejects(saveAmbassadorWithAppSubmitApproval({id: 'pending', status: 'active', updated_date: '2026-03-01T00:00:00.000Z'}, request), error => error.status === 409);
});
