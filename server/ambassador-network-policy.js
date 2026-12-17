import {createHash} from 'node:crypto';

export const networkSourceKinds = new Set(['platform_commission','chip_commission', 'north_residual', 'north_bonus', 'card_residual', 'card_bonus']);
export const networkSourceStatuses = new Set(['reviewed', 'usdc_prepared', 'usdc_submitted', 'usdc_paid', 'transferred']);
export const networkFields = ['parent_ambassador_id', 'referred_by_ambassador_id', 'sub_ambassador_terms_version', 'allow_sub_ambassadors', 'referral_commission_percent', 'network_commission_percent', 'network_autopay_enabled'];
const problem = message => Object.assign(new Error(message), {status:400});

export function decimalUnits(value, places, max, label) {
  const input = String(value ?? '');
  if (!new RegExp(`^(0|[1-9]\\d*)(\\.\\d{1,${places}})?$`).test(input)) throw problem(`${label} requires a non-negative decimal with at most ${places} decimal places`);
  const [whole, fraction=''] = input.split('.');
  const units = BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, '0'));
  if (units > BigInt(max)) throw problem(`${label} exceeds the allowed maximum`);
  return Number(units);
}

export function normalizeNetworkTerms(body) {
  for (const key of ['allow_sub_ambassadors', 'enabled', 'autopay_enabled']) if (typeof body[key] !== 'boolean') throw problem(`${key} must be true or false`);
  const commission_bps = decimalUnits(body.commission_percent, 2, 10000, 'Commission percentage');
  const signup_bonus_cents = decimalUnits(body.signup_bonus_usd, 2, 100000000, 'Referral bonus');
  const agreement_reference = String(body.agreement_reference || '').trim();
  if (agreement_reference.length > 200 || /[\x00-\x1f]/.test(agreement_reference)) throw problem('Use an agreement reference of at most 200 characters, without sensitive information');
  if (body.enabled && (!agreement_reference || (!commission_bps && !signup_bonus_cents))) throw problem('Enabled compensation requires an agreement reference and a nonzero commission or referral bonus');
  if (body.autopay_enabled && !body.enabled) throw problem('Enable agreed compensation before automatic payments');
  if (!Number.isSafeInteger(body.expected_version) || body.expected_version < 0) throw problem('A current terms version is required');
  return {allow_sub_ambassadors:body.allow_sub_ambassadors, enabled:body.enabled, autopay_enabled:body.autopay_enabled, commission_bps, signup_bonus_cents, agreement_reference};
}

export function publicNetworkTerms(row) {
  return {ambassador_id:row?.ambassador_id || null, allow_sub_ambassadors:Boolean(row?.allow_sub_ambassadors), enabled:Boolean(row?.enabled), autopay_enabled:Boolean(row?.autopay_enabled), commission_percent:((row?.commission_bps || 0)/100).toFixed(2), signup_bonus_usd:((Number(row?.signup_bonus_cents) || 0)/100).toFixed(2), version:Number(row?.version || 0), agreement_reference:row?.agreement_reference || '', effective_at:row?.effective_at || null, basis:'direct_sub_ambassador_verified_earnings', expense_model:'additional_platform_expense', bonus_qualification:'first_verified_funded_earnings', currency:'USDC'};
}

export function activeNetworkMember(record, user) {
  return !!record && !record.is_demo && !record.demo_session_id && !record.is_deleted && ['active','approved'].includes(String(record.status || '').toLowerCase()) && !!user && user.status === 'active' && ['ambassador','dealer_admin'].includes(user.role) && !user.profile?.is_demo && !user.profile?.demo_session_id && record.user_id === user.id;
}

export function networkAwards({source, parentId, childId, terms, firstEarning=false}) {
  if (!source || !networkSourceKinds.has(source.kind) || !networkSourceStatuses.has(source.status) || !source.reviewed_by || !source.funding_reference || source.currency !== 'usd') return [];
  if (!parentId || !childId || parentId === childId || !terms?.enabled || terms.ambassador_id !== parentId) return [];
  if (!/^\d+$/.test(String(source.amount_cents)) || BigInt(source.amount_cents) <= 0n || BigInt(source.amount_cents) > 100000000n) return [];
  if (!Number.isInteger(Number(terms.commission_bps)) || Number(terms.commission_bps)<0 || Number(terms.commission_bps)>10000) throw problem('Invalid stored commission terms');
  const commission = BigInt(source.amount_cents) * BigInt(terms.commission_bps) / 10000n;
  const bonus = firstEarning ? BigInt(terms.signup_bonus_cents || 0) : 0n;
  if (bonus < 0n || bonus > 100000000n) throw problem('Invalid stored referral bonus');
  const result=[];
  for (const [kind, amount] of [['sub_ambassador_commission',commission], ['sub_ambassador_bonus',bonus]]) {
    if (!amount) continue;
    const key = kind === 'sub_ambassador_bonus' ? `${kind}|${childId}` : `${kind}|${parentId}|${source.id}`;
    result.push({kind, amount_cents:Number(amount), award_key:createHash('sha256').update(key).digest('hex'), source_amount_cents:Number(source.amount_cents), commission_bps:kind === 'sub_ambassador_commission' ? Number(terms.commission_bps) : null, terms_version:Number(terms.version)});
  }
  return result;
}

export function assertNetworkFieldsUnchanged(before, after) {
  for (const key of networkFields) if (JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after?.[key] ?? null)) throw Object.assign(new Error('Use the dedicated sub-ambassador settings and verified referral workflow'), {status:403});
}
