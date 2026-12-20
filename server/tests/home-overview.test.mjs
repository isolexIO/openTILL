import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as icons from 'lucide-react';
import * as react from 'react';
import * as runtime from 'react/jsx-runtime';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as demo from '../../src/components/demo/posDemoModel.mjs';
import { coreChipIds } from '../scripts/core-feature-chips.mjs';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const source = read('src/components/home/ShopOverview.jsx');
const { code } = transformSync(source, {loader:'jsx', jsx:'automatic', format:'cjs'});
const modules = {'@/components/demo/posDemoModel.mjs':demo, react, 'react/jsx-runtime':runtime, 'lucide-react':icons};
const component = {exports:{}};
runInNewContext(code, {
  module: component, exports: component.exports,
  require(name) {
    assert.ok(Object.hasOwn(modules, name), name);
    return modules[name];
  },
});
const html = renderToStaticMarkup(createElement(component.exports.default, {
  signupUrl:'/Signup?role=merchant_owner&ref=TEST-123',
}));

test('the homepage keeps the referred signup and the public demo separate', () => {
  assert.match(read('src/pages/Home.jsx'), /<ShopOverview signupUrl=\{buildOnboardingUrl\(\)\}/);
  assert.match(html, /href="\/Signup\?role=merchant_owner&amp;ref=TEST-123"/);
  assert.match(html, /href="\/posdemo"/);
  assert.match(html, /id="why-opentill"/);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
  assert.equal((html.match(/aria-pressed="false"/g) || []).length, 2);
  assert.equal((html.match(/<button type="button"/g) || []).length, 3);
  assert.ok(html.includes(demo.demoMoney(demo.demoTotals([{id:'cappuccino',quantity:2},{id:'croissant',quantity:1}]).totalCents)));
  assert.doesNotMatch(source, /fetch\(|openTILLClient|localStorage|sessionStorage/);
});

test('the included tools and community links match the catalog and guide', () => {
  assert.ok(html.includes('See all ' + coreChipIds.length + ' tools included for $0 a month'));
  for (const path of ['/Marketplace?filter=included','/Marketplace','/CustomerPortal','/Builders','/DealerLanding','/Community','/Flock']) {
    assert.ok(html.includes('href="' + path + '"'), path);
  }
  const guide = read('docs/opentill-user-guide.md');
  assert.equal(guide, read('public/opentill-user-guide.md'));
  assert.match(guide, /\/home#why-opentill/);
  for (const label of ['Counter','Pickup','Closeout']) {
    assert.ok(html.includes(label) && guide.includes('**' + label + '**'), label);
  }
});

test('Merchants leads the five role links and uses the same signup or signed-in destination as the main CTA', () => {
  for (const signupUrl of ['/Signup?role=merchant_owner&dealer_id=abc&ref=TEST-123', '/MerchantSetup', '/SystemMenu']) {
    const page = renderToStaticMarkup(createElement(component.exports.default, {signupUrl}));
    const roles = page.split('Find your place in openTILL</h4>')[1].split('</ul>')[0];
    const links = Array.from(roles.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/gs));
    assert.deepEqual(links.map(link => link[1]), [
      signupUrl.replaceAll('&', '&amp;'), '/CustomerPortal', '/DealerLanding', '/Builders', '/Flock',
    ]);
    assert.match(links[0][2], />Merchants<\/span>/);
    assert.match(links[0][2], /ecosystem-people\.png/);
  }
});
