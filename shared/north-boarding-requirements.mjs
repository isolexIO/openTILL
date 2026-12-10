const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (code, message) => Object.assign(new Error(message), {code});

function realDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

// Compare decimal values rather than binary floating-point sums. North requires
// exactly 100, but does not specify a two-decimal precision restriction.
function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  return {digits: BigInt(whole + fraction), scale: fraction.length - Number(exponent)};
}
export function boardingPercentagesTotal100(oneTime, recurring) {
  if (![oneTime, recurring].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100)) return false;
  const a = decimal(oneTime), b = decimal(recurring), scale = Math.max(0, a.scale, b.scale);
  return a.digits * 10n ** BigInt(scale - a.scale) + b.digits * 10n ** BigInt(scale - b.scale) === 100n * 10n ** BigInt(scale);
}

export function normalizeBoardingBusiness(value, {today = new Date().toISOString().slice(0, 10)} = {}) {
  if (!record(value) || !realDate(today) || !realDate(value.businessSince) || value.businessSince > today) {
    throw invalid('NORTH_BOARDING_BUSINESS_DATE', 'Enter the business established date as YYYY-MM-DD. It must be a real date that is not in the future.');
  }
  const billing = value.billingModelDistribution;
  if (!record(billing) || !boardingPercentagesTotal100(billing.oneTimePercentage, billing.recurringPercentage)) {
    throw invalid('NORTH_BOARDING_BILLING_DISTRIBUTION', 'Enter one-time and recurring billing percentages between 0 and 100 that total exactly 100.');
  }
  if (typeof value.hasCreditCardProcessingHistory !== 'boolean') {
    throw invalid('NORTH_BOARDING_PROCESSING_HISTORY', 'Choose whether your business has previously processed credit cards.');
  }
  return {businessSince: value.businessSince, billingModelDistribution: {oneTimePercentage: billing.oneTimePercentage, recurringPercentage: billing.recurringPercentage}, hasCreditCardProcessingHistory: value.hasCreditCardProcessingHistory};
}

export function validateBoardingEdgeProgram({isFlatRatePricing, equipment, edgeProgramFee} = {}) {
  if (typeof isFlatRatePricing !== 'boolean' || !Array.isArray(equipment) || equipment.length > 500 || equipment.some(item => !record(item) || typeof item.isTerminal !== 'boolean' || typeof item.isEdgeProgramEnabled !== 'boolean' || (item.isTerminal && typeof item.isCashDiscountProgramEnabled !== 'boolean'))) {
    throw invalid('NORTH_BOARDING_PRICING_UNVERIFIED', 'North must confirm the effective pricing and equipment settings before this application can be submitted.');
  }
  const required = isFlatRatePricing && equipment.some(item => item.isEdgeProgramEnabled) && equipment.some(item => item.isTerminal && item.isCashDiscountProgramEnabled);
  if (required && (typeof edgeProgramFee !== 'number' || edgeProgramFee !== 9.95)) {
    throw invalid('NORTH_BOARDING_EDGE_FEE', 'North requires the Edge program fee to be $9.95 for this pricing and equipment combination. Ask your administrator to review the North application.');
  }
  return {required};
}
