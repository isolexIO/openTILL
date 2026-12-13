import { authDestination } from './authDestination.js';

// A shell marker selects navigation only. The server still verifies the account.
export function isNativeWebShell(userAgent = globalThis.navigator?.userAgent) {
  return /\bSolana\s*Mobile\s*Web\s*Shell\b/i.test(userAgent || '');
}

export function isMobileLaunch(location, userAgent, referrer = globalThis.document?.referrer) {
  if (!isNativeWebShell(userAgent) || location.search || location.hash) return false;
  if (location.key && location.key !== 'default') return false;
  if (/^\/login\/?$/i.test(location.pathname)) return true;
  // Builds through 1.0.0.4 opened /home. Preserve intentional visits from
  // inside the app, including links to the public site and referral pages.
  return /^\/(?:home\/?)?$/i.test(location.pathname) && !referrer;
}

// Only called after AuthProvider completes its fresh account check.
export function mobileLaunchAction(user, authError) {
  if (authError) return { action: 'retry' };
  if (!user) return null;
  if (user.is_impersonating || user.demo_session) return { action: 'preview' };
  const destination = authDestination(user);
  return destination === '/Home' ? null : { action: 'open', destination };
}
