import { cleanCode } from './referralEntry.js';

const MAIN_SITE = 'https://main.opentill.io';
const PLATFORM_HOSTS = new Set(['main.opentill.io', 'node1.opentill.io', 'opentill.io', 'www.opentill.io']);
const REFERRAL_KEYS = ['dealer_id', 'dealerid', 'dealer', 'ref', 'referral', 'code', 'referral_code'];

// Public brochure links return to the platform, with referral context carried
// in the URL because browser storage is not shared between platform hosts.
export function brochureSiteUrl(value = '/', referral = {}) {
  let target;
  try { target = new URL(typeof value === 'string' && value.trim() ? value.trim() : '/', MAIN_SITE); }
  catch { target = new URL('/', MAIN_SITE); }

  if (target.username || target.password || !['https:', 'http:'].includes(target.protocol)) {
    target = new URL('/', MAIN_SITE);
  } else if (PLATFORM_HOSTS.has(target.hostname)) {
    target.protocol = 'https:';
    target.hostname = 'main.opentill.io';
    target.port = '';
  } else if (target.protocol !== 'https:') {
    target = new URL('/', MAIN_SITE);
  }

  const dealer = cleanCode(referral?.dealer_id);
  const code = cleanCode(referral?.referral_code);
  if (dealer || code) {
    for (const key of REFERRAL_KEYS) target.searchParams.delete(key);
    if (dealer) target.searchParams.set('dealer_id', dealer);
    if (code) target.searchParams.set('ref', code);
  }
  return target.href;
}
