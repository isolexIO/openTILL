import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MERCHANT_COUNTRIES, merchantCountriesForLanguage } from '../../shared/merchant-country.js';

const file = path => readFileSync(new URL('../../' + path, import.meta.url));
const text = path => file(path).toString();

test('each signup country has its own flag cell, independent of language order', () => {
  const cells = JSON.parse(text('src/assets/country-flag-cells.json'));
  const codes = MERCHANT_COUNTRIES.map(c => c.code).sort();
  assert.deepEqual(Object.keys(cells).sort(), codes);
  assert.equal(new Set(Object.values(cells)).size, codes.length);
  for (const cell of Object.values(cells)) assert.ok(Number.isInteger(cell) && cell >= 0 && cell < 256);
  for (const language of ['ar','es','zh']) {
    assert.deepEqual(merchantCountriesForLanguage(language).map(c=>c.code).sort(), codes);
  }
  const png = file('src/assets/country-flags.png');
  assert.equal(png.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 16 * 56);
  assert.equal(png.readUInt32BE(20), 16 * 42);
  assert.match(text('public/flag-icons-LICENSE.txt'), /Lipiridis/);
});

test('flag row follows the header price link in public, app and full-screen layouts', () => {
  const layout = text('src/Layout.jsx');
  const navbar = text('src/components/layout/PublicNavbar.jsx');
  assert.equal((layout.match(/<PriceTicker\/>\s*<CountryMarquee\/>/g)||[]).length,2);
  assert.match(navbar, /<PriceTicker\/>\s*<CountryMarquee\/>/);
  assert.match(layout, /100dvh-72px/);
  assert.doesNotMatch(text('src/pages/DUCVault.jsx'), /CountryMarquee/);
  assert.match(text('src/components/vault/PriceTicker.jsx'), /href=\{sourceUrl\}/);
});

test('seamless rightward movement, pause control and reduced motion browsing', () => {
  const css=text('src/components/layout/CountryMarquee.css');
  const component=text('src/components/layout/CountryMarquee.jsx');
  assert.match(css,/from \{ transform: translateX\(-50%\); \}\s*to \{ transform: translateX\(0\)/);
  assert.match(css,/prefers-reduced-motion: reduce[\s\S]*overflow-x: auto[\s\S]*animation: none/);
  assert.match(css,/animation-play-state: paused/);
  assert.match(component,/aria-hidden="true">\{flags\}/);
  assert.match(component,/merchantCountriesForLanguage\(language\)/);
  assert.match(component,/setPaused\(value => !value\)/);
  assert.equal(text('docs/opentill-user-guide.md'),text('public/opentill-user-guide.md'));
});
