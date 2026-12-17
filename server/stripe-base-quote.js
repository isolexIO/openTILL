import {fail} from './workflow-store.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => fail(409, 'The openTILL PAY base amount changed. Review the order before charging.', 'STRIPE_BASE_MISMATCH');
const maxCents = 99_999_999;

// Only the server can establish a surcharge. Check nested order_data, payment
// details and line items too, including retries that skip the original quote.
export function assertNoClientSurcharge(input) {
  if (!record(input)) throw invalid();
  const pending = [input];
  while (pending.length) {
    for (const [field, value] of Object.entries(pending.pop())) {
      const key = field.replace(/[_-]/g, '').toLowerCase();
      if (key === 'surchargeamount' && (value === 0 || (typeof value === 'string' && /^0(?:\.0{1,2})?$/.test(value)))) continue;
      if (key === 'surchargelabel' && (value === '' || value === null)) continue;
      if (key.includes('surcharge') || /^(?:(?:credit)?card|processing|convenience|transaction|noncash)(?:fee|adjustment)(?:amount|cents)?$/.test(key)) {
        throw fail(409, 'Remove the unverified card surcharge and refresh the total before charging.', 'STRIPE_UNVERIFIED_SURCHARGE');
      }
      if (value && typeof value === 'object') pending.push(value);
    }
  }
}

// Reject coercions (including booleans), fractional cents and exponent strings.
function cents(value, signed = false) {
  if (typeof value !== 'number' && typeof value !== 'string') throw invalid();
  if (!/^-?\d{1,6}(?:\.\d{1,2})?$/.test(String(value))) throw invalid();
  const amount = Math.round(Number(value) * 100);
  if ((!signed && amount < 0) || Math.abs(amount) > maxCents) throw invalid();
  return amount;
}

// Reconstruct from the stored server quote, never today's catalog. The original
// POS and online price calculators both round aggregate tax once, after discount.
export function assertStripeBase(type, value) {
  assertNoClientSurcharge(value);
  if (type === 'invoice') {
    const amount = cents(value.amount);
    if (!amount || (value.total !== undefined && cents(value.total) !== amount)) throw invalid();
    return amount;
  }
  const online = type === 'online_order';
  if ((!online && type !== 'order') || value.stripe_pricing_verified !== true ||
      !Array.isArray(value.items) || !value.items.length || value.items.length > 100) throw invalid();

  const subtotal = cents(value.subtotal), tax = cents(value.tax_amount);
  const discount = cents(value.discount_amount ?? 0), tip = cents(value.tip_amount ?? 0);
  const delivery = cents(value.delivery_fee ?? 0);
  if (discount > subtotal || (online ? discount || tip || (delivery && value.fulfillment_type !== 'delivery') : delivery)) throw invalid();
  const proportion = subtotal ? (subtotal - discount) / subtotal : 0;
  let lines = 0, rawTax = 0;
  for (const item of value.items) {
    if (!record(item) || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
        !Number.isFinite(item.tax_rate) || item.tax_rate < 0 || item.tax_rate > 1 ||
        !Array.isArray(item.modifiers ?? [])) throw invalid();
    let unit = cents(item.unit_price);
    for (const mod of item.modifiers ?? []) unit += cents(mod?.price_adjustment, true);
    const line = cents(item.item_total);
    if (unit < 0 || Math.round(unit * item.quantity) !== line) throw invalid();
    lines += line;
    // Match the existing calculators' operation order at half-cent boundaries.
    rawTax += (online ? line : Number(item.item_total) * 100 * proportion) * item.tax_rate;
  }
  const total = cents(value.total);
  if (!total || lines !== subtotal || tax !== Math.round(rawTax) ||
      total !== subtotal - discount + tax + tip + delivery) throw invalid();
  return total;
}

// A provider retry may retrieve an existing intent. Check it before dispatching
// to the reader, including the first create response before its ID is persisted.
export function assertReaderIntent(payment, attempt) {
  const saved = attempt?.payment_intent_id;
  const amount = attempt?.amount_cents;
  if (!record(payment) || !record(attempt) || attempt.target_type !== 'order' ||
      typeof payment.id !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(payment.id) ||
      (saved != null && payment.id !== saved) ||
      !['live', 'test'].includes(attempt.environment) || payment.livemode !== (attempt.environment === 'live') ||
      typeof attempt.currency !== 'string' || !/^[a-z]{3}$/.test(attempt.currency) || payment.currency !== attempt.currency ||
      !['number', 'string'].includes(typeof amount) || !/^[1-9]\d{0,7}$/.test(String(amount)) ||
      payment.amount !== Number(amount) ||
      !attempt.id || payment.metadata?.opentill_payment_id !== attempt.id ||
      !attempt.merchant_id || payment.metadata?.merchant_id !== attempt.merchant_id ||
      !attempt.target_id || payment.metadata?.target_id !== attempt.target_id ||
      (payment.account != null && payment.account !== attempt.account_id) ||
      (payment.payment_method_types !== undefined && (!Array.isArray(payment.payment_method_types) ||
        payment.payment_method_types.length !== 1 || payment.payment_method_types[0] !== 'card_present'))) {
    throw fail(409, 'Stripe reader payment does not match the saved order. Reconcile before retrying.', 'STRIPE_INTENT_MISMATCH');
  }
  return true;
}
