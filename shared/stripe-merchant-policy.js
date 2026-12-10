const failure = (message, status=409) => Object.assign(new Error(message), {status});
// Stripe's server-driven integration supports these physical internet readers.
// Mobile SDK/Bluetooth readers and simulated readers cannot settle live POS orders.
// Source: https://docs.stripe.com/terminal/payments/setup-integration?terminal-sdk-platform=server-driven
export const STRIPE_INTERNET_READERS = Object.freeze({
  bbpos_wisepos_e:'BBPOS WisePOS E',
  stripe_s700:'Stripe Reader S700',
  stripe_s710:'Stripe Reader S710',
  stripe_t600:'Stripe Reader T600',
});
export function stripeInternetReaderSupported(reader) {
  return Object.hasOwn(STRIPE_INTERNET_READERS,String(reader?.device_type||''));
}
export function stripeInternetReaderName(reader) {
  return STRIPE_INTERNET_READERS[reader?.device_type] || String(reader?.device_type||'Unknown reader');
}
export function stripeInternetReaderReady(reader, location) {
  return !!location && reader?.location===location && reader?.status==='online' && stripeInternetReaderSupported(reader);
}
export function stripeMerchantCountry(merchant) {
  const raw=String(merchant?.country || merchant?.business_country || merchant?.address?.country || merchant?.settings?.country || '').trim().toUpperCase();
  const aliases={'UNITED STATES':'US','UNITED STATES OF AMERICA':'US',USA:'US','UNITED KINGDOM':'GB',UK:'GB',CANADA:'CA',AUSTRALIA:'AU'};
  const country=aliases[raw]||raw;
  return /^[A-Z]{2}$/.test(country)?country:null;
}
// Historical export name retained for existing imports; US merchants are eligible
// under the same provider-account, country and merchant-activation requirements.
export function assertInternationalStripeMerchant(merchant, account=null) {
  if(!merchant||merchant.status!=='active'||merchant.is_demo===true||merchant.demo_session_id)throw failure('An active non-demo merchant is required');
  const country=stripeMerchantCountry(merchant);
  if(!country)throw failure('Set the merchant’s legal business country before connecting Stripe');
  if(account && String(account.country||'').toUpperCase()!==country)throw failure('Stripe account country does not match the merchant’s legal business country');
  if(account?.metadata?.opentill_id && account.metadata.opentill_id!==merchant.id)throw failure('Stripe account belongs to a different merchant',403);
  return country;
}
export function stripeCurrency(merchant, account) {
  const currency=String(merchant?.currency || merchant?.settings?.currency || '').toLowerCase();
  if(!/^[a-z]{3}$/.test(currency))throw failure('Confirm the currency of existing catalog prices in merchant settings before taking payments');
  if(!SUPPORTED_MERCHANT_CURRENCIES.includes(currency.toUpperCase()))throw failure('This catalog currency is not supported by the current Stripe integration');
  // The existing catalog prices use two decimal places; other exponents need a
  // separate catalog/pricing migration rather than silently changing amounts.
  if(['bif','clp','djf','gnf','jpy','kmf','krw','mga','pyg','rwf','ugx','vnd','vuv','xaf','xof','xpf','bhd','jod','kwd','omr','tnd'].includes(currency))throw failure('This merchant currency needs a supported catalog precision setup before Stripe payments');
  return currency;
}
export function stripeAmount(value) {
  const amount=Number(value);
  if(!Number.isFinite(amount)||amount<=0||amount>999999.99||Math.abs(amount*100-Math.round(amount*100))>1e-5)throw failure('Invalid payment amount');
  return Math.round(amount*100);
}
export function assertStripeAccountReady(merchant,account) {
  assertInternationalStripeMerchant(merchant,account);
  if(!/^acct_[A-Za-z0-9]+$/.test(account?.id||'')||account.charges_enabled!==true||account.details_submitted!==true||account.capabilities?.card_payments!=='active'||account.requirements?.disabled_reason)throw failure('Complete Stripe verification and activate card payments before charging');
  return stripeCurrency(merchant,account);
}
export function assertStripePaymentReceipt(payment,attempt) {
  if(payment?.id!==attempt.payment_intent_id||payment.status!=='succeeded'||payment.currency!==attempt.currency||payment.amount!==Number(attempt.amount_cents)||payment.amount_received!==Number(attempt.amount_cents)||payment.metadata?.opentill_payment_id!==attempt.id||payment.metadata?.merchant_id!==attempt.merchant_id||payment.metadata?.target_id!==attempt.target_id||payment.livemode!==(attempt.environment==='live'))throw failure('Stripe payment does not match the saved merchant, currency and amount');
  return true;
}
import {SUPPORTED_MERCHANT_CURRENCIES} from './currency.js';
