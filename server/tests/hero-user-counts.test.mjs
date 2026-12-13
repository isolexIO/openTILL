import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const component = read('../../src/components/home/HeroCommunity.jsx');
const { code } = transformSync(component, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
const require = createRequire(import.meta.url);

function render(showCounts) {
  const effects = [], calls = [], listeners = new Map();
  const events = {
    addEventListener: (key, fn) => listeners.set(key, fn),
    removeEventListener: key => listeners.delete(key),
    setInterval: (fn, ms) => { listeners.set('poll', ms); return 'poll'; },
    clearInterval: id => listeners.delete(id),
  };
  const modules = {
    react: { ...React, useEffect: fn => effects.push(fn) },
    '@/api/openTILLClient': { openTILL: { functions: { invoke: name => {
      calls.push(name);
      return new Promise(() => {});
    } } } },
    '@/lib/i18n/useLanguage': { useLanguage: () => ({ t: key => key }) },
  };
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod, require: id => modules[id] || require(id), document: events, window: events,
  });
  const html = renderToStaticMarkup(React.createElement(mod.exports.default, { showCounts }));
  const cleanups = effects.map(effect => effect());
  return { html, calls, listeners, unmount: () => cleanups.forEach(fn => fn?.()) };
}

test('enabled hero shows both layouts, refreshes and cleans up on unmount', () => {
  const ui = render(true);
  assert.match(ui.html, /opentill-ecosystem-token-centered-v10/);
  assert.match(ui.html, /opentill-ecosystem-mobile-v3/);
  for (const role of ['Merchants', 'Customers', 'Builders', 'Ambassadors']) {
    assert.equal(ui.html.split('home.stat' + role).length > 2, true);
  }
  assert.equal(ui.html.split('home.communityCounts').length - 1, 2);
  assert.deepEqual(ui.calls, ['getPublicStats']);
  assert.equal(ui.listeners.get('poll'), 60000);
  ui.unmount();
  assert.equal(ui.listeners.size, 0);
});

test('hidden counts leave the artwork and no empty capsules, badges, status or polling', () => {
  const ui = render(false);
  assert.match(ui.html, /opentill-ecosystem-mobile-v3/);
  assert.doesNotMatch(ui.html, /token-centered|communityCounts|signup bonus|role="status"|home\.stat/);
  assert.doesNotMatch(read('../../public/opentill-ecosystem-mobile-v3.svg'), /width="390" height="52"/);
  assert.deepEqual(ui.calls, []);
  assert.equal(ui.listeners.size, 0);
});

test('the editor and homepage use the same opt-out flag on existing settings', () => {
  const editor = read('../../src/components/superadmin/LandingPageEditor.jsx');
  assert.match(editor, /checked=\{settings\.hero\.show_user_counts !== false\}/);
  assert.match(editor, /updateHero\('show_user_counts', checked\)/);
  assert.match(editor, /LandingPageSettings\.update\(settings\.id, settings\)/);
  assert.match(read('../../src/pages/Home.jsx'), /settings !== null && heroSettings\.show_user_counts !== false/);
});

test('the public settings entity can be read but only landing page administrators can edit it', () => {
  const server = read('../index.js');
  const helpers = server.slice(server.indexOf('const entityNames = new Set('), server.indexOf('async function writeRecord('));
  const access = vm.runInNewContext(helpers + '\nenforceEntityAccess');
  const record = { hero: { show_user_counts: false } };
  const check = (user, action) => access({ user }, 'LandingPageSettings', record, action);
  check(null, 'read');
  check({ role: 'super_admin' }, 'write');
  check({ role: 'root_admin' }, 'write');
  for (const role of ['merchant_owner', 'merchant_admin', 'staff', 'customer', 'ambassador', 'builder', null]) {
    assert.throws(() => check(role && { role }, 'write'), { status: 403 });
  }
});
