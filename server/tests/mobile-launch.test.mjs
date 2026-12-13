import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMobileLaunch, isNativeWebShell, mobileLaunchAction } from '../../src/lib/mobileLaunch.js';
import { openTILL } from '../../src/api/openTILLClient.js';

const shell = 'Mozilla/5.0 (Linux; Android 14; wv) Mobile Safari/537.36 Solana Mobile Web Shell';
const browser = 'Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36';

test('current and previous Android builds restore on a fresh launch only', () => {
  for (const pathname of ['/Login','/home','/Home/','/']) {
    const location = {pathname, key:'default'};
    assert.ok(isMobileLaunch(location, shell, ''));
    assert.ok(isMobileLaunch(location, 'SolanaMobileWebShell', ''));
    assert.equal(isMobileLaunch(location, browser, ''), false);
    assert.equal(isMobileLaunch({...location,key:'next'}, shell, ''), false);
  }
  assert.equal(isNativeWebShell('Solana Mobile Web ShellBeta'), false);
  assert.equal(isMobileLaunch({pathname:'/home'}, shell, 'https://main.opentill.io/CustomerPortal'), false);
});

test('referrals, activation links, payment pages and deliberate public navigation are left alone', () => {
  for (const url of ['/Login?linkEvm=1','/Login#invite=abc','/Login?token=abc','/Home?dealer_id=xyz',
    '/#features','/home#mobile-app-downloads','/PayInvoice','/CustomerPortal','/Signup','/posdemo']) {
    assert.equal(isMobileLaunch(new URL(url,'https://main.opentill.io'),shell,''), false, url);
  }
});

test('a verified session follows the existing trusted role routing, including POS staff boundaries', () => {
  for (const [role,destination] of [
    ['merchant_owner','/SystemMenu'],['merchant_manager','/SystemMenu'],['merchant_admin','/SystemMenu'],
    ['customer','/CustomerPortal'],['ambassador','/DealerDashboard'],['dealer_admin','/DealerDashboard'],
    ['builder','/BuilderDashboard'],['driver','/DriverDashboard'],['kitchen','/KitchenDisplay'],
    ['staff','/POS'],['employee','/POS'],['admin','/SuperAdmin'],['super_admin','/SuperAdmin'],
  ]) {
    assert.deepEqual(mobileLaunchAction({role,onboarding_required:true}),{action:'open',destination});
  }
  assert.equal(mobileLaunchAction({role:'employee',staff_role:'kitchen'}).destination,'/KitchenDisplay');
  assert.equal(mobileLaunchAction({role:'staff',staff_role:'driver'}).destination,'/DriverDashboard');
  assert.equal(mobileLaunchAction({role:'unknown'}),null);
});

test('guests, errors and temporary sessions never open a dashboard automatically', () => {
  assert.equal(mobileLaunchAction(null),null);
  assert.deepEqual(mobileLaunchAction(null,{type:'unknown'}),{action:'retry'});
  assert.deepEqual(mobileLaunchAction({role:'merchant_owner'},{type:'unknown'}),{action:'retry'});
  for (const flag of ['is_impersonating','demo_session']) {
    assert.deepEqual(mobileLaunchAction({role:'merchant_admin',[flag]:true}),{action:'preview'});
  }
});

test('a new app process revalidates on the server, ignores cached roles and retains a session through outages', async () => {
  const previous = {window:globalThis.window,fetch:globalThis.fetch};
  const storage = new Map([['opentill_access_token','test-only'],['pinLoggedInUser','{"role":"super_admin"}']]);
  globalThis.window = {localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},sessionStorage:{removeItem(){}}};
  try {
    for (const [status,body] of [[503,{}],[200,{}],[200,{id:'m',role:'merchant_owner'}],[401,{}],[403,{}]]) {
      globalThis.fetch = async (url, options) => {
        assert.equal(url,'/api/auth/me');
        assert.equal(options.cache,'no-store');
        assert.equal(options.headers.get('Authorization'),'Bearer test-only');
        return Response.json(body,{status});
      };
      if (body.role) assert.equal(mobileLaunchAction(await openTILL.auth.me()).destination,'/SystemMenu');
      else await assert.rejects(openTILL.auth.me(), status === 200 ? /Unable to verify/ : {status});
      if (status === 503) assert.equal(storage.get('opentill_access_token'),'test-only');
      if (status === 401 || status === 403) assert.ok(!storage.has('pinLoggedInUser'));
    }
  } finally { Object.assign(globalThis,previous); }
});
