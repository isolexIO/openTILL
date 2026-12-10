import { test } from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import router from '../signup-terms-routes.js';
import { defaultSignupTerms, termsHash } from '../signup-terms.js';

test('only super/root admins publish; old versions survive; conflicting edits are rejected without writes', async () => {
  const initial = { role: 'customer', version: 'v1', ...defaultSignupTerms('customer') }; initial.sha256 = termsHash(initial);
  let current = 'v1', versions = new Map([['v1', initial]]), audits = [], saved;
  const oldQuery = pool.query, oldGetConnection = pool.getConnection;
  const conn = {
    beginTransaction: async () => { saved = { current, versions: new Map(versions), audits: [...audits] }; },
    commit: async () => {}, rollback: async () => { ({ current, versions, audits } = saved); }, release: () => {},
    query: async (sql, params) => {
      if (sql.startsWith('SELECT version_id')) return [[{ version_id: current }]];
      if (sql.startsWith('INSERT INTO signup_terms_versions')) { const [version, role, title, content, sha256] = params; versions.set(version, { version, role, title, content, sha256 }); }
      else if (sql.startsWith('UPDATE signup_terms_current')) current = params[0];
      else if (sql.startsWith('INSERT INTO audit_logs')) audits.push(params);
      else throw new Error('Unexpected SQL: ' + sql);
      return [{}];
    },
  };
  pool.getConnection = async () => conn;
  pool.query = async (sql, params) => [[versions.get(params[1] || current)].filter(Boolean)];
  const route = router.stack.find(layer => layer.route?.path === '/admin/:role').route;
  async function invoke(role, body, preview = false) {
    const req = { user: role ? { id: 'admin', role } : undefined, merchantPreview: preview, params: { role: 'customer' }, body };
    const result = { status: 200, body: null }, res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
    for (const layer of route.stack) {
      let next = false;
      await layer.handle(req, res, error => { if (error) throw error; next = true; });
      if (!next) break;
    }
    return result;
  }
  try {
    const draft = { title: 'Customer revised terms', content: 'A new complete agreement.', base_version: 'v1' };
    assert.equal((await invoke(undefined, draft)).status, 401);
    assert.equal((await invoke('customer', draft)).status, 403);
    assert.equal((await invoke('admin', draft)).status, 403);
    assert.equal((await invoke('super_admin', draft, true)).status, 403);
    assert.equal(versions.size, 1);
    const published = await invoke('super_admin', draft);
    assert.equal(published.status, 200); assert.notEqual(current, 'v1'); assert.equal(published.body.content, draft.content);
    assert.equal(versions.get('v1').content, initial.content); assert.equal(audits.length, 1);
    assert.equal((await invoke('root_admin', draft)).status, 409); assert.equal(versions.size, 2);
    const second = await invoke('root_admin', { ...draft, content: 'Another published agreement.', base_version: current });
    assert.equal(second.status, 200); assert.equal(versions.size, 3); assert.equal(audits.length, 2);
    assert.equal(versions.get(published.body.version).content, draft.content);
  } finally { pool.query = oldQuery; pool.getConnection = oldGetConnection; await pool.end(); }
});
