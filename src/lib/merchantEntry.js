import { cleanCode } from './referralEntry.js';
import { authHref } from './canonicalAuth.js';

// One destination for public merchant Get Started buttons.
// A referral never changes the account or merchant attached to a signed-in user.
export function merchantEntryUrl(user, referral = {}) {
  if (user?.role === 'merchant_owner' && !user.is_impersonating) return '/MerchantSetup';
  if (['merchant_owner', 'merchant_admin', 'merchant_manager'].includes(user?.role)) return '/SystemMenu';
  const params = new URLSearchParams({ role: 'merchant_owner' });
  const dealer = cleanCode(referral?.dealer_id);
  const code = cleanCode(referral?.referral_code);
  if (dealer) params.set('dealer_id', dealer);
  if (code) params.set('ref', code);
  return authHref('/Signup?' + params.toString());
}

// Brochure editors may intentionally send visitors to a contact/demo page.
// Normalize only the platform's historical merchant-entry destinations.
export function merchantCtaUrl(user, referral = {}, configuredUrl = '') {
  let target;
  try { target = new URL(configuredUrl || '/', window.location.origin); }
  catch { return merchantEntryUrl(user, referral); }
  if (!['https:', 'http:'].includes(target.protocol)) return merchantEntryUrl(user, referral);
  const platform = target.origin === window.location.origin || ['https://main.opentill.io', 'https://node1.opentill.io'].includes(target.origin);
  if (platform && /^\/(home|merchantonboarding|signup)?\/?$/i.test(target.pathname)) {
    return merchantEntryUrl(user, referral);
  }
  const dealer = cleanCode(referral?.dealer_id), code = cleanCode(referral?.referral_code);
  if (dealer || code) {
    for (const key of ['dealer_id', 'dealerid', 'dealer', 'ref', 'referral', 'code', 'referral_code']) target.searchParams.delete(key);
    if (dealer) target.searchParams.set('dealer_id', dealer);
    if (code) target.searchParams.set('ref', code);
  }
  return target.href;
}
