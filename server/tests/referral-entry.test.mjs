import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureReferral, clearReferral, dealerLink, entryReferral,
  referralHomeUrl, signupReferral,
} from '../../src/lib/referralEntry.js';
import { merchantEntryUrl, merchantCtaUrl } from '../../src/lib/merchantEntry.js';

// Exercise complete navigation sequences without a browser or a live account.
function browser(start, run) {
  const names = ['window', 'location', 'history', 'sessionStorage'];
  const originals = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const window = {};
  const navigate = path => {
    const url = new URL(path, 'https://node1.opentill.io');
    window.location = url;
    globalThis.location = url;
  };
  try {
    for (const [name, value] of Object.entries({ window, sessionStorage: storage, history: {
      state: null,
      replaceState: (_state, _title, url) => navigate(String(url)),
    } })) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: null });
    navigate(start);
    run({ navigate, window, storage });
  } finally {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}

test('brochure CTAs normalize merchant signup and retain deliberate contact destinations', () => {
  browser('/Brochure', () => {
    const referral={dealer_id:'amb1',referral_code:'CODE'};
    for(const target of ['', '/', '/Home', '/MerchantOnboarding', '/Signup?role=merchant_owner', 'https://main.opentill.io/MerchantOnboarding']) {
      assert.equal(merchantCtaUrl(null,referral,target),'https://main.opentill.io/Signup?role=merchant_owner&dealer_id=amb1&ref=CODE');
    }
    const contact=new URL(merchantCtaUrl(null,referral,'https://opentill.io/contact?topic=demo&dealer=old#book'));
    assert.equal(contact.pathname,'/contact');assert.equal(contact.hash,'#book');
    assert.equal(contact.searchParams.get('topic'),'demo');assert.equal(contact.searchParams.get('dealer_id'),'amb1');
    assert.equal(contact.searchParams.get('ref'),'CODE');assert.equal(contact.searchParams.has('dealer'),false);
    assert.equal(merchantCtaUrl(null,referral,'javascript:alert(1)'),merchantEntryUrl(null,referral));
  });
});

test('merchant share links land on Home; ambassador recruiting retains its destination', () => {
  browser('/Home', () => {
    for (const path of ['/MerchantOnboarding', '/merchantonboarding/']) {
      const url = new URL(dealerLink(path, 'ambassador-123'));
      assert.equal(url.origin, 'https://node1.opentill.io');
      assert.equal(url.pathname, '/Home');
      assert.equal(url.searchParams.get('dealer_id'), 'ambassador-123');
    }
    assert.equal(new URL(dealerLink('/DealerLanding', 'ambassador-123')).pathname, '/DealerLanding');
    assert.equal(dealerLink('/Home', 'undefined'), '');
  });
});

test('legacy referral aliases reach Home and preserve attribution into merchant signup', () => {
  for (const query of [
    '?dealer_id=amb1&ref=DUC%20%26%20SHOP',
    '?dealerid=amb1&referral=DUC%20%26%20SHOP',
    '?dealer=amb1&code=DUC%20%26%20SHOP',
    '?dealer_id=amb1&referral_code=DUC%20%26%20SHOP',
  ]) browser('/MerchantOnboarding' + query, ({ navigate }) => {
    captureReferral();
    const home = new URL(referralHomeUrl(signupReferral()), 'https://node1.opentill.io');
    assert.equal(home.pathname, '/Home');
    assert.equal(home.searchParams.get('dealer_id'), 'amb1');
    assert.equal(home.searchParams.get('ref'), 'DUC & SHOP');
    navigate(home.href);
    captureReferral();
    navigate('/features/inventory');
    captureReferral();
    const signup = new URL(merchantEntryUrl(null, signupReferral()), home.origin);
    assert.equal(signup.pathname, '/Signup');
    assert.equal(signup.searchParams.get('role'), 'merchant_owner');
    assert.equal(signup.searchParams.get('dealer_id'), 'amb1');
    assert.equal(signup.searchParams.get('ref'), 'DUC & SHOP');
  });
});

test('direct feature and brochure referrals survive browsing and a plain Signup link', () => {
  for (const path of ['/features/inventory', '/Brochure/feature/pos']) {
    browser(path + '?dealer_id=amb-direct', ({ navigate, window }) => {
      captureReferral();
      navigate('/About');
      captureReferral();
      navigate('/Signup?role=merchant_owner');
      captureReferral();
      assert.equal(window.location.searchParams.get('dealer_id'), 'amb-direct');
      assert.equal(signupReferral().dealer_id, 'amb-direct');
      assert.equal(window.location.searchParams.get('role'), 'merchant_owner');
    });
  }
});

test('a new explicit referral replaces saved attribution without mixing two partners', () => {
  browser('/Home?dealer_id=old-ambassador&ref=OLD', ({ navigate }) => {
    captureReferral();
    navigate('/Home?ref=NEW');
    captureReferral();
    navigate('/About');
    const referral = signupReferral();
    assert.equal(referral.referral_code, 'NEW');
    assert.equal(referral.dealer_id, '');
    const signup = new URL(merchantEntryUrl(null, referral), 'https://node1.opentill.io');
    assert.equal(signup.searchParams.has('dealer_id'), false);
    assert.equal(signup.searchParams.get('ref'), 'NEW');
  });
});

test('placeholder codes cannot become homepage or signup attribution', () => {
  assert.equal(referralHomeUrl({ dealer_id: 'undefined', referral_code: 'null' }), '/Home');
  assert.equal(merchantEntryUrl(null, { dealer_id: 'undefined', referral_code: 'null' }), '/Signup?role=merchant_owner');
  browser('/Home?dealer_id=undefined&ref=null', ({ window }) => {
    captureReferral();
    assert.equal(window.location.searchParams.has('dealer_id'), false);
    assert.equal(window.location.searchParams.has('ref'), false);
    assert.equal(entryReferral(), null);
  });
});

test('clearing signup attribution removes the saved partner after the URL is left', () => {
  browser('/Home?dealer_id=amb1', ({ navigate }) => {
    captureReferral();
    navigate('/About');
    assert.equal(signupReferral().dealer_id, 'amb1');
    clearReferral();
    assert.deepEqual(signupReferral(), {});
  });
});

test('merchant account and preview routes do not depend on an incoming referral', () => {
  const referral = { dealer_id: 'different-ambassador', referral_code: 'OTHER' };
  assert.equal(merchantEntryUrl({ role: 'merchant_owner' }, referral), '/MerchantSetup');
  for (const role of ['merchant_admin', 'merchant_manager']) {
    assert.equal(merchantEntryUrl({ role }, referral), '/SystemMenu');
  }
  assert.equal(merchantEntryUrl({ role: 'merchant_owner', is_impersonating: true }, referral), '/SystemMenu');
  assert.equal(merchantEntryUrl(null, referral), '/Signup?role=merchant_owner&dealer_id=different-ambassador&ref=OTHER');
});
