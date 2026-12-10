import test from 'node:test';
import assert from 'node:assert/strict';
import {captureReferral, signupReferral} from '../../src/lib/referralEntry.js';
import {merchantEntryUrl} from '../../src/lib/merchantEntry.js';

// Exercise the real referral helpers across anonymous navigation. Canonical SEO
// must never erase the referral used by the later account-creation workflow.
function browserAt(start) {
  const names = ['window', 'location', 'history', 'sessionStorage'];
  const previous = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = new Map();
  const navigate = path => {
    const url = new URL(path, 'https://main.opentill.io');
    globalThis.location = url;
    globalThis.window.location = url;
  };
  globalThis.window = {};
  globalThis.history = {state: null, replaceState(_state, _title, url) { navigate(String(url)); }};
  globalThis.sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  navigate(start);
  return {
    navigate,
    restore() { for (const name of names) { if (previous[name]) Object.defineProperty(globalThis, name, previous[name]); else delete globalThis[name]; } },
  };
}

test('anonymous demo entry retains ambassador attribution through signup navigation', () => {
  const browser = browserAt('/posdemo?dealer_id=ambassador-123&ref=REF-456');
  try {
    captureReferral();
    browser.navigate('/posdemo');
    assert.deepEqual(signupReferral(), {dealer_id: 'ambassador-123', referral_code: 'REF-456'});
    const destination = new URL(merchantEntryUrl(null, signupReferral()), location.origin);
    assert.equal(destination.pathname, '/Signup');
    assert.equal(destination.searchParams.get('role'), 'merchant_owner');
    assert.equal(destination.searchParams.get('dealer_id'), 'ambassador-123');
    assert.equal(destination.searchParams.get('ref'), 'REF-456');
    browser.navigate(destination.href);
    captureReferral();
    assert.equal(signupReferral().dealer_id, 'ambassador-123');
  } finally { browser.restore(); }
});

test('public guide, training, feature and Chip links preserve referral identity', () => {
  for (const path of ['/AmbassadorTraining', '/ChipDetail?id=chip-one', '/License', '/Copyright', '/index.html', '/features/inventory', '/Brochure/feature/sec_pos']) {
    const browser = browserAt(path + (path.includes('?') ? '&' : '?') + 'dealer_id=ambassador-789');
    try {
      captureReferral();
      browser.navigate('/posdemo');
      captureReferral();
      assert.equal(signupReferral().dealer_id, 'ambassador-789', path);
      assert.match(merchantEntryUrl(null, signupReferral()), /dealer_id=ambassador-789/, path);
    } finally { browser.restore(); }
  }
});

test('a payment callback code cannot replace referral attribution', () => {
  const browser = browserAt('/Home?dealer_id=real-ambassador');
  try {
    captureReferral();
    browser.navigate('/PayInvoice?code=payment-secret');
    captureReferral();
    browser.navigate('/posdemo');
    assert.deepEqual(signupReferral(), {dealer_id: 'real-ambassador', referral_code: ''});
  } finally { browser.restore(); }
});

test('invalid referral placeholders do not resurrect stale attribution', () => {
  const browser = browserAt('/Home?dealer_id=old-ambassador');
  try {
    captureReferral();
    browser.navigate('/posdemo?dealer_id=undefined');
    captureReferral();
    assert.equal(new URL(location.href).searchParams.has('dealer_id'), false);
    browser.navigate('/Signup');
    captureReferral();
    assert.deepEqual(signupReferral(), {});
    assert.doesNotMatch(merchantEntryUrl(null, signupReferral()), /dealer_id|undefined/);
  } finally { browser.restore(); }
});

test('remembered referrals never change an existing merchant account destination', () => {
  const browser = browserAt('/posdemo?dealer_id=another-ambassador');
  try {
    captureReferral();
    assert.equal(merchantEntryUrl({role: 'merchant_owner'}, signupReferral()), '/MerchantSetup');
    assert.equal(merchantEntryUrl({role: 'merchant_admin'}, signupReferral()), '/SystemMenu');
  } finally { browser.restore(); }
});
