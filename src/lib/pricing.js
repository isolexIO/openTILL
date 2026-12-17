// Optional settings preview only. Reader and customer totals come from the
// saved order. Merchant settings can lower a preview, never establish cost.
import {
  PROGRAM, FUNDING, ENGINE_VERSION, toCents, fmt, floorPercent,
  computeDualPricing, computeCreditSurcharge,
} from './feeEngine.js';

export { PROGRAM, FUNDING, ENGINE_VERSION };

// Resolve the merchant's pricing program from their settings.
export function resolveProgram(settings) {
  const ps = settings?.pricing_and_surcharge || {};
  if (ps.enable_dual_pricing !== true) return PROGRAM.STANDARD;
  if (ps.pricing_mode === 'cash_discount') return PROGRAM.DUAL_PRICING;
  return ps.pricing_mode === 'surcharge' ? PROGRAM.SURCHARGE : PROGRAM.STANDARD;
}

function merchantCaps(settings, discountedCents) {
  const ps = settings?.pricing_and_surcharge || {};
  const caps = {};
  if (ps.merchant_cap_pct !== undefined) {
    caps.merchant = floorPercent(discountedCents, ps.merchant_cap_pct);
  }
  if (ps.sync_with_payments === false) {
    caps.custom = floorPercent(discountedCents, ps.cc_surcharge_percent);
  }
  return caps;
}

function labelFor(program, allowed, adjustmentCents) {
  if (!adjustmentCents || adjustmentCents <= 0) return '';
  if (program === PROGRAM.DUAL_PRICING) return 'Card Price Adjustment';
  if (program === PROGRAM.SURCHARGE) return allowed ? 'Credit Card Surcharge' : '';
  return '';
}

function toUI(r) {
  return {
    program: r.program,
    allowed: !!r.allowed,
    failClosedReason: r.failClosedReason ?? null,
    limitingRule: r.limitingRule ?? null,
    cashTotal: fmt(r.cashPriceCents),
    cardTotal: fmt(r.cardPriceCents),
    surchargeAmount: fmt(r.adjustmentCents),
    surchargeLabel: labelFor(r.program, r.allowed, r.adjustmentCents),
    merchantAbsorbed: fmt(r.merchantAbsorbedCents || 0),
    processingFee: fmt(r.processingFeeCents || 0),
    merchantNet: fmt(r.merchantNetCents || 0),
    pendingSurcharge: fmt(r.pendingAdjustmentCents || 0),
    calcVersion: r.calcVersion || ENGINE_VERSION,
  };
}

export function buildPricing({
  settings, rule, verifiedCostCents, cardFundingType = FUNDING.UNKNOWN,
  subtotalDollars, discountDollars = 0, taxDollars = 0, tipDollars = 0,
}) {
  const program = resolveProgram(settings);
  const subtotalCents = Math.max(0, toCents(subtotalDollars) - toCents(discountDollars));
  const taxCents = toCents(taxDollars);
  const tipCents = toCents(tipDollars);
  const baseCents = subtotalCents + taxCents;

  if (program !== PROGRAM.STANDARD) {
    const valid = [subtotalDollars, discountDollars, taxDollars, tipDollars]
      .every(value => Number.isFinite(value) && value >= 0 && Math.abs(value * 100 - toCents(value)) < 1e-7);
    const compute = program === PROGRAM.DUAL_PRICING ? computeDualPricing : computeCreditSurcharge;
    return toUI(compute({
      subtotalCents, taxCents, tipCents, cardFundingType, rule,
      verifiedCostCents: valid ? verifiedCostCents : undefined,
      caps: merchantCaps(settings, subtotalCents),
    }));
  }
  // Standard pricing — same price for every payment method.
  return toUI({
    program: PROGRAM.STANDARD,
    allowed: true,
    failClosedReason: null,
    cashPriceCents: baseCents + tipCents,
    cardPriceCents: baseCents + tipCents,
    adjustmentCents: 0,
    processingFeeCents: 0,
    merchantNetCents: baseCents + tipCents,
    merchantAbsorbedCents: 0,
    limitingRule: null,
    pendingAdjustmentCents: 0,
    calcVersion: ENGINE_VERSION,
  });
}