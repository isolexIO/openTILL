import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSubmission, submitChip } from '../chip-submission-service.js';
import { platformChipUrl } from '../../shared/chip-app-policy.js';

const user = { id: 'user-1', email: 'builder@example.com', role: 'builder' };
const payload = () => ({ builder_id: 'builder-1', submission_key: '12345678-1234-4234-8234-123456789abc', name: 'Basket Summary', short_description: 'Summarize a basket', description: 'A tested standalone calculator.', category: 'productivity', repository_url: 'https://github.com/example/basket', documentation_url: 'https://example.com/docs', launch_url: 'https://apps.example.com/basket', app_version: '1.0.0', setup_instructions: 'Open the app and create a basket.', pricing_model: 'free', price: 0, keywords: ['basket', '', 'basket'] });
function database(builder = { user_id: user.id, status: 'pending' }, auditFails = false) {
  const records = new Map();
  const audits = [];
  let snapshot;
  const state = { commits: 0, rollbacks: 0, releases: 0, records, audits };
  const conn = {
    async beginTransaction() { snapshot = new Map(records); },
    async query(sql, args) {
      if (sql.startsWith('SELECT')) {
        if (args[0] === 'Builder') return [builder ? [{ record_json: JSON.stringify(builder) }] : []];
        return [records.has(args[1]) ? [{ record_json: JSON.stringify(records.get(args[1])) }] : []];
      }
      if (sql.startsWith('INSERT INTO entity_records')) { records.set(args[1], JSON.parse(args[2])); return [{}]; }
      if (sql.startsWith('INSERT INTO audit_logs')) { if (auditFails) throw Error('Audit unavailable'); audits.push(args); return [{}]; }
      throw Error('Unexpected query');
    },
    async commit() { state.commits++; },
    async rollback() { state.rollbacks++; records.clear(); for (const [key, value] of snapshot) records.set(key, value); },
    release() { state.releases++; },
  };
  return { ...state, state, async getConnection() { return conn; } };
}

test('creates an owned submitted listing and audit, ignoring protected input fields', async () => {
  const db = database();
  const result = await submitChip(db, user, { ...payload(), builder_email: 'victim@example.com', status: 'published', featured: true, total_sales: 999, revenue_share: 100 }, '127.0.0.1');
  assert.equal(result.created, true);
  assert.equal(result.submission.status, 'submitted');
  assert.equal(result.submission.builder_email, user.email);
  assert.equal(result.submission.featured, false);
  assert.equal(result.submission.total_sales, 0);
  assert.equal(result.submission.revenue_share, undefined);
  assert.equal(result.submission.launch_url, '');
  assert.equal(result.submission.hosting_type, 'platform');
  assert.equal(result.submission.hosting_status, 'awaiting_deployment');
  assert.equal(result.submission.app_version, '1.0.0');
  assert.equal(result.submission.version, '1.0.0');
  assert.equal(result.submission.app_tested, undefined);
  assert.equal(result.submission.app, undefined);
  assert.deepEqual(result.submission.keywords, ['basket']);
  assert.equal(db.records.size, 1);
  assert.equal(db.audits[0][1], 'submit_chip');
  assert.equal(db.state.commits, 1);
  assert.equal(db.state.releases, 1);
});

test('retries return the original submission without another insert or audit', async () => {
  const db = database();
  const first = await submitChip(db, user, payload(), '127.0.0.1');
  const retry = await submitChip(db, user, payload(), '127.0.0.1');
  assert.equal(retry.created, false);
  assert.deepEqual(retry.submission, first.submission);
  assert.equal(db.records.size, 1);
  assert.equal(db.audits.length, 1);
  await assert.rejects(submitChip(db, user, { ...payload(), name: 'Changed listing' }), { status: 409 });
});

test('requires authentication and a builder account', async () => {
  for (const actor of [null, { ...user, role: 'customer' }, { ...user, role: 'admin' }, { ...user, is_impersonating: true }, { ...user, demo_session: true }]) {
    await assert.rejects(submitChip(database(), actor, payload()), { status: actor ? 403 : 401 });
  }
});

test('rejects missing, foreign, suspended and conflicting-identity profiles', async () => {
  for (const profile of [null, { user_id: 'other' }, { user_id: user.id, status: 'suspended' }, { user_id: 'other', user_email: user.email }]) {
    const db = database(profile);
    await assert.rejects(submitChip(db, user, payload()), { status: 403 });
    assert.equal(db.records.size, 0);
    assert.equal(db.state.rollbacks, 1);
    assert.equal(db.state.releases, 1);
  }
});

test('legacy email-only profiles require matching normalized owner email', async () => {
  const result = await submitChip(database({ user_email: ' BUILDER@EXAMPLE.COM ' }), user, payload());
  assert.equal(result.created, true);
  await assert.rejects(submitChip(database({ user_email: 'other@example.com' }), user, payload()), { status: 403 });
});

test('audit failure rolls back the listing and releases the connection', async () => {
  const db = database(undefined, true);
  await assert.rejects(submitChip(db, user, payload()), /Audit unavailable/);
  assert.equal(db.records.size, 0);
  assert.equal(db.state.commits, 0);
  assert.equal(db.state.rollbacks, 1);
  assert.equal(db.state.releases, 1);
});

test('rejects malformed listings, unsafe links and invalid pricing', () => {
  const invalid = [
    { name: ' ' }, { name: 'a'.repeat(121) }, { short_description: 'a'.repeat(101) },
    { description: '' }, { documentation_url: '' }, { repository_url: 'javascript:alert(1)' },
    { demo_url: 'file:///etc/passwd' }, { logo_url: 'https://secret:password@example.com/logo' },
    { category: 'unknown' }, { pricing_model: 'unknown' }, { price: -1 }, { price: Infinity },
    { price: '9.99' }, { price: 1.001 }, { price: 1000001 }, { price: 2 },
    { pricing_model: 'one-time', price: 0 },
    { pricing_model: 'subscription', price: 9.99, billing_period: 'one-time' },
    { keywords: ['a'.repeat(51)] }, { keywords: Array(21).fill('x') }, { keywords: [1] },
  ];
  for (const patch of invalid) assert.throws(() => cleanSubmission({ ...payload(), ...patch }), { status: 400 }, JSON.stringify(patch));
  for (const body of [null, [], 'bad']) assert.throws(() => cleanSubmission(body), { status: 400 });
});

test('supports paid models and normalizes one-time billing', () => {
  for (const model of ['one-time', 'subscription', 'freemium']) {
    const result = cleanSubmission({ ...payload(), pricing_model: model, price: 9.99, billing_period: 'monthly' });
    assert.equal(result.price, 9.99);
    assert.equal(result.billing_period, model === 'one-time' ? 'one-time' : 'monthly');
  }
});

test('rejects malformed submission retry keys before accessing storage', async () => {
  await assert.rejects(submitChip({}, user, { ...payload(), submission_key: '../x' }), { status: 400 });
});

test('source submissions require version and setup but do not require external hosting', async () => {
  const legacy = payload();
  delete legacy.launch_url; delete legacy.app_version; delete legacy.setup_instructions;
  const readable = cleanSubmission(legacy);
  assert.equal(readable.launch_url, ''); assert.equal(readable.app_version, ''); assert.equal(readable.setup_instructions, '');
  await assert.rejects(submitChip({}, user, legacy), { status: 400 });
  for (const patch of [
    { app_version: '' }, { setup_instructions: '' },
    { app_version: '../release' }, { setup_instructions: 'x'.repeat(10001) },
  ]) await assert.rejects(submitChip({}, user, { ...payload(), ...patch }), { status: 400 }, JSON.stringify(patch));
  const result=await submitChip(database(),user,{...payload(),launch_url:'',demo_url:''});
  assert.equal(result.submission.hosting_status,'awaiting_deployment');
  assert.equal(result.submission.launch_url,'');
});

test('builder input cannot self-approve an app or expand permissions and runtime changes alter retry identity', async () => {
  const db = database();
  const result = await submitChip(db, user, { ...payload(), app_tested: true, app_reviewed_by: 'forged-admin', app: { permissions: ['payments'] } });
  assert.equal(result.submission.app_tested, undefined); assert.equal(result.submission.app_reviewed_by, undefined); assert.equal(result.submission.app, undefined);
  for (const patch of [{ app_version: '2.0.0' }, { setup_instructions: 'Different instructions' }]) {
    await assert.rejects(submitChip(db, user, { ...payload(), ...patch }), { status: 409 });
  }
  assert.equal(db.records.size, 1);
});

test('uploaded packages are bound to the builder and derive immutable launch details on the server',async()=>{
 const db=database(),id='3f460b40-c7a9-4f9e-aa85-a4dbf9084534',sha='a'.repeat(64),calls=[];
 const packageReader=async(conn,packageId,scope)=>{calls.push({packageId,scope});return {id,sha256:sha,builder_id:'builder-1',status:'ready'};};
 const result=await submitChip(db,user,{...payload(),package_id:id,package_sha256:'b'.repeat(64),launch_url:'https://attacker.example.com/app',hosting_status:'published',app_tested:true},null,{packageReader});
 assert.deepEqual(calls,[{packageId:id,scope:{builderId:'builder-1'}}]);
 assert.equal(result.submission.hosting_status,'ready');assert.equal(result.submission.package_sha256,sha);assert.equal(result.submission.package_id,id);
 assert.equal(result.submission.launch_url,platformChipUrl(sha));assert.equal(result.submission.app_tested,undefined);
 const retry=await submitChip(db,user,{...payload(),package_id:id},null,{packageReader});assert.equal(retry.created,false);
});

test('a missing foreign or invalid uploaded package cannot create a submission or audit',async()=>{
 const id='3f460b40-c7a9-4f9e-aa85-a4dbf9084534';
 for(const status of [403,404,409]){
  const db=database();const packageReader=async()=>{throw Object.assign(Error('Package unavailable'),{status});};
  await assert.rejects(submitChip(db,user,{...payload(),package_id:id},null,{packageReader}),{status});
  assert.equal(db.records.size,0);assert.equal(db.audits.length,0);assert.equal(db.state.rollbacks,1);
 }
 for(const package_id of ['../secret','forged',{},'A'.repeat(36)])await assert.rejects(submitChip({},user,{...payload(),package_id}),{status:400});
});

test('changing an uploaded package requires a new submission retry key',async()=>{
 const idA='3f460b40-c7a9-4f9e-aa85-a4dbf9084534',idB='3f460b40-c7a9-4f9e-aa85-a4dbf9084535',db=database();
 const packageReader=async(_db,id)=>({id,sha256:(id===idA?'a':'b').repeat(64),builder_id:'builder-1',status:'ready'});
 await submitChip(db,user,{...payload(),package_id:idA},null,{packageReader});
 await assert.rejects(submitChip(db,user,{...payload(),package_id:idB},null,{packageReader}),{status:409});
 assert.equal(db.records.size,1);
});
