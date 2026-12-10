const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');

export async function networkRequest(path, body, method = body === undefined ? 'GET' : 'POST') {
  const token = typeof window === 'undefined' ? null : window.localStorage.getItem('opentill_access_token') || window.localStorage.getItem('dealerToken');
  const response = await fetch(API_BASE + path, {
    method,
    cache: 'no-store',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success === false) throw Object.assign(new Error(result.error || `Unable to load network settings (${response.status})`), { status: response.status });
  return result;
}

export const networkAPI = {
  admin: () => networkRequest('/api/ambassador-network/admin'),
  status: () => networkRequest('/api/ambassador-network/status'),
  saveTerms: body => networkRequest('/api/ambassador-network/terms', body),
  batch: () => networkRequest('/api/ambassador-network/batch', { limit: 100 }),
  autopay: () => networkRequest('/api/referral-autopay/admin'),
  saveAutopay: body => networkRequest('/api/referral-autopay/admin', body, 'PUT'),
  authorize: body => networkRequest('/api/referral-autopay/authorize', body),
  submitAuthorization: body => networkRequest('/api/referral-autopay/authorize/submit', body),
  authorization: id => networkRequest('/api/referral-autopay/authorize/' + encodeURIComponent(id)),
  run: () => networkRequest('/api/referral-autopay/run', {}),
};

export function networkTermsForm(terms = {}) {
  return {
    allow_sub_ambassadors: terms.allow_sub_ambassadors === true || terms.allow_sub_ambassadors === 1,
    enabled: terms.enabled === true || terms.enabled === 1,
    commission_percent: terms.commission_percent ?? (Number(terms.commission_bps || 0) / 100).toFixed(2),
    signup_bonus_usd: terms.signup_bonus_usd ?? (Number(terms.signup_bonus_cents || 0) / 100).toFixed(2),
    autopay_enabled: terms.autopay_enabled === true || terms.autopay_enabled === 1,
    agreement_reference: terms.agreement_reference || '',
    expected_version: Number(terms.version || 0),
  };
}

function hundredths(value, label, maximum) {
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(String(value))) throw Error(`${label} must be a non-negative amount with at most two decimal places.`);
  const [whole, fraction = ''] = String(value).split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (amount > maximum) throw Error(`${label} exceeds the allowed maximum.`);
  return amount;
}

export function networkTermsRequest(ambassadorId, form) {
  if (typeof ambassadorId !== 'string' || !ambassadorId || !form || !Number.isSafeInteger(form.expected_version) || form.expected_version < 0) throw Error('Refresh and choose an ambassador before saving.');
  const commission = hundredths(form.commission_percent, 'Commission percentage', 10000n);
  const bonus = hundredths(form.signup_bonus_usd, 'Referral bonus', 100000000n);
  for (const key of ['allow_sub_ambassadors', 'enabled', 'autopay_enabled']) if (typeof form[key] !== 'boolean') throw Error('Refresh the network settings before saving.');
  const agreement = String(form.agreement_reference || '').trim();
  if (agreement.length > 200 || /[\x00-\x1f]/.test(agreement)) throw Error('Use an agreement reference of at most 200 characters.');
  if (form.enabled && (!agreement || (commission === 0n && bonus === 0n))) throw Error('Enabled commissions need an agreement reference and a positive commission or referral bonus.');
  if (form.autopay_enabled && !form.enabled) throw Error('Enable the agreed commission terms before allowing automatic payment.');
  return { ambassador_id: ambassadorId, ...form, agreement_reference: agreement };
}

export function usdcAmount(cents) {
  if (!/^\d+$/.test(String(cents ?? ''))) return '—';
  const n = BigInt(cents);
  return `${(n / 100n).toLocaleString('en-US')}.${String(n % 100n).padStart(2, '0')} USDC`;
}

export function networkAwardStatus(award) {
  return String(award.payout_status || award.status || 'queued').replaceAll('_', ' ');
}

export function networkBatchStatus(batch) {
  const total = Number(batch.awards_count || 0), paid = Number(batch.paid_count || 0), review = Number(batch.review_count || 0);
  if (review > 0) return `${review} need review · ${paid}/${total} paid`;
  if (total > 0 && paid >= total) return `Paid · ${paid}/${total}`;
  if (paid > 0) return `Partly paid · ${paid}/${total}`;
  return String(batch.status || 'queued').replaceAll('_', ' ');
}
