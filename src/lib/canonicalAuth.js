import {cleanCode, savedReferral, signupReferral} from './referralEntry.js';

const MAIN = 'https://main.opentill.io';
const authPath = /^\/(?:flocklogin|flockdashboard|login|signup|walletloginpage|walletsignup|emaillogin|pinlogin|dealerlogin|magiclogin|resetpassword|dealeronboarding|builderonboarding|merchantonboarding|customerportal|smpfwalletonboarding|activate|invitation|register|signin)\/?$/i;
const referralNames = ['dealer_id','dealerid','dealer','ref','referral','referral_code','code'];
const deepLinks = new Set(['role','wallet','restore','address','merchant_id','station_id','miningRoute','linkEvm','tab','flock_entry','flock']);
const returnKeys = new Set(['returnTo','from_url','next']);
const platform = url => /^https?:$/.test(url.protocol) && /(^|\.)opentill\.io$/i.test(url.hostname) &&
  !url.username && !url.password;

function alternate(location) {
  try { return location.origin !== MAIN && platform(new URL(location.origin)); }
  catch { return false; }
}
export const authOrigin = origin => alternate({origin}) ? MAIN : origin;

// Forward only local destinations. Never carry signed requests, payment tokens,
// PINs or third-party callback URLs through a login link.
function returnPath(value, origin) {
  if (!value || value.length > 2048 || /^[\\/]{2}|[\\\x00-\x1f]/.test(value)) return null;
  let url;
  try { url = new URL(value, origin); } catch { return null; }
  if (![origin, MAIN].includes(url.origin) || !platform(url) || /^\/(?:\/|api(?:\/|$))|%2f|%5c/i.test(url.pathname)) return null;
  const params = new URLSearchParams();
  for (const [key, val] of url.searchParams) {
    if (deepLinks.has(key) || (key==='ctx' && /^\/OAuthConsent\/?$/i.test(url.pathname))) params.set(key, val);
  }
  return url.pathname + (params.size ? '?' + params : '');
}

// Return null on main, localhost and unrelated hosts. The output host is
// constant, regardless of any node number, hostname or return path in the URL.
export function mainAuthTarget(path, location = globalThis.window?.location) {
  if (!alternate(location)) return null;
  let source;
  try { source = new URL(path, location.origin); } catch { return null; }
  if (!platform(source)) return null;
  const params = source.searchParams;
  const mining = /^\/dealerdashboard\/?$/i.test(source.pathname) && params.has('miningRoute');
  const fragment = new URLSearchParams(source.hash.slice(1));
  const inviteLink = fragment.has('invite') || params.has('invite');
  if (!authPath.test(source.pathname) && !mining && !inviteLink) return null;
  const target = new URL(MAIN);
  target.pathname = (/^\/(?:signin|activate|invitation)\/?$/i.test(source.pathname) || (!authPath.test(source.pathname) && inviteLink)) ? '/Login'
    : /^\/(?:walletSignup|register)\/?$/i.test(source.pathname) ? '/Signup' : source.pathname;
  for (const [key, value] of params) {
    if (deepLinks.has(key) && value.length <= 200) target.searchParams.set(key, value);
    if (returnKeys.has(key)) {
      const next = returnPath(value, location.origin);
      if (next) target.searchParams.set(key, next);
    }
  }
  // Explicit referrals override saved ones as a pair. Never treat a payment
  // callback's "code" on the previous page as a recruitment code.
  if (referralNames.some(key => params.has(key))) {
    for (const key of referralNames) {
      const value = cleanCode(params.get(key));
      if (value) target.searchParams.set(key, value);
    }
  } else {
    const {dealer_id,referral_code} = /^\/(?:home|dealerlanding|builders|brochure)?\/?$/i.test(location.pathname)
      ? signupReferral() : savedReferral();
    if (dealer_id) target.searchParams.set('dealer_id', dealer_id);
    if (referral_code) target.searchParams.set('ref', referral_code);
  }
  const invitation = fragment.get('invite') || params.get('invite') || params.get('token');
  if (invitation && /^[A-Za-z0-9_-]{1,256}$/.test(invitation)) {
    target.hash = new URLSearchParams({invite: invitation}).toString();
  } else if (/^#[\w-]{1,80}$/.test(source.hash)) target.hash = source.hash;
  return target.href;
}

export const authHref = path => mainAuthTarget(path) || path;

export function walletEntryTarget(purpose = 'login', invitation) {
  const location = globalThis.window?.location;
  if (!alternate(location)) return null;
  const current = mainAuthTarget(location.href);
  if (current) return current;
  if (purpose === 'link') return MAIN + '/Settings?tab=wallet';
  if (purpose === 'clock_in' || purpose === 'clock_out') return MAIN + '/POS';
  const target = new URL(mainAuthTarget(purpose === 'signup' ? '/Signup' : '/Login'));
  if (invitation && /^[A-Za-z0-9_-]{1,256}$/.test(invitation))
    target.hash = new URLSearchParams({invite: invitation}).toString();
  return target.href;
}

export function requireMainWallet(purpose, invitation) {
  const target = walletEntryTarget(purpose, invitation);
  if (!target) return;
  window.location.replace(target);
  throw new Error('Continue sign-in on main.opentill.io.');
}
