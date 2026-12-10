import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import pool from '../db.js';
import routes from '../chip-submission-routes.js';
import { optionalAuth, signToken } from '../auth.js';

test('HTTP submissions authenticate, persist for review, and deduplicate concurrent retries in MySQL', { skip: process.env.CHIP_DB_TEST !== '1' }, async () => {
  const userId = crypto.randomUUID(), builderId = crypto.randomUUID(), submissionId = crypto.randomUUID();
  const app = express();
  app.use(express.json()); app.use(optionalAuth); app.use(routes);
  app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
  let server;
  try {
    await pool.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)', [userId, 'Chip submission test', userId + '@example.invalid', '!test-no-login', 'builder', 'active', JSON.stringify({ builder_id: builderId })]);
    await pool.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['Builder', builderId, JSON.stringify({ id: builderId, user_id: userId, user_email: userId + '@example.invalid', status: 'pending' })]);
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const token = signToken({ id: userId, role: 'builder' });
    const body = { builder_id: builderId, submission_key: submissionId, name: 'Test Chip', short_description: 'Test listing', description: 'Sample data only', category: 'other', repository_url: 'https://example.invalid/repository', documentation_url: 'https://example.invalid/docs', launch_url: 'https://apps.example.com/test', app_version: '1.0.0', setup_instructions: 'Open the test app.', pricing_model: 'free', price: 0 };
    async function request(payload, auth = token) {
      const response = await fetch(`${process.env.CHIP_TEST_URL || `http://127.0.0.1:${server.address().port}`}/api/functions/submitChip`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(payload) });
      return { status: response.status, body: await response.json() };
    }
    assert.equal((await request(body, '')).status, 401);
    assert.equal((await request({ ...body, builder_id: crypto.randomUUID() })).status, 403);
    assert.equal((await request({ ...body, documentation_url: '' })).status, 400);
    const results = await Promise.all([request(body), request(body)]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 201]);
    for (const result of results) { assert.equal(result.body.success, true); assert.equal(result.body.submission.status, 'submitted'); }
    const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=?', ['ChipSubmission', submissionId]);
    assert.equal(rows.length, 1);
    const record = typeof rows[0].record_json === 'string' ? JSON.parse(rows[0].record_json) : rows[0].record_json;
    assert.equal(record.builder_id, builderId);
    assert.equal(record.builder_email, userId + '@example.invalid');
    const [audits] = await pool.query('SELECT id FROM audit_logs WHERE user_id=? AND action=? AND record_id=?', [userId, 'submit_chip', submissionId]);
    assert.equal(audits.length, 1);
    assert.equal((await request({ ...body, name: 'Different' })).status, 409);
    if (process.env.CHIP_TEST_URL) {
      const response = await fetch(`${process.env.CHIP_TEST_URL}/api/entities/ChipSubmission/filter`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ criteria: { builder_id: builderId } }) });
      assert.equal(response.status, 200);
      const listings = await response.json();
      assert.equal(listings.length, 1);
      assert.equal(listings[0].id, submissionId);
      assert.equal(listings[0].status, 'submitted');
      const forbidden = await fetch(`${process.env.CHIP_TEST_URL}/api/entities/ChipSubmission/${submissionId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ status: 'published' }) });
      assert.equal(forbidden.status, 403);
    }

  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await pool.query('DELETE FROM entity_records WHERE entity_name=? AND id=?', ['ChipSubmission', submissionId]);
    await pool.query('DELETE FROM entity_records WHERE entity_name=? AND id=?', ['Builder', builderId]);
    await pool.query('DELETE FROM audit_logs WHERE user_id=?', [userId]);
    await pool.query('DELETE FROM users WHERE id=?', [userId]);
    await pool.end();
  }
});
