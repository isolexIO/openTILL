import test from 'node:test';
import assert from 'node:assert/strict';
import {commerceCredentials} from '../moonpay-commerce-api.js';
import {saveMoonPayCommerceConfiguration} from '../moonpay-commerce-config.js';
import {getMoonPayCommerceOnboarding, submitMoonPayCommerceOnboarding, getMoonPayCommerceOnboardingQueue, reviewMoonPayCommerceOnboarding} from '../moonpay-commerce-onboarding.js';

const company = 'a'.repeat(24), wallet = '8RWipAdJDVsK68ZExHRcJU77smhrnxayT5omWjLYhhtj';
const env = {MOONPAY_COMMERCE_API_KEY: 'onboarding-fixture-key', MOONPAY_COMMERCE_API_SECRET: 'onboarding-fixture-secret', MOONPAY_COMMERCE_PLATFORM_APPROVED: 'true'};
const owner = {id: 'owner-1', role: 'merchant_owner', merchant_id: 'merchant-1'};
const admin = {id: 'admin-1', role: 'super_admin'};
function fixture() {
  const merchants = new Map([['merchant-1', {id: 'merchant-1', business_name: 'Merchant One', status: 'active'}], ['merchant-2', {id: 'merchant-2', business_name: 'Merchant Two', status: 'active'}]]);
  const requests = new Map(), configs = new Map(), queries = [], audits = [];
  let snapshot, raceClaim = false;
  const conn = {
    async beginTransaction() {snapshot = {requests: structuredClone(requests), configs: structuredClone(configs), audits: structuredClone(audits)};},
    async commit() {snapshot = null;},
    async rollback() {if (snapshot) {requests.clear(); configs.clear(); for (const [id, row] of snapshot.requests) requests.set(id, row); for (const [id, row] of snapshot.configs) configs.set(id, row); audits.splice(0, audits.length, ...snapshot.audits); snapshot = null;}},
    release() {},
    async query(sql, args = []) {
      if(sql.includes('FROM chip_purchase_orders'))return [[]];
      if(sql.includes('FROM card_gateway_availability'))return [[{provider:'moonpay_commerce',enabled:1,version:0}]];
      queries.push(sql);
      if (sql.startsWith('SELECT id,record_json FROM entity_records')) {const merchant = merchants.get(args[1]); return [merchant ? [{id: merchant.id, record_json: structuredClone(merchant)}] : []];}
      if (sql.startsWith('SELECT * FROM moonpay_commerce_onboarding WHERE merchant_id=')) return [requests.has(args[0]) ? [structuredClone(requests.get(args[0]))] : []];
      if (sql.startsWith('SELECT * FROM moonpay_commerce_configs WHERE merchant_id=')) return [configs.has(args[0]) ? [structuredClone(configs.get(args[0]))] : []];
      if (sql.startsWith('SELECT merchant_id FROM moonpay_commerce_configs WHERE company_id=')) return [[...configs.entries()].filter(([id, row]) => id !== args[1] && row.company_id === args[0]).map(([merchant_id]) => ({merchant_id}))];
      if (sql.startsWith('SELECT merchant_id FROM moonpay_commerce_onboarding WHERE active_company_id=')) return [[...requests.entries()].filter(([id, row]) => id !== args[1] && row.active_company_id === args[0]).map(([merchant_id]) => ({merchant_id}))];
      if (sql.startsWith("SELECT id FROM moonpay_commerce_attempts")) return [[]];
      if (sql.startsWith('INSERT INTO moonpay_commerce_configs')) {
        assert.equal(sql.includes('ON DUPLICATE KEY UPDATE'), false, 'company collision must not update another merchant configuration');
        const [id, company_id, settlement_wallet, enabled, preferred_card_provider, card_payments_approved, updated_by] = args;
        if ([...configs.entries()].some(([other, row]) => other !== id && row.company_id === company_id)) throw Object.assign(Error('Duplicate fixture company'), {code: 'ER_DUP_ENTRY'});
        configs.set(id, {merchant_id: id, company_id, settlement_wallet, enabled, preferred_card_provider, card_payments_approved, updated_by, version: 1});
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('UPDATE moonpay_commerce_configs SET company_id=')) {
        assert.ok(sql.includes('WHERE merchant_id=?'));
        const [company_id, settlement_wallet, enabled, preferred_card_provider, card_payments_approved, updated_by, changed, walletChanged, currencyChanged, id] = args;
        assert.equal(changed, walletChanged); assert.equal(changed, currencyChanged);
        if ([...configs.entries()].some(([other, row]) => other !== id && row.company_id === company_id)) throw Object.assign(Error('Duplicate fixture company'), {code: 'ER_DUP_ENTRY'});
        const old = configs.get(id);
        configs.set(id, {...old, company_id, settlement_wallet, enabled, preferred_card_provider, card_payments_approved, updated_by, version: old.version + 1, ...(changed ? {verified_at: null, wallet_id: null, currency_id: null} : {})});
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('INSERT INTO moonpay_commerce_onboarding')) {
        assert.equal(sql.includes('ON DUPLICATE KEY UPDATE'), false, 'unique-company collision must never upsert a foreign merchant');
        const [id, company_id, active_company_id, settlement_wallet, submitted_by] = args;
        if (raceClaim || [...requests.values()].some(row => row.active_company_id === active_company_id)) throw Object.assign(Error('Duplicate fixture claim'), {code: 'ER_DUP_ENTRY'});
        requests.set(id, {merchant_id: id, company_id, active_company_id, settlement_wallet, submitted_by, status: 'submitted', version: 1, submitted_at: '2026-11-23T00:00:00Z'});
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('UPDATE moonpay_commerce_onboarding SET company_id=')) {
        const [company_id, active_company_id, settlement_wallet, submitted_by, id] = args;
        if (raceClaim || [...requests.entries()].some(([other, row]) => other !== id && row.active_company_id === active_company_id)) throw Object.assign(Error('Duplicate fixture claim'), {code: 'ER_DUP_ENTRY'});
        const row = requests.get(id);
        requests.set(id, {...row, company_id, active_company_id, settlement_wallet, submitted_by, status: 'submitted', review_note: null, reviewed_by: null, reviewed_at: null, version: row.version + 1});
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('UPDATE moonpay_commerce_onboarding SET status=')) {
        const [status, active_company_id, review_note, reviewed_by, id] = args, row = requests.get(id);
        requests.set(id, {...row, status, active_company_id, review_note, reviewed_by, reviewed_at: '2026-11-23T01:00:00Z', version: row.version + 1});
        return [{affectedRows: 1}];
      }
      if (sql.startsWith('SELECT o.*,m.record_json AS merchant_json')) return [[...requests.values()].map(row => ({...structuredClone(row), merchant_json: structuredClone(merchants.get(row.merchant_id))}))];
      if (sql.startsWith('INSERT INTO audit_logs')) {audits.push(args); return [{affectedRows: 1}];}
      throw Error('Unexpected fixture query: ' + sql);
    }
  };
  const db = {query: conn.query, getConnection: async () => conn};
  const req = {user: owner, ip: '127.0.0.1', body: {merchant_id: owner.merchant_id, version: 0, company_id: company, settlement_wallet: wallet, controls_account: true}};
  const review = (version = 1, patch = {}) => ({user: admin, ip: '127.0.0.1', body: {merchant_id: owner.merchant_id, version, decision: 'linked', review_note: '', identity_confirmed: true, ...patch}});
  const verifiedConfig = () => ({merchant_id: owner.merchant_id, company_id: company, settlement_wallet: wallet, wallet_id: 'b'.repeat(24), currency_id: 'c'.repeat(24), verified_at: '2026-11-23T00:00:00Z', credential_id: commerceCredentials(env).credentialId, card_payments_approved: false, enabled: false});
  return {db, env, req, review, verifiedConfig, requests, configs, merchants, audits, queries, race: () => {raceClaim = true;}};
}

test('merchant owner submits their own account without altering payment authorization or configuration', async () => {
  const f = fixture(), config = {...f.verifiedConfig(), company_id: 'd'.repeat(24), enabled: true, card_payments_approved: true};
  f.configs.set(owner.merchant_id, config);
  const result = await submitMoonPayCommerceOnboarding(f.req, f);
  assert.equal(result.success, true); assert.equal(result.signup_url, 'https://moonpay.hel.io');
  assert.equal(result.can_submit, true); assert.equal(result.can_review, false);
  assert.equal(result.onboarding.status, 'submitted'); assert.equal(result.onboarding.version, 1);
  assert.equal(result.onboarding.connection_verified, false);
  assert.deepEqual(f.configs.get(owner.merchant_id), config);
  assert.equal(f.queries.some(sql => /^(INSERT INTO|UPDATE) moonpay_commerce_configs/.test(sql)), false);
  assert.equal(f.audits.length, 1);
});
test('anonymous, other merchant, staff, demo, impersonation and admin submissions are denied before data changes', async () => {
  for (const patch of [{user: undefined}, {user: {...owner, merchant_id: 'merchant-2'}}, {user: {...owner, role: 'merchant_admin'}}, {user: admin}, {merchantPreview: {}}, {merchantContext: {}}, {demoSession: {}}, {user: {...owner, is_impersonating: true}}, {user: {...owner, demo_session: true}}]) {
    const f = fixture();
    await assert.rejects(submitMoonPayCommerceOnboarding({...f.req, ...patch}, f));
    assert.equal(f.requests.size, 0); assert.equal(f.audits.length, 0);
  }
});
test('inactive and demo merchants cannot read or submit onboarding requests', async () => {
  for (const patch of [{status: 'suspended'}, {is_demo: true}]) {
    const f = fixture(); Object.assign(f.merchants.get(owner.merchant_id), patch);
    await assert.rejects(getMoonPayCommerceOnboarding({...f.req, body: {merchant_id: owner.merchant_id}}, f), {status: 409});
    await assert.rejects(submitMoonPayCommerceOnboarding(f.req, f), {status: 409});
    assert.equal(f.requests.size, 0);
  }
});
test('strict input and stale versions cannot grant card approval or overwrite a newer merchant request', async () => {
  for (const patch of [{controls_account: false}, {company_id: 'invalid'}, {settlement_wallet: 'invalid'}, {enabled: true}, {card_payments_approved: true}, {active_company_id: company}, {version: -1}]) {
    const f = fixture(); await assert.rejects(submitMoonPayCommerceOnboarding({...f.req, body: {...f.req.body, ...patch}}, f)); assert.equal(f.requests.size, 0);
  }
  const f = fixture(); await submitMoonPayCommerceOnboarding(f.req, f);
  await assert.rejects(submitMoonPayCommerceOnboarding(f.req, f), {status: 409});
  assert.equal(f.requests.get(owner.merchant_id).version, 1);
});
test('company IDs already configured or actively claimed by another merchant return generic conflicts', async () => {
  for (const claimed of ['configured', 'submitted', 'linked']) {
    const f = fixture();
    if (claimed === 'configured') f.configs.set('merchant-2', {...f.verifiedConfig(), merchant_id: 'merchant-2'});
    else f.requests.set('merchant-2', {merchant_id: 'merchant-2', company_id: company, active_company_id: company, settlement_wallet: wallet, status: claimed, version: 1});
    await assert.rejects(submitMoonPayCommerceOnboarding(f.req, f), error => error.status === 409 && !error.message.includes('merchant-2'));
    assert.equal(f.requests.has('merchant-1'), false); assert.equal(f.audits.length, 0);
  }
  const f = fixture(); f.race();
  await assert.rejects(submitMoonPayCommerceOnboarding(f.req, f), error => error.status === 409 && !error.message.includes('Duplicate fixture'));
  assert.equal(f.requests.size, 0); assert.equal(f.audits.length, 0);
});
test('superadmin queue is isolated from owners and exposes only the public request fields', async () => {
  const f = fixture(); await submitMoonPayCommerceOnboarding(f.req, f);
  await assert.rejects(getMoonPayCommerceOnboardingQueue({user: owner, body: {}}, f), {status: 403});
  await assert.rejects(getMoonPayCommerceOnboardingQueue({user: admin, merchantPreview: {}, body: {}}, f), {status: 403});
  const result = await getMoonPayCommerceOnboardingQueue({user: admin, body: {}}, f);
  assert.equal(result.requests.length, 1); assert.equal(result.requests[0].merchant_name, 'Merchant One');
  assert.equal('submitted_by' in result.requests[0], false); assert.equal('merchant_json' in result.requests[0], false);
  const ownRead = await getMoonPayCommerceOnboarding({...f.req, body: {merchant_id: owner.merchant_id}}, f);
  assert.equal(ownRead.onboarding.company_id, company);
  await assert.rejects(getMoonPayCommerceOnboarding({...f.req, body: {merchant_id: 'merchant-2'}}, f), {status: 403});
});
test('link review requires explicit identity confirmation and current verified exact provider binding', async () => {
  for (const invalid of ['no_config', 'wrong_company', 'wrong_wallet', 'unverified', 'old_credential', 'no_platform', 'no_confirmation', 'stale_version']) {
    const f = fixture(); await submitMoonPayCommerceOnboarding(f.req, f);
    const config = f.verifiedConfig();
    if (invalid !== 'no_config') f.configs.set(owner.merchant_id, config);
    if (invalid === 'wrong_company') config.company_id = 'd'.repeat(24);
    if (invalid === 'wrong_wallet') config.settlement_wallet = '11111111111111111111111111111111';
    if (invalid === 'unverified') config.verified_at = null;
    if (invalid === 'old_credential') config.credential_id = 'old';
    const req = f.review(invalid === 'stale_version' ? 0 : 1, invalid === 'no_confirmation' ? {identity_confirmed: false} : {});
    await assert.rejects(reviewMoonPayCommerceOnboarding(req, {...f, env: invalid === 'no_platform' ? {} : env}));
    assert.equal(f.requests.get(owner.merchant_id).status, 'submitted');
  }
});
test('linking a verified request records review but never grants card approval or activates checkout', async () => {
  const f = fixture(); await submitMoonPayCommerceOnboarding(f.req, f);
  const config = f.verifiedConfig(); f.configs.set(owner.merchant_id, config);
  await assert.rejects(reviewMoonPayCommerceOnboarding({...f.review(), user: owner}, f), {status: 403});
  const linked = await reviewMoonPayCommerceOnboarding(f.review(), f);
  assert.equal(linked.can_review, true); assert.equal(linked.can_submit, false);
  assert.equal(linked.onboarding.status, 'linked'); assert.equal(linked.onboarding.connection_verified, true);
  assert.equal(f.configs.get(owner.merchant_id).enabled, false); assert.equal(f.configs.get(owner.merchant_id).card_payments_approved, false);
  assert.deepEqual(f.configs.get(owner.merchant_id), config);
  await assert.rejects(reviewMoonPayCommerceOnboarding(f.review(2), f), {status: 409});
});
test('changes requested preserves details, releases a pending claim, and resubmission clears the prior review', async () => {
  const f = fixture(); await submitMoonPayCommerceOnboarding(f.req, f);
  await assert.rejects(reviewMoonPayCommerceOnboarding(f.review(1, {decision: 'changes_requested'}), f), {status: 400});
  const changed = await reviewMoonPayCommerceOnboarding(f.review(1, {decision: 'changes_requested', review_note: 'Please confirm your business account.'}), f);
  assert.equal(changed.onboarding.status, 'changes_requested'); assert.equal(changed.onboarding.company_id, company);
  assert.equal(f.requests.get(owner.merchant_id).active_company_id, null);
  const resubmitted = await submitMoonPayCommerceOnboarding({...f.req, body: {...f.req.body, version: 2, company_id: 'd'.repeat(24)}}, f);
  assert.equal(resubmitted.onboarding.status, 'submitted'); assert.equal(resubmitted.onboarding.review_note, '');
  assert.equal(resubmitted.onboarding.version, 3); assert.equal(f.requests.get(owner.merchant_id).active_company_id, 'd'.repeat(24));
});
test('duplicate company attachment cannot overwrite another merchant through either insert or update', async () => {
  for (const existing of [false, true]) {
    const f = fixture(), other = {...f.verifiedConfig(), merchant_id: 'merchant-2', enabled: true, card_payments_approved: true, version: 9};
    f.configs.set('merchant-2', other);
    if (existing) f.configs.set(owner.merchant_id, {...f.verifiedConfig(), company_id: 'd'.repeat(24), version: 2});
    const before = structuredClone(f.configs);
    await assert.rejects(saveMoonPayCommerceConfiguration({user: admin, body: {merchant_id: owner.merchant_id, company_id: company, settlement_wallet: wallet, version: existing ? 2 : 0, enabled: false, preferred_card_provider: null, card_payments_approved: false}}, f), error => error.status === 409 && !error.message.includes('merchant-2'));
    assert.deepEqual(f.configs, before); assert.equal(f.audits.length, 0);
  }
});
test('changing the merchant connection clears verification and card approval while incrementing its version', async () => {
  const f = fixture(); f.configs.set(owner.merchant_id, {...f.verifiedConfig(), enabled: true, card_payments_approved: true, version: 2});
  await saveMoonPayCommerceConfiguration({user: admin, body: {merchant_id: owner.merchant_id, company_id: 'd'.repeat(24), settlement_wallet: wallet, version: 2, enabled: false, preferred_card_provider: null, card_payments_approved: true}}, f);
  const saved = f.configs.get(owner.merchant_id);
  assert.equal(saved.company_id, 'd'.repeat(24)); assert.equal(saved.card_payments_approved, false);
  assert.equal(saved.enabled, false); assert.equal(saved.verified_at, null); assert.equal(saved.wallet_id, null); assert.equal(saved.currency_id, null); assert.equal(saved.version, 3);
});
