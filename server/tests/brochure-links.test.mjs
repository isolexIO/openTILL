import test from 'node:test';
import assert from 'node:assert/strict';
import { brochureSiteUrl } from '../../src/lib/brochureLinks.js';

test('brochure platform links use main while preserving their destination', () => {
  for (const host of ['node1.opentill.io', 'opentill.io', 'www.opentill.io', 'main.opentill.io']) {
    assert.equal(brochureSiteUrl(`https://${host}/Contact?topic=demo#message`), 'https://main.opentill.io/Contact?topic=demo#message');
  }
  assert.equal(brochureSiteUrl('http://node1.opentill.io:8080/Brochure'), 'https://main.opentill.io/Brochure');
  assert.equal(brochureSiteUrl('/Brochure'), 'https://main.opentill.io/Brochure');
  assert.equal(brochureSiteUrl('https://partner.example/demo'), 'https://partner.example/demo');
});

test('both referral identities survive cross-host navigation without stale aliases or broken fragments', () => {
  const url = new URL(brochureSiteUrl('https://node1.opentill.io/Contact?topic=demo&dealer=old&dealer_id=old&dealerid=old&ref=old&referral=old&code=old&referral_code=old#message', {
    dealer_id: 'ambassador / & +', referral_code: 'CODE & + /',
  }));
  assert.equal(url.origin, 'https://main.opentill.io');
  assert.equal(url.pathname, '/Contact');
  assert.equal(url.hash, '#message');
  assert.deepEqual([...url.searchParams], [['topic', 'demo'], ['dealer_id', 'ambassador / & +'], ['ref', 'CODE & + /']]);
});

test('unsafe destinations fall back to main and keep valid referral context', () => {
  for (const unsafe of ['javascript:alert(1)', 'data:text/html,bad', 'http://partner.example', 'https://user:password@node1.opentill.io', 'https://[invalid']) {
    assert.equal(brochureSiteUrl(unsafe, { dealer_id: 'ambassador-1' }), 'https://main.opentill.io/?dealer_id=ambassador-1');
  }
  assert.equal(brochureSiteUrl(), 'https://main.opentill.io/');
});
