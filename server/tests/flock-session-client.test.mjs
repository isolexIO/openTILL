import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {openTILL} from '../../src/api/openTILLClient.js';
import {authHref, mainAuthTarget, walletEntryTarget} from '../../src/lib/canonicalAuth.js';
import {captureReferral, signupReferral} from '../../src/lib/referralEntry.js';
import {merchantEntryUrl} from '../../src/lib/merchantEntry.js';
import {walletRestoreUrl} from '../../src/lib/smpfDeviceTransfer.js';
import SignInLink from '../../src/components/layout/SignInLink.js';

const main = 'https://main.opentill.io', node = 'https://node1.opentill.io';
function browser(t, href) {
  const keys = ['window','location','sessionStorage','fetch'];
  const initial = keys.map(k => Object.getOwnPropertyDescriptor(globalThis,k));
  t.after(() => keys.forEach((key,i) => {
    if (initial[i]) Object.defineProperty(globalThis,key,initial[i]);
    else delete globalThis[key];
  }));
  const redirects = [], calls = [];
  const store = () => {
    const data = new Map();
    return {getItem: k=>data.get(k) ?? null, setItem: (k,v)=>data.set(k,v), removeItem: k=>data.delete(k)};
  };
  const sessionStorage = store(), localStorage = store();
  localStorage.setItem('opentill_access_token','existing-session');
  const location = Object.assign(new URL(href), {assign: url=>redirects.push(url), replace: url=>redirects.push(url)});
  const window = {location,localStorage,sessionStorage};
  const fetch = async (path,init) => {
    calls.push({path,init});
    return Response.json({success:true,user:{id:'u',role:'merchant_owner'},token:'main-session'});
  };
  Object.assign(globalThis,{window,location,sessionStorage,fetch});
  return {redirects,calls,localStorage,sessionStorage,location};
}

test('node1, Flock and other platform hosts always use the fixed main account origin',t=>{
  const {location}=browser(t,node+'/Home');
  for(const origin of [node,'https://node20.opentill.io','https://store.opentill.io','http://opentill.io']) {
    location.href=origin+'/Home';
    for(const path of ['/Login','/login/','/PinLogin','/Signup','/WalletLoginPage','/CustomerPortal',
      '/DealerLogin','/DealerOnboarding','/BuilderOnboarding','/MerchantOnboarding','/EmailLogin','/MagicLogin',
      '/SMPFWalletOnboarding','/ResetPassword']) assert.equal(authHref(path),main+path);
    assert.equal(authHref('/Register'),main+'/Signup');
    assert.equal(authHref('/WalletSignup'),main+'/Signup');
    assert.equal(authHref('/Login?flock_entry=4'),main+'/Login?flock_entry=4');
    assert.match(renderToStaticMarkup(createElement(SignInLink)),/href="https:\/\/main\.opentill\.io\/Login"/);
    assert.equal(walletEntryTarget(),main+'/Login');
    assert.equal(walletEntryTarget('link'),main+'/Settings?tab=wallet');
    assert.equal(walletEntryTarget('signup'),main+'/Signup');
    assert.equal(authHref('/POS'),'/POS');
    assert.equal(authHref('/PayInvoice?token=private'),'/PayInvoice?token=private');
    assert.equal(mainAuthTarget('https://other.invalid/Login'),null);
  }
});

test('auth links carry the current referral across origins and never mix two ambassadors',t=>{
  const {location,sessionStorage}=browser(t,node+'/Home?dealer_id=amb1&ref=ABC');
  assert.equal(authHref('/Login'),main+'/Login?dealer_id=amb1&ref=ABC');
  captureReferral();
  location.href=node+'/About';
  assert.equal(authHref('/Signup?role=builder'),main+'/Signup?role=builder&dealer_id=amb1&ref=ABC');
  assert.equal(merchantEntryUrl(null,signupReferral()),main+'/Signup?role=merchant_owner&dealer_id=amb1&ref=ABC');
  assert.equal(authHref('/Signup?role=ambassador&ref=NEW'),main+'/Signup?role=ambassador&ref=NEW');
  location.href=node+'/PayInvoice?code=private';
  const login=authHref('/Login');
  assert.equal(login,main+'/Login?dealer_id=amb1&ref=ABC');
  sessionStorage.removeItem('opentill.signup.referral.v1');
  location.href=login;
  captureReferral();
  location.href=main+'/Signup';
  assert.deepEqual(signupReferral(),{dealer_id:'amb1',referral_code:'ABC'});
});

test('invitation secrets stay in fragments and deep links keep only local destinations and public parameters',t=>{
  const {location}=browser(t,node+'/Login');
  assert.equal(authHref('/Login?token=invite123&access_token=private'),main+'/Login#invite=invite123');
  assert.equal(authHref('/WalletLoginPage?dealer_id=amb#invite=secret'),main+'/WalletLoginPage?dealer_id=amb#invite=secret');
  assert.equal(authHref('/Login?invite=old#invite=current'),main+'/Login#invite=current');
  assert.equal(authHref('/CustomerPortal?wallet=restore&address=public'),main+'/CustomerPortal?wallet=restore&address=public');
  assert.equal(walletRestoreUrl(node,'public'),main+'/SMPFWalletOnboarding?restore=1&address=public');
  const resume = new URL(authHref('/PinLogin?next='+encodeURIComponent('/POS?station_id=2&merchant_id=abc&pin=private')));
  assert.equal(resume.searchParams.get('next'),'/POS?station_id=2&merchant_id=abc');
  for(const unsafe of ['//outside.test','https://example.invalid','javascript:alert(1)','/%2f%2foutside.test','/api/private']) {
    assert.equal(authHref('/Login?returnTo='+encodeURIComponent(unsafe)),main+'/Login');
  }
  location.href=node+'/DealerDashboard?miningRoute=test-route&access_token=hidden';
  assert.equal(walletEntryTarget(),main+'/DealerDashboard?miningRoute=test-route');
});

test('off-main API calls redirect before any wallet request or signing and leave old storage intact',async t=>{
  const {calls,redirects,localStorage}=browser(t,node+'/Home');
  let signs=0;
  await assert.rejects(openTILL.auth.authenticateWallet({address:'wallet',signMessage:()=>{signs++;}}),/main.opentill.io/);
  await assert.rejects(openTILL.auth.createWalletChallenge({address:'wallet',purpose:'signup'}),/main.opentill.io/);
  await assert.rejects(openTILL.auth.verifyWalletChallenge({nonce:'secret',address:'wallet',signature:[1]}),/main.opentill.io/);
  await assert.rejects(openTILL.auth.createWalletChallenge({address:'wallet',purpose:'activate',invitation:'invite123'}),/main.opentill.io/);
  openTILL.auth.redirectToLogin(node+'/POS?merchant_id=abc&token=secret');
  assert.deepEqual(redirects,[main+'/Login',main+'/Signup',main+'/Login',main+'/Login#invite=invite123',
    main+'/Login?returnTo='+encodeURIComponent('/POS?merchant_id=abc')]);
  assert.equal(calls.length,0);
  assert.equal(signs,0);
  assert.equal(localStorage.getItem('opentill_access_token'),'existing-session');
});

test('main, native WebView and local development keep normal same-origin sign-in and token handling',async t=>{
  const {location,calls,redirects,localStorage}=browser(t,main+'/Login');
  for(const origin of [main,'http://localhost:5173','http://127.0.0.1:5173','https://opentill.io.example.invalid']) {
    location.href=origin+'/Login';
    assert.equal(mainAuthTarget('/Login'),null);
    assert.equal(authHref('/Signup?role=customer'),'/Signup?role=customer');
    assert.equal(walletEntryTarget(),null);
    const result=await openTILL.auth.verifyWalletChallenge({nonce:'mock',address:'wallet',signature:[1]});
    assert.equal(result.token,'main-session');
    assert.equal(localStorage.getItem('opentill_access_token'),'main-session');
    assert.equal(calls.at(-1).path,'/api/wallet/verify');
  }
  assert.equal(redirects.length,0);
  assert.equal(calls.length,4);
});
