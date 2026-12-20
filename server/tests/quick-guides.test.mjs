import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { topics, relatedGuides, resolveGuide } from '../../src/components/support/quickGuideTopics.js';
import { parsePublicGuide } from '../../src/components/support/userGuidePolicy.js';
import { AMBASSADOR_TOOLS } from '../../src/lib/ambassadorNavigation.js';
import { paymentSettingsTabs } from '../../src/lib/paymentGatewayVisibility.js';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');

test('every quick guide gives three distinct steps and links to one real public article', () => {
  const markdown = read('public/opentill-user-guide.md');
  assert.equal(markdown, read('docs/opentill-user-guide.md'));
  const articles = parsePublicGuide(markdown).sections.flatMap(s => s.content);
  assert.ok(articles.some(a => a.title === 'Open a quick guide'));
  assert.ok(Object.keys(topics).length >= 100);
  for (const [id, guide] of Object.entries(topics)) {
    assert.ok(guide.title && guide.summary, id);
    assert.equal(guide.steps.length, 3, id);
    assert.equal(new Set(guide.steps.filter(s => s.length > 10)).size, 3, id);
    assert.equal(articles.filter(a => a.title === guide.article).length, 1, id);
    for (const next of relatedGuides(id)) {
      assert.ok(Object.hasOwn(topics, next), next);
      assert.notEqual(next, id);
    }
  }
});

test('menu tiles, ambassador tools, merchant settings and enabled payment tabs have specific guides', () => {
  const ids = text => Array.from(text.matchAll(/\bid:\s*'([\w-]+)'/g), match => match[1]);
  const menu = ids(read('src/components/system-menu/systemMenuItems.jsx'));
  assert.ok(menu.length > 30);
  for (const id of [...menu, 'dealer_dashboard', 'super_admin', 'day_closeout', 'marketing', 'flock_operator']) {
    assert.equal(resolveGuide('tile', id), id);
  }
  for (const tool of AMBASSADOR_TOOLS) assert.notEqual(resolveGuide('ambassador', tool.id), 'guide', tool.id);
  const tabs = ids(read('src/pages/Settings.jsx').split('const tabs = [')[1].split('];')[0]);
  assert.ok(tabs.length >= 15);
  for (const id of tabs) assert.notEqual(resolveGuide('settings', id), 'guide', id);
  const gateways = ['north','paypal','stripe','moonpay_commerce','solana_pay'].map(id => ({id, enabled:true}));
  for (const id of [...paymentSettingsTabs({success:true,gateways}), 'reports', 'commerce-reports']) {
    assert.notEqual(resolveGuide('payments', id), 'guide', id);
  }
});

test('the same tab name can have different instructions for different users', () => {
  for (const [area, key, id] of [
    ['page','/POS','pos'], ['page','/mobile/station/example','station'], ['page','/UserGuide','guide'],
    ['page','/OnlineMenu','shopping'], ['page','/FlockDashboard','flock_operator'],
    ['page','/__proto__','guide'], ['page','/missing','guide'], ['register','tables','table_mapping'],
    ['customer','activity','activity'], ['builder','build','wizard'], ['settings','devices','hardware'],
    ['ambassador','devices','devices'], ['wallet','history','history'], ['driver','history','driver_history'],
    ['admin','commissions','payouts'], ['ambassador','ambassadors','ambassadors']
  ]) assert.equal(resolveGuide(area, key), id);
});

test('help stays out of navigation links, private manuals, session data and payment APIs', () => {
  const ui = read('src/components/support/QuickGuide.jsx');
  assert.match(ui, /showModal\(\)/);
  assert.match(ui, /type="button" ref=\{trigger\}/);
  assert.match(ui, /aria-haspopup="dialog"/);
  assert.match(ui, /credentials: 'omit'/);
  assert.doesNotMatch(ui, /userManualSections|openTILLClient|location\.search|localStorage|dangerouslySetInnerHTML/);
  assert.match(read('src/components/system-menu/SystemMenuView.jsx'), /\{renderTile\(item\)\}\s*<QuickGuide/);
  assert.match(read('src/components/dealer/AmbassadorToolMenu.jsx'), /<\/Tile><QuickGuide/);
  assert.match(read('src/pages/POS.jsx'), /dialog\.quick-guide\[open\]/);
});
