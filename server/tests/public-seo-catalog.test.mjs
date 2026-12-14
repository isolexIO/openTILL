import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {FEATURE_PAGES} from '../../shared/feature-content.js';
import {
  PUBLIC_SITE_ORIGIN, PUBLIC_PAGE_CATALOG, PRIVATE_PAGE_PATHS,
  resolvePublicSeo, publicFeatureSeoEntries, publicChipSeoEntry, isPublicSeoChip,
} from '../../shared/public-seo-catalog.mjs';

test('public destinations have distinct meaningful metadata and safe canonical links', () => {
  assert.equal(new Set(PUBLIC_PAGE_CATALOG.map(p => p.path)).size, PUBLIC_PAGE_CATALOG.length);
  assert.equal(new Set(PUBLIC_PAGE_CATALOG.map(p => p.title)).size, PUBLIC_PAGE_CATALOG.length);
  assert.equal(new Set(PUBLIC_PAGE_CATALOG.map(p => p.description)).size, PUBLIC_PAGE_CATALOG.length);
  for (const page of PUBLIC_PAGE_CATALOG) {
    const result = resolvePublicSeo({pathname: page.path, search: '?dealer_id=private-referral&utm_source=campaign', brochureEnabled: true});
    assert.equal(result.indexable, true, page.path);
    assert.equal(result.canonical, PUBLIC_SITE_ORIGIN + page.path);
    assert.equal(result.status, 200);
    assert.ok(result.description.length >= 90 && result.description.length <= 200, page.path);
    assert.ok(result.content.length && result.heading);
    assert.ok(page.path === page.path.toLowerCase());
    for (const link of result.links) assert.equal(resolvePublicSeo({pathname: link.href, featurePages: FEATURE_PAGES}).known, true, link.href);
  }
});

test('home aliases and case variants use one primary-origin canonical without referral values', () => {
  for (const pathname of ['/', '/Home', '/HOME/', '/index.html', '/INDEX.HTML/']) {
    const result = resolvePublicSeo({pathname, search: '?dealer_id=secret&referral_code=abc&utm_source=email'});
    assert.equal(result.path, '/');
    assert.equal(result.canonical, 'https://main.opentill.io/');
    assert.doesNotMatch(JSON.stringify(result), /secret|referral_code|utm_source/);
  }
  assert.equal(resolvePublicSeo({pathname: '/DeviceShop/'}).canonical, 'https://main.opentill.io/deviceshop');
});

test('every account, tenant, payment and operational route is noindex with no canonical', () => {
  for (const path of PRIVATE_PAGE_PATHS) {
    const result = resolvePublicSeo({pathname: path, search: '?id=private&merchant_id=another-merchant&token=not-for-search'});
    assert.equal(result.status, 200, path);
    assert.equal(result.known, true, path);
    assert.equal(result.indexable, false, path);
    assert.equal(result.canonical, null, path);
    assert.doesNotMatch(JSON.stringify(result), /another-merchant|not-for-search/);
  }
});

test('receipts and mobile station tokens are never reflected into metadata', () => {
  for (const pathname of ['/receipt/customer-secret', '/Receipt/customer-secret', '/mobile/station/customer-secret']) {
    const result = resolvePublicSeo({pathname});
    assert.equal(result.known, true);
    assert.equal(result.status, 200);
    assert.equal(result.indexable, false);
    assert.equal(result.canonical, null);
    assert.doesNotMatch(JSON.stringify(result), /customer-secret/);
  }
});

test('unrecognized routes, invented blog articles and malformed paths cannot be indexed', () => {
  for (const pathname of ['/not-a-page', '/blog/private-article', '/SuperAdmin/reports', '//evil.example', '/features/a/b', 'https://evil.example', '/About?token=secret', '/About\\secret']) {
    const result = resolvePublicSeo({pathname});
    assert.equal(result.indexable, false, pathname);
    assert.equal(result.status, 404, pathname);
    assert.equal(result.canonical, null, pathname);
    assert.doesNotMatch(JSON.stringify(result), /evil\.example|private-article|token=secret/);
  }
});

test('all registered page-map routes are classified without treating layout-public dashboards as public', async () => {
  const source = await readFile(new URL('../../src/pages.config.js', import.meta.url), 'utf8');
  const pages = [...source.matchAll(/^\s*"([A-Za-z0-9]+)":/gm)].map(match => match[1]);
  assert.ok(pages.length > 40);
  for (const page of pages) assert.equal(resolvePublicSeo({pathname: `/${page}`}).known, true, page);
  for (const page of ['DealerDashboard', 'FlockDashboard', 'SuperAdmin', 'POS', 'OpenTILLPayments', 'CustomerDisplay']) assert.equal(resolvePublicSeo({pathname: `/${page}`}).indexable, false, page);
});

test('feature documents use actual public contents and require the public loader result', () => {
  assert.equal(resolvePublicSeo({pathname: '/features/inventory'}).indexable, false);
  assert.equal(resolvePublicSeo({pathname: '/features/inventory', featurePages: null}).status, 200);
  assert.equal(resolvePublicSeo({pathname: '/features/inventory', featurePages: []}).status, 404);
  const result = resolvePublicSeo({pathname: '/features/inventory', search: '?dealer_id=abc', featurePages: FEATURE_PAGES});
  const source = FEATURE_PAGES.find(page => page.slug === 'inventory');
  assert.equal(result.kind, 'feature');
  assert.equal(result.heading, source.title);
  assert.equal(result.description, source.summary);
  assert.ok(result.content.includes(source.overview));
  assert.equal(result.canonical, 'https://main.opentill.io/features/inventory');
  const edited = resolvePublicSeo({pathname: '/features/inventory', featurePages: [{...source, title: 'Revised product guide', summary: 'Administrator-published product guide.'}]});
  assert.match(edited.title, /^Revised product guide/);
  assert.equal(edited.description, 'Administrator-published product guide.');
});

test('feature identifiers are matched exactly and only safe published public loader records are used', () => {
  assert.equal(resolvePublicSeo({pathname: '/features/Inventory', featurePages: FEATURE_PAGES}).status, 404);
  assert.equal(resolvePublicSeo({pathname: '/FEATURES/inventory', featurePages: FEATURE_PAGES}).indexable, true);
  assert.equal(resolvePublicSeo({pathname: '/features/missing', featurePages: FEATURE_PAGES}).status, 404);
  const entries = publicFeatureSeoEntries([{slug: '../private', title: 'Secret'}, null, {slug: 'valid', title: 'Valid', summary: 'Public'}, {slug: 'valid', title: 'Duplicate'}]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].heading, 'Valid');
});

const sampleChip = {id: 'Chip-123_A', name: 'Sample inventory Chip', short_description: 'Optional inventory tools for a configured merchant account.', long_description: 'Review the module requirements before activation.', is_active: true, status: 'PUBLISHED'};

test('Chip detail retains only its public identity and does not lowercase the identifier', () => {
  const result = resolvePublicSeo({pathname: '/ChipDetail/', search: '?id=Chip-123_A&dealer_id=abc&utm_campaign=private', chip: sampleChip});
  assert.equal(result.indexable, true);
  assert.equal(result.kind, 'chip');
  assert.equal(result.canonical, 'https://main.opentill.io/chipdetail?id=Chip-123_A');
  assert.equal(result.heading, sampleChip.name);
  assert.doesNotMatch(JSON.stringify(result), /utm_campaign|dealer_id/);
  assert.equal(resolvePublicSeo({pathname: '/chipdetail', search: '?id=chip-123_a', chip: sampleChip}).status, 404);
});

test('private, disabled, unrelated and missing Chips stay out of search', () => {
  for (const chip of [null, {...sampleChip, is_active: false}, {...sampleChip, is_active: 'true'}, {...sampleChip, status: 'DRAFT'}, {...sampleChip, id: 'different'}]) {
    const result = resolvePublicSeo({pathname: '/chipdetail', search: '?id=Chip-123_A', chip});
    assert.equal(result.indexable, false);
    assert.equal(result.status, 404);
    assert.equal(result.canonical, null);
    assert.doesNotMatch(JSON.stringify(result), /Sample inventory/);
  }
  assert.equal(resolvePublicSeo({pathname: '/chipdetail', search: '?id=Chip-123_A'}).status, 200);
  assert.equal(resolvePublicSeo({pathname: '/chipdetail', search: '?id=Chip-123_A'}).indexable, false);
  for (const search of ['', '?id=abc&id=def', '?id=../../private', '?id=%3Cscript%3E', '?id=']) assert.equal(resolvePublicSeo({pathname: '/chipdetail', search, chip: sampleChip}).status, 404);
  assert.equal(isPublicSeoChip({...sampleChip, status: 'published'}), true);
  assert.equal(publicChipSeoEntry({...sampleChip, id: 'bad/id'}), null);
});

test('metadata projection excludes financial prices, credentials and private record properties', () => {
  const result = publicChipSeoEntry({...sampleChip, price_usd: '99.99', private_api_key: 'DO_NOT_PUBLISH', merchant_id: 'PRIVATE_MERCHANT', internal_notes: 'DO_NOT_PUBLISH'});
  assert.doesNotMatch(JSON.stringify(result), /99\.99|DO_NOT_PUBLISH|PRIVATE_MERCHANT|private_api_key/);
});

test('brochure sections require an actual public record and preserve its identity', () => {
  const sections = [{id: 'sec_POS', title: 'POS & Checkout', description: 'Explore sample register workflows.', bullets: ['Product grid', 'Cart and checkout']}];
  assert.equal(resolvePublicSeo({pathname: '/brochure/feature/sec_POS'}).indexable, false);
  const result = resolvePublicSeo({pathname: '/Brochure/feature/sec_POS', search: '?dealer_id=abc', brochureEnabled: true, brochureSections: sections});
  assert.equal(result.indexable, true);
  assert.equal(result.canonical, 'https://main.opentill.io/brochure/feature/sec_POS');
  assert.equal(result.heading, sections[0].title);
  assert.equal(resolvePublicSeo({pathname: '/brochure/feature/0', brochureEnabled: true, brochureSections: sections}).canonical, result.canonical);
  assert.equal(resolvePublicSeo({pathname: '/brochure/feature/sec_pos', brochureEnabled: true, brochureSections: sections}).status, 404);
  assert.equal(resolvePublicSeo({pathname: '/brochure/feature/missing', brochureEnabled: true, brochureSections: sections}).status, 404);
  for (const brochureEnabled of [undefined, false, 'true']) {
    for (const pathname of ['/brochure', '/brochure/feature/sec_POS']) assert.equal(resolvePublicSeo({pathname, brochureEnabled, brochureSections: sections}).indexable, false);
  }
});

test('the public demo is explicitly simulated and independent of the private POS route', () => {
  const demo = resolvePublicSeo({pathname: '/POSDemo'});
  assert.equal(demo.indexable, true);
  assert.equal(demo.canonical, 'https://main.opentill.io/posdemo');
  assert.match(demo.description, /without signing up/);
  assert.match(demo.content.join(' '), /No real orders, payments/);
  assert.equal(resolvePublicSeo({pathname: '/POS'}).indexable, false);
});


test('public dispenser has its own canonical and sharing image without exposing wallet or quote queries', () => {
  for (const pathname of ['/ducdispenser', '/DUCDispenser/']) {
    const result = resolvePublicSeo({pathname, search:'?wallet=smpf&buyer=PRIVATE_WALLET&quote=PRIVATE_QUOTE&signature=PRIVATE_SIGNATURE&dealer_id=PRIVATE_REFERRAL'});
    assert.equal(result.indexable, true);
    assert.equal(result.canonical, 'https://main.opentill.io/ducdispenser');
    assert.equal(result.image, 'https://main.opentill.io/duc-dispenser-vault-v1.png');
    assert.match(result.title, /Dispenser/);
    assert.match(result.description, /USDC/);
    assert.match(result.content.join(' '), /sufficient SOL/);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|Account & Workspace/);
  }
  for (const path of ['/smpfwallet','/smpfwalletonboarding','/ducvault','/payinvoice','/paypalcheckout','/stripecheckout']) assert.equal(resolvePublicSeo({pathname:path}).indexable,false,path);
});

test('retired external-terminal information remains reachable without promotion or sitemap indexing', () => {
  const result = resolvePublicSeo({pathname:'/features/external-terminals',featurePages:FEATURE_PAGES});
  assert.equal(result.status,200);
  assert.equal(result.indexable,false);
  assert.equal(result.canonical,null);
  assert.equal(result.kind,'retired');
  assert.match(result.title,/Retired/);
  assert.match(FEATURE_PAGES.find(page=>page.slug==='external-terminals').overview,/gateway is retired/);
  assert.ok(!publicFeatureSeoEntries(FEATURE_PAGES).some(page=>page.path==='/features/external-terminals'));
  assert.ok(!resolvePublicSeo({pathname:'/deviceshop'}).links.some(link=>link.href==='/features/external-terminals'));
});
