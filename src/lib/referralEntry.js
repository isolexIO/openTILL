const storageKey = 'opentill.signup.referral.v1';
export function cleanCode(value) {
  const code = typeof value === 'string' ? value.trim() : '';
  return code && code.length<=100 && !/[\x00-\x1f\x7f]/.test(code) && !/^(undefined|null|nan|\[object object\])$/i.test(code) ? code : '';
}
export function dealerLink(path, value) {
  const code = cleanCode(value);
  if (!code) return '';
  const url = new URL(path,window.location.origin);
  if (/^\/merchantonboarding\/?$/i.test(url.pathname)) url.pathname = '/Home';
  url.searchParams.set('dealer_id',code);
  return url.href;
}
export function referralHomeUrl(referral = {}) {
  const params = new URLSearchParams();
  const dealer = cleanCode(referral?.dealer_id), code = cleanCode(referral?.referral_code);
  if (dealer) params.set('dealer_id', dealer);
  if (code) params.set('ref', code);
  return '/Home' + (params.size ? '?' + params.toString() : '');
}
export function clearReferral() {
  try { sessionStorage.removeItem(storageKey); } catch {}
}
export function removeSignupReferral(registration) {
  clearReferral();
  const url=new URL(window.location.href);
  for(const key of ['dealer_id','dealerid','dealer','ref','referral','code','referral_code'])url.searchParams.delete(key);
  history.replaceState(history.state,'',url);
  return {...registration,dealer_id:'',referral_code:''};
}
export function isReferralSignupError(error) {
  if(![400,409].includes(error?.status))return false;
  const code=error?.data?.code||error?.code;
  return ['SUB_AMBASSADORS_DISABLED','REFERRER_INACTIVE','SELF_REFERRAL','REFERRAL_CYCLE','REFERRAL_CONFLICT'].includes(code)
    || /referral|referring ambassador|recruit sub-ambassadors/i.test(error?.message||'');
}
export function entryReferral() {
  const q = new URLSearchParams(window.location.search);
  const first = names => names.map(n=>cleanCode(q.get(n))).find(Boolean) || '';
  const dealer_id=first(['dealer_id','dealerid','dealer']), referral_code=first(['ref','referral','code','referral_code']);
  if (dealer_id || referral_code) return {dealer_id,referral_code};
  return null;
}
export function signupReferral() {
  return entryReferral() || savedReferral();
}
export function savedReferral() {
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey));
    const dealer_id=cleanCode(saved?.dealer_id),referral_code=cleanCode(saved?.referral_code);
    return dealer_id||referral_code?{dealer_id,referral_code}:{};
  } catch {return {};}
}
export function captureReferral() {
  const publicPage = /^\/(|home|signup|walletsignup|merchantonboarding|dealerlanding|dealeronboarding|builders|brochure|brochurefeature|about|community|deviceshop|customerportal|blog|userguide|contact|marketplace|builderdocs|opentillpayments|ducdispenser|industrydemo|posdemo|ambassadortraining|chipdetail|license|copyright|index\.html|privacyPolicy|termsofservice|support)\/?$/i;
  const featurePage = /^\/(features\/[^/]+|brochure\/feature\/[^/]+)\/?$/i;
  const loginPage = /^\/(login|walletloginpage|emaillogin|dealerlogin|pinlogin|magiclogin)\/?$/i;
  if (!publicPage.test(location.pathname) && !featurePage.test(location.pathname) &&
      !(loginPage.test(location.pathname) && /[?&](dealer_id|dealerid|dealer|ref|referral|referral_code)=/i.test(location.search))) return;
  const entry=entryReferral();
  const keys=['dealer_id','dealerid','dealer','ref','referral','code','referral_code'];
  const url=new URL(location.href);
  let changed=false;
  for(const key of keys) if(url.searchParams.has(key)&&!cleanCode(url.searchParams.get(key))){url.searchParams.delete(key);changed=true;}
  if(changed && !entry)clearReferral();
  if(!entry && /^\/(signup|merchantonboarding)\/?$/i.test(url.pathname)){
    const saved=signupReferral();
    if(saved.dealer_id){url.searchParams.set('dealer_id',saved.dealer_id);changed=true;}
    if(saved.referral_code){url.searchParams.set('ref',saved.referral_code);changed=true;}
  }
  if(changed) history.replaceState(history.state,'',url);
  if(entry){try {sessionStorage.setItem(storageKey,JSON.stringify(entry));} catch {}}
}
