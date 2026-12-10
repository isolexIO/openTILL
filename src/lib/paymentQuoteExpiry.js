export function paymentQuoteState(expiresAt, now = Date.now()) {
  const expiry = Date.parse(expiresAt);
  const expired = !Number.isFinite(expiry) || expiry <= now;
  return {expired, secondsLeft:expired ? 0 : Math.ceil((expiry-now)/1000)};
}
export function assertPaymentQuoteOpen(expiresAt, now = Date.now()) {
  if (paymentQuoteState(expiresAt, now).expired) throw new Error('This payment quote expired. Check payment status before requesting another quote.');
}
export function canReplacePaymentQuote({expiresAt, checkedExpired, noPaymentSent}, now = Date.now()) {
  return paymentQuoteState(expiresAt, now).expired && checkedExpired === true && noPaymentSent === true;
}
