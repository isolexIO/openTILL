// Display-only estimates. The payment server independently prices a sale,
// checks card eligibility and authorizes any adjustment.
export const ENGINE_VERSION = '2026.12.14.verified-cost';

export const PROGRAM = {
  STANDARD: 'standard',
  DUAL_PRICING: 'dual_pricing',
  SURCHARGE: 'surcharge',
};

export const FUNDING = {
  CREDIT: 'credit',
  DEBIT: 'debit',
  REGULATED_DEBIT: 'regulated_debit',
  UNREGULATED_DEBIT: 'unregulated_debit',
  PREPAID: 'prepaid',
  COMMERCIAL_CREDIT: 'commercial_credit',
  CONSUMER_CREDIT: 'consumer_credit',
  GIFT: 'gift',
  EBT: 'ebt',
  ACH: 'ach',
  UNKNOWN: 'unknown',
};

// Only confirmed credit funding types are ever surcharge-eligible.
// Debit, regulated debit, prepaid, gift, EBT, ACH, and unknown are NEVER surcharged.
const SURCHARGEABLE_FUNDING = new Set([
  FUNDING.CREDIT,
  FUNDING.COMMERCIAL_CREDIT,
  FUNDING.CONSUMER_CREDIT,
]);

// ---- money helpers (integer minor units) ----
export const toCents = (dollars) => Math.round((Number(dollars) || 0) * 100);
export const toDollars = (cents) => (cents || 0) / 100;
export const fmt = (cents) => ((cents || 0) / 100).toFixed(2);

// Limits are expressed as percentages with up to two decimal places.
// Convert to integer basis points before flooring to the last whole cent.
export function floorPercent(cents, percent) {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 99_999_999 ||
      !Number.isFinite(percent) || percent < 0 || percent > 100) return 0;
  const [whole, fraction = ''] = String(percent).split('.');
  if (fraction.length > 2 || String(percent).includes('e')) return 0;
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Math.floor(cents * bps / 10000);
}

export function applyCaps(requestedCents, caps) {
  const requested = Number.isSafeInteger(requestedCents) && requestedCents > 0 ? requestedCents : 0;
  let allowedCents = requested;
  let limitingRule = null;
  for (const [name, limit] of Object.entries(caps || {})) {
    const cap = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 0;
    if (cap < allowedCents) {
      allowedCents = cap;
      limitingRule = name;
    }
  }
  return {allowedCents, limitingRule, absorbedCents: requested - allowedCents};
}

export function evaluateRule(rule, now = Date.now()) {
  if (!rule || typeof rule !== 'object') return {allowed: false, reason: 'no_compliance_rule'};
  if (rule.status !== 'active') return {allowed: false, reason: 'rule_not_active'};
  if (rule.legal_review_status !== 'approved') return {allowed: false, reason: 'rule_not_approved'};
  if (rule.effective_date && !(Date.parse(rule.effective_date) <= now)) {
    return {allowed: false, reason: 'rule_not_yet_effective'};
  }
  if (rule.expiration_date && !(Date.parse(rule.expiration_date) > now)) {
    return {allowed: false, reason: 'rule_expired'};
  }
  return {allowed: true, reason: null};
}

// subtotalCents is the discounted merchandise amount. verifiedCostCents must
// already be the eligible cost for this base, never tax, tip or fee-on-fee.
function preview(program, {
  subtotalCents, taxCents = 0, tipCents = 0, verifiedCostCents, cardFundingType, rule, caps,
}) {
  const cash = subtotalCents + taxCents + tipCents;
  const base = {
    program, allowed: false, cashPriceCents: cash, cardPriceCents: cash,
    adjustmentCents: 0, processingFeeCents: 0, merchantNetCents: cash,
    merchantAbsorbedCents: 0, limitingRule: null, pendingAdjustmentCents: 0,
    calcVersion: ENGINE_VERSION,
  };
  const reject = failClosedReason => ({...base, failClosedReason});
  if (!SURCHARGEABLE_FUNDING.has(cardFundingType)) {
    return reject(!cardFundingType || cardFundingType === FUNDING.UNKNOWN ?
      'unknown_funding_type' : 'non_credit_funding_type');
  }
  if (![subtotalCents, taxCents, tipCents, cash].every(n => Number.isSafeInteger(n) && n >= 0) ||
      subtotalCents === 0 || cash > 99_999_999) return reject('invalid_price');
  if (!Number.isSafeInteger(verifiedCostCents) || verifiedCostCents < 0 || verifiedCostCents > 99_999_999) {
    return reject('unverified_cost');
  }
  const review = evaluateRule(rule);
  if (!review.allowed) return reject(review.reason);
  const status = program === PROGRAM.DUAL_PRICING ? rule.dual_pricing_status : rule.surcharge_status;
  if (status !== 'allowed') return reject('adjustment_not_permitted');

  const {allowedCents, limitingRule, absorbedCents} = applyCaps(verifiedCostCents, {
    ...Object.fromEntries(Object.entries(caps || {}).map(([key, value]) => ['custom.' + key, value])),
    program: floorPercent(subtotalCents, 3),
    state: floorPercent(subtotalCents, rule.maximum_state_pct),
    network: floorPercent(subtotalCents, rule.maximum_network_pct),
    acquirer: floorPercent(subtotalCents, rule.maximum_acquirer_pct),
    processor: floorPercent(subtotalCents, rule.maximum_processor_pct),
  });
  return {
    ...base, allowed: allowedCents > 0, failClosedReason: allowedCents ? null : 'no_eligible_adjustment',
    cardPriceCents: cash + allowedCents, adjustmentCents: allowedCents,
    processingFeeCents: verifiedCostCents, merchantNetCents: cash - absorbedCents,
    merchantAbsorbedCents: absorbedCents, limitingRule,
  };
}

export const computeDualPricing = options => preview(PROGRAM.DUAL_PRICING, options);
export const computeCreditSurcharge = options => preview(PROGRAM.SURCHARGE, options);
