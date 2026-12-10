import {DEFAULT_SECTIONS} from '../../shared/brochure-content.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createPublicSeoMiddleware, createPublicSeoReaders, createPublicSeoDataRouter, renderPublicSeoHtml, renderSitemap, publicRobotsTxt } from '../public-seo.js';
import { resolvePublicSeo, publicChipSeoEntry, PUBLIC_SITE_ORIGIN, PRIVATE_PAGE_PATHS } from '../../shared/public-seo-catalog.mjs';

const template = '<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="default-src self"><title>Old title</title><meta name="description" content="old"><meta name="robots" content="noindex"><link rel="canonical" href="https://old.example/"></head><body><div id="root"></div><script src="/assets/app.js"></script></body></html>';
const feature = { slug: 'inventory', title: 'Products & inventory', summary: 'Keep products organized.', overview: 'Actual public overview.', workflow: 'Create products.', setup: 'Set staff permissions.' };
const chip = { id: 'chip-1', name: 'Inventory', short_description: 'Inventory tools.', long_description: 'Public Chip explanation.', is_active: true, status: 'PUBLISHED' };

async function appFixture(t, overrides = {}) {
  const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'opentill-public-seo-'));
  await fs.mkdir(path.join(staticDir, 'assets'));
  await fs.writeFile(path.join(staticDir, 'index.html'), template);
  await fs.writeFile(path.join(staticDir, 'assets', 'app.js'), 'window.applicationLoaded=true;');
  const app = express();
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/public/seo', createPublicSeoDataRouter({ readBrochure: overrides.readBrochure || (async () => ({ enabled: false, sections: [] })) }));
  app.use(createPublicSeoMiddleware({ staticDir, readFeatures: async () => [feature], readChip: async id => id === chip.id ? chip : null, readChips: async () => [chip], ...overrides }));
  app.use(express.static(staticDir, { index: false }));
  app.use((_req, res) => res.status(404).set('X-Robots-Tag', 'noindex, nofollow').send('Not found'));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(staticDir, { recursive: true, force: true }); });
  return { request: (url, options) => fetch(`http://127.0.0.1:${server.address().port}${url}`, options) };
}

test('initial HTML has unique public metadata, semantic content and stable canonical without discarding referral URL', async t => {
  const { request } = await appFixture(t);
  const response = await request('/Home?dealer_id=amb-123&utm_source=campaign', { headers: { Host: 'node1.opentill.io' } });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('location'), null);
  assert.match(response.headers.get('x-robots-tag'), /^index, follow/);
  assert.match(html, /<link rel="canonical" href="https:\/\/main.opentill.io\/"/);
  assert.match(html, /<main id="opentill-public-preview"/);
  assert.match(html, /<a href="\/posdemo">/);
  assert.match(html, /application\/ld\+json/);
  assert.doesNotMatch(html, /amb-123|utm_source|node1\.opentill\.io|Old title|old\.example/);
  assert.equal((html.match(/<title>/g) || []).length, 1);
  assert.equal((html.match(/name="description"/g) || []).length, 1);
  assert.equal((html.match(/name="robots"/g) || []).length, 1);
  assert.match(html, /name="robots" content="index, follow, max-image-preview:large"/);
  assert.doesNotMatch(html, /name="robots" content="noindex/);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /src="\/assets\/app.js"/);
  const about = await (await request('/about')).text();
  assert.notEqual(html.match(/<title>(.*?)<\/title>/)[1], about.match(/<title>(.*?)<\/title>/)[1]);
});

test('private routes are noindex without reflecting token, account or order data; unknown routes are real 404s', async t => {
  const { request } = await appFixture(t);
  for (const route of ['/POS?merchant_id=secret-merchant', '/SuperAdmin', '/MagicLogin?token=secret-token', '/receipt/secret-order', '/mobile/station/secret-station']) {
    const response = await request(route);
    const html = await response.text();
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.doesNotMatch(html, /secret-|rel="canonical"|application\/ld\+json|opentill-public-preview/);
  }
  const unknown = await request('/this-route-does-not-exist');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(await unknown.text(), /Page Not Found/);
});

test('published dynamic pages render current public content; unpublished or missing chips are never exposed', async t => {
  const { request } = await appFixture(t);
  const featureResponse = await request('/features/inventory?dealer_id=abc');
  assert.equal(featureResponse.status, 200);
  assert.match(await featureResponse.text(), /Actual public overview/);
  assert.equal((await request('/features/unknown')).status, 404);
  const detail = await request('/ChipDetail?id=chip-1&dealer_id=abc');
  assert.equal(detail.status, 200);
  assert.match(await detail.text(), /href="https:\/\/main.opentill.io\/chipdetail\?id=chip-1"/);
  assert.equal((await request('/ChipDetail?id=private-chip')).status, 404);
  assert.equal((await request('/ChipDetail?id=chip-1&id=another')).status, 404);
});

test('sitemap contains unique canonical public URLs and strict published chips, no private routes or referral queries', async t => {
  const { request } = await appFixture(t, { readChips: async () => [chip, { ...chip, id: 'draft', status: 'DRAFT' }, { ...chip, id: 'disabled', is_active: false }] });
  const response = await request('/sitemap.xml');
  assert.equal(response.status, 200);
  const xml = await response.text();
  assert.match(xml, /main\.opentill\.io\/features\/inventory/);
  assert.match(xml, /main\.opentill\.io\/posdemo/);
  assert.match(xml, /main\.opentill\.io\/chipdetail\?id=chip-1/);
  assert.doesNotMatch(xml, /draft|disabled|dealer_id|\/superadmin|\/pos<|\/login|node1/);
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.equal(urls.length, new Set(urls).size);
  for (const privatePath of PRIVATE_PAGE_PATHS) assert.ok(!urls.includes(PUBLIC_SITE_ORIGIN + privatePath));
  assert.equal(await (await request('/robots.txt')).text(), publicRobotsTxt);
});

test('temporary data failure yields 503, not stale default content or a false missing-record response', async t => {
  const fail = async () => { throw Error('database unavailable'); };
  const { request } = await appFixture(t, { readFeatures: fail, readChip: fail });
  for (const route of ['/features/inventory', '/ChipDetail?id=chip-1', '/sitemap.xml']) {
    const response = await request(route);
    assert.equal(response.status, 503, route);
    assert.equal(response.headers.get('retry-after'), '60');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await response.text(), /database unavailable|Actual public overview|Public Chip explanation/);
  }
  assert.equal((await request('/about')).status, 200);
});

test('assets/API retain original behavior and missing files do not receive the SPA shell', async t => {
  const { request } = await appFixture(t);
  assert.deepEqual(await (await request('/api/health')).json(), { status: 'ok' });
  assert.equal(await (await request('/assets/app.js')).text(), 'window.applicationLoaded=true;');
  assert.equal((await request('/assets/missing.js')).status, 404);
  const index = await request('/index.html');
  assert.equal(index.status, 200);
  assert.match(await index.text(), /href="https:\/\/main.opentill.io\/"/);
  for (const method of ['GET', 'HEAD']) {
    const redirect = await request('/INDEX.HTML?dealer_id=amb-123&utm_source=demo', { method, redirect: 'manual' });
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), '/?dealer_id=amb-123&utm_source=demo');
  }
  const head = await request('/posdemo', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('HTML, JSON-LD and link escaping prevent stored metadata injection', () => {
  const malicious = '</script><script>alert(1)</script>" onload="bad & content';
  const meta = { ...resolvePublicSeo({ pathname: '/about' }), title: malicious, description: malicious, heading: malicious, content: [malicious], links: [{ href: '/ok?x=" onclick="bad', label: malicious }, { href: 'javascript:bad()', label: 'Bad link' }] };
  const html = renderPublicSeoHtml(template, meta);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>|href="javascript:/);
  assert.match(html, /&lt;\/script&gt;/);
  const schema = html.match(/<script type="application\/ld\+json" id="opentill-public-schema">([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(schema)['@graph'][2].name, malicious);
  assert.doesNotMatch(schema, /<script|<\/script>/);
  const xml = renderSitemap([publicChipSeoEntry(chip), publicChipSeoEntry({ ...chip, status: 'DRAFT' })]);
  assert.doesNotMatch(xml, /null|DRAFT/);
});

test('database readers parameterize IDs and project only published public Chip fields', async () => {
  const calls = [];
  const pool = { async query(sql, params) { calls.push({ sql, params }); return [[{ id: chip.id, record_json: JSON.stringify({ ...chip, private_key: 'never-render', merchant_id: 'private-merchant', api_secret: 'never-render' }) }]]; } };
  const readers = createPublicSeoReaders({ pool, getFeaturePages: async () => [feature] });
  const output = await readers.readChip("x' OR 1=1");
  assert.match(calls[0].sql, /id=\?/);
  assert.deepEqual(calls[0].params, ["x' OR 1=1"]);
  assert.doesNotMatch(JSON.stringify(output), /private_key|api_secret|private-merchant|never-render/);
  const strict = createPublicSeoReaders({ pool: { query: async () => [[{ id: 'bad', record_json: JSON.stringify({ ...chip, is_active: 'true' }) }]] }, getFeaturePages: async () => [] });
  assert.equal(await strict.readChip('bad'), null);
  assert.deepEqual(await strict.readChips(), []);
});

test('brochure metadata follows public enablement and canonicalizes numeric section aliases', async t => {
  const brochure = { enabled: true, sections: [{ id: 'sec_inventory', title: 'Products', description: 'Keep your catalog organized.', bullets: ['Configure products.'] }] };
  const { request } = await appFixture(t, { readBrochure: async () => brochure });
  assert.equal((await request('/Brochure')).status, 200);
  const detail = await request('/Brochure/feature/0');
  assert.equal(detail.status, 200);
  assert.match(await detail.text(), /href="https:\/\/main.opentill.io\/brochure\/feature\/sec_inventory"/);
  assert.equal((await request('/Brochure/feature/unknown')).status, 404);
  assert.match(await (await request('/sitemap.xml')).text(), /\/brochure\/feature\/sec_inventory/);
  assert.deepEqual(await (await request('/api/public/seo/brochure')).json(), brochure);
  brochure.enabled = false;
  const disabled = await request('/Brochure/feature/sec_inventory');
  assert.equal(disabled.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.doesNotMatch(await disabled.text(), /Keep your catalog organized/);
  assert.doesNotMatch(await (await request('/sitemap.xml')).text(), /<loc>https:\/\/main.opentill.io\/brochure/);
});

test('brochure readers expose only safe public fields and no disabled sections', async () => {
  const settings = { enabled: true, owner_email: 'private@example.com', sections: [{ id: 'section-1', title: '<img>Public title', description: 'Public text', private_notes: 'never-render', bullets: ['<b>Public point</b>', { api_secret: 'never-render' }] }] };
  const pool = { query: async () => [[{ record_json: JSON.stringify(settings) }]] };
  const readers = createPublicSeoReaders({ pool, getFeaturePages: async () => [] });
  const publicData = await readers.readBrochure();
  assert.equal(publicData.sections[0].title, 'Public title');
  assert.deepEqual(publicData.sections[0].bullets, ['Public point']);
  assert.doesNotMatch(JSON.stringify(publicData), /owner_email|private_notes|api_secret|never-render|private@example/);
  settings.enabled = 'true';
  assert.deepEqual(await readers.readBrochure(), { enabled: false, sections: [] });
});


test('dispenser HTML and sitemap are public while wallet data and retired payment features remain excluded', async t => {
  const retired = {slug:'external-terminals',title:'Legacy terminal',summary:'Outdated sales copy.'};
  const {request} = await appFixture(t,{readFeatures:async()=>[feature,retired]});
  const response = await request('/DUCDispenser?wallet=smpf&buyer=PRIVATE_WALLET&signature=PRIVATE_SIGNATURE');
  const html = await response.text();
  assert.equal(response.status,200);
  assert.match(response.headers.get('x-robots-tag'),/^index, follow/);
  assert.match(html,/<title>\$DUC Dispenser/);
  assert.match(html,/href="https:\/\/main.opentill.io\/ducdispenser"/);
  assert.match(html,/property="og:image" content="https:\/\/main.opentill.io\/duc-dispenser-vault-v1.png"/);
  assert.match(html,/<h1>\$DUC Token Dispenser<\/h1>/);
  assert.doesNotMatch(html,/PRIVATE_|Account &amp; Workspace/);
  const xml = await (await request('/sitemap.xml')).text();
  assert.match(xml,/<loc>https:\/\/main.opentill.io\/ducdispenser<\/loc>/);
  assert.doesNotMatch(xml,/external-terminals|smpfwallet|PRIVATE_/);
  const retiredResponse = await request('/features/external-terminals');
  assert.equal(retiredResponse.status,200);
  assert.equal(retiredResponse.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.doesNotMatch(await retiredResponse.text(),/Outdated sales copy|rel="canonical"/);
});


test('enabled brochure default sections have matching HTTP metadata, canonical pages and sitemap entries', async t => {
  let settings = {enabled:true,sections:[]};
  const pool = {query:async()=>[[{record_json:JSON.stringify(settings)}]]};
  const readers = createPublicSeoReaders({pool,getFeaturePages:async()=>[]});
  const brochure = await readers.readBrochure();
  assert.equal(brochure.sections.length,DEFAULT_SECTIONS.length);
  assert.equal(brochure.sections[0].title,DEFAULT_SECTIONS[0].title);
  const {request} = await appFixture(t,{readBrochure:readers.readBrochure});
  const response = await request('/Brochure/feature/0');
  assert.equal(response.status,200);
  assert.match(response.headers.get('x-robots-tag'),/^index, follow/);
  const html = await response.text();
  assert.match(html,/POS &amp; Checkout/);
  assert.match(html,/href="https:\/\/main.opentill.io\/brochure\/feature\/0"/);
  assert.match(await (await request('/sitemap.xml')).text(),/\/brochure\/feature\/0<\/loc>/);
  settings = {enabled:false,sections:[]};
  assert.deepEqual(await readers.readBrochure(),{enabled:false,sections:[]});
  settings = {enabled:true,sections:[{id:'custom',title:'Published custom section',description:'Current custom content.'}]};
  const custom = await readers.readBrochure();
  assert.equal(custom.sections.length,1);
  assert.equal(custom.sections[0].id,'custom');
});
