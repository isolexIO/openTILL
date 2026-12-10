import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertAdvertisementWrite, getWalletAdvertisements, selectWalletAdvertisements, WALLET_AD_FEED_LIMIT} from '../wallet-advertisements.js';
import {safeWalletAdUrl} from '../../shared/wallet-ad-policy.js';

const now = Date.parse('2026-11-26T03:00:00Z');
const user = {id: 'user-1', role: 'merchant_owner', status: 'active', profile: JSON.stringify({merchant_id: 'merchant-1', dealer_id: 'dealer-1'})};
const ad = (changes = {}) => ({id: 'ad-1', title: 'Sponsor', type: 'image', content_url: '/uploads/sponsor.webp', link_url: 'https://example.com/offer', target_location: 'wallet', is_active: true, approval_status: 'approved', ...changes});
const select = (records, actor = user) => selectWalletAdvertisements(records, actor, {now});

test('feed rejects unauthenticated and inactive requests before accessing the database', async () => {
  let queries = 0;
  const db = {query: async () => { queries++; return [[]]; }};
  for (const actor of [undefined, {}, {id: ''}]) {
    await assert.rejects(getWalletAdvertisements({user: actor}, {db, now}), error => error.status === 401);
  }
  await assert.rejects(getWalletAdvertisements({user: {...user, status: 'disabled'}}, {db, now}), error => error.status === 403);
  assert.equal(queries, 0);
});

test('all authenticated roles receive active global wallet placements only', () => {
  const records = [ad(), ad({id: 'inactive', is_active: false}), ad({id: 'truthy', is_active: 'true'}), ad({id: 'both', target_location: 'both'}), ad({id: 'menu', target_location: 'system_menu'}), ad({id: 'display', target_location: 'customer_display'})];
  for (const role of ['customer', 'merchant_owner', 'ambassador', 'builder', 'driver', 'super_admin', 'root_admin']) {
    assert.deepEqual(select(records, {...user, role}).map(item => item.id), ['ad-1']);
  }
});

test('merchant and ambassador targeting require trusted profile matches together', () => {
  const records = [ad({target_merchant_ids: ['merchant-1'], target_dealer_ids: ['dealer-1']})];
  assert.equal(select(records).length, 1);
  for (const profile of [{merchant_id: 'merchant-2', dealer_id: 'dealer-1'}, {merchant_id: 'merchant-1', dealer_id: 'dealer-2'}, {}, 'not-json', []]) {
    assert.equal(select(records, {...user, profile}).length, 0);
  }
  assert.equal(select(records, {...user, profile: {merchantId: 'merchant-1', ambassador_id: 'dealer-1'}}).length, 1);
  assert.equal(select([ad({target_merchant_ids: 'merchant-1'})]).length, 0);
  assert.equal(select([ad({target_dealer_ids: ['dealer-1', 123]})]).length, 0);
});

test('request body/query IDs cannot override authenticated targeting and DB ID takes precedence', async () => {
  const queries = [];
  const db = {query: async (sql, params) => {
    queries.push({sql, params});
    return [[{id: 'stored-id', record_json: JSON.stringify(ad({id: 'spoofed-id', target_merchant_ids: ['merchant-2']}))}, {id: 'global-id', record_json: ad()}, {id: 'broken', record_json: 'bad-json'}]];
  }};
  const result = await getWalletAdvertisements({user, body: {merchant_id: 'merchant-2', target_location: 'both'}, query: {dealer_id: 'dealer-2'}}, {db, now});
  assert.deepEqual(result.ads.map(item => item.id), ['global-id']);
  assert.equal(result.success, true);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, ['Advertisement']);
  assert.match(queries[0].sql, /target_location.*wallet/);
  assert.match(queries[0].sql, /LIMIT 500/);
  assert.doesNotMatch(queries[0].sql, /INSERT|UPDATE|DELETE/);
});

test('absolute campaign times fail closed and expire at the end boundary', () => {
  const start = '2026-11-26T03:00:00Z', end = '2026-11-27T03:00:00Z';
  assert.equal(select([ad({schedule_start: start, schedule_end: end})]).length, 1);
  assert.equal(select([ad({schedule_start: '2026-11-26T04:00:00+01:00'})]).length, 1);
  for (const changes of [{schedule_start: end}, {schedule_end: start}, {schedule_start: end, schedule_end: start}, {schedule_start: 'invalid'}, {schedule_end: '2026-11-26T03:00'}, {schedule_start: 123}, {schedule_end: '2026-15-01T01:00:00Z'}]) {
    assert.equal(select([ad(changes)]).length, 0, JSON.stringify(changes));
  }
});

test('URL policy accepts HTTPS and root-relative media or links only', () => {
  for (const value of ['https://example.com/media.webp', 'https://example.com/path?q=hello%20world#top', '/uploads/ad.webp', '/MoonPay']) {
    assert.equal(safeWalletAdUrl(value), value);
  }
  for (const value of [undefined, '', 'http://example.com', '//example.com/x', '/\\example.com', 'https://user:pass@example.com', 'javascript:alert(1)', 'data:image/png;base64,a', 'blob:https://example.com/x', 'https:example.com', ' https://example.com', 'https://example.com\n', '/uploads/\u0000x', '/%5cevil.com', '/%0aevil', '/%7f', 'https://', 'relative.png', '/x'.repeat(1500)]) {
    assert.equal(safeWalletAdUrl(value), null, String(value));
  }
});

test('invalid destinations or media suppress an ad instead of exposing unsafe content', () => {
  for (const changes of [{link_url: 'javascript:alert(1)'}, {content_url: '//unsafe.example/ad.png'}, {content_url: 'http://unsafe.example/ad.mp4', type: 'video'}, {type: 'script'}]) {
    assert.deepEqual(select([ad(changes)]), []);
  }
  assert.equal(select([ad({link_url: ''})])[0].link_url, '');
  assert.equal(select([ad({type: 'video', content_url: 'https://example.com/ad.mp4'})])[0].type, 'video');
});

test('bounded HTML remains isolated display content and cannot bypass destination validation', () => {
  const html = '<div><strong>Sponsored offer</strong></div>';
  assert.equal(select([ad({type: 'html', content_url: html})])[0].content_url, html);
  for (const content_url of ['', '   ', 'a'.repeat(65537), {}, null]) {
    assert.deepEqual(select([ad({type: 'html', content_url})]), []);
  }
  assert.deepEqual(select([ad({type: 'html', content_url: html, link_url: 'javascript:alert(1)'})]), []);
});

test('projection excludes audience, internal counters and arbitrary stored data', () => {
  const result = select([ad({target_merchant_ids: ['merchant-1'], target_dealer_ids: ['dealer-1'], owner_email: 'private@example.com', view_count: 20, click_count: 4, api_key: 'fixture-only', days_of_week: [1, 2], start_time_of_day: '09:00', end_time_of_day: '17:00', max_views_per_day: 2, max_views_per_session: 1})])[0];
  assert.deepEqual(Object.keys(result).sort(), ['id', 'title', 'type', 'content_url', 'link_url', 'duration_seconds', 'display_order', 'priority', 'days_of_week', 'start_time_of_day', 'end_time_of_day', 'max_views_per_day', 'max_views_per_session'].sort());
  assert.deepEqual(result.days_of_week, [1, 2]);
  assert.equal(result.max_views_per_session, 1);
  assert.doesNotMatch(JSON.stringify(result), /merchant-1|dealer-1|private@example|fixture-only/);
});

test('malformed local-time rules fail closed; rotation and frequency values stay bounded', () => {
  for (const changes of [{days_of_week: 'all'}, {days_of_week: [7]}, {days_of_week: ['1']}, {start_time_of_day: '25:00'}, {end_time_of_day: '12:61'}]) {
    assert.deepEqual(select([ad(changes)]), []);
  }
  const result = select([ad({duration_seconds: -1, priority: Infinity, max_views_per_day: -5, display_order: 999999999})])[0];
  assert.equal(result.duration_seconds, 10);
  assert.equal(result.priority, 0);
  assert.equal(result.max_views_per_day, 0);
  assert.equal(result.display_order, 0);
});

test('feed is limited and ordered by priority then display order', () => {
  const records = Array.from({length: 30}, (_, index) => ad({id: `ad-${index}`, priority: index, display_order: 30 - index}));
  const result = select(records);
  assert.equal(result.length, WALLET_AD_FEED_LIMIT);
  assert.equal(result[0].id, 'ad-29');
  assert.equal(result.at(-1).id, 'ad-10');
  assert.deepEqual(select([ad({id: 'second', priority: 2, display_order: 2}), ad({id: 'first', priority: 2, display_order: 1})]).map(item => item.id), ['first', 'second']);
});

test('advertisement writes require a real Super Admin session', () => {
  for (const role of ['super_admin', 'root_admin']) assert.doesNotThrow(() => assertAdvertisementWrite({user: {...user, role}}));
  assert.throws(() => assertAdvertisementWrite({}), error => error.status === 401);
  for (const role of ['admin', 'merchant_owner', 'ambassador', 'builder', 'customer']) {
    assert.throws(() => assertAdvertisementWrite({user: {...user, role}}), error => error.status === 403);
  }
  const admin = {...user, role: 'super_admin'};
  for (const changes of [{merchantPreview: true}, {merchantContext: {}}, {actor: {id: 'actor'}}, {demoSession: true}, {is_impersonating: true}, {demo_session: true}]) {
    assert.throws(() => assertAdvertisementWrite({user: admin, ...changes}), error => error.status === 403);
  }
  for (const changes of [{is_impersonating: true}, {demo_session: true}, {is_demo: true}, {demo_session_id: 'demo'}, {status: 'disabled'}]) {
    assert.throws(() => assertAdvertisementWrite({user: {...admin, ...changes}}), error => error.status === 403);
  }
});
