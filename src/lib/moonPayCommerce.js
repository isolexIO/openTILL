export const COMMERCE_PROVIDER = 'moonpay_commerce';

export function commerceReady(status) {
  return status?.success === true && status.provider === COMMERCE_PROVIDER
    && status.ready === true && status.environment === 'live'
    && status.currency === 'USD' && status.settlement_currency === 'USDC'
    && status.network === 'solana';
}

// An explicitly chosen processor never silently falls back to another account.
export function merchantCardProvider({commerce, paypalReady = false, northReady = false}) {
  if (commerce?.success !== true) return null;
  const available = {moonpay_commerce: commerceReady(commerce), paypal: paypalReady, north: northReady};
  const preferred = commerce.preferred_card_provider;
  if (preferred) return available[preferred] === true ? preferred : null;
  return paypalReady ? 'paypal' : northReady ? 'north' : null;
}

export function verifiedCommerceCheckout(data, expected) {
  if(data?.success!==true || data.provider!==COMMERCE_PROVIDER || data.environment!=='live'
    || data.currency!=='USD' || data.settlement_currency!=='USDC' || data.network!=='solana'
    || !data.checkout_id || !data.checkout_token || !Number.isFinite(Number(data.amount)) || Number(data.amount)<=0
    || (expected && (data.checkout_id!==expected.checkout_id || data.checkout_token!==expected.checkout_token || (expected.amount!==undefined && Number(data.amount)!==Number(expected.amount))))) {
    throw new Error('The merchant checkout could not be verified. Check its status before paying again.');
  }
  return data;
}

export function commerceCheckoutURL(data) {
  verifiedCommerceCheckout(data);
  let url;try{url=new URL(data.checkout_url);}catch{throw new Error('The payment link is unavailable.');}
  if(url.protocol!=='https:' || url.hostname!=='app.hel.io' || url.port || url.username || url.password || url.hash
    || !/^\/charge\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url.pathname)
    || url.searchParams.get('cardonly')!=='true'
    || new Set(url.searchParams.keys()).size!==[...url.searchParams.keys()].length) throw new Error('The payment link is not a verified MoonPay Commerce checkout.');
  return data.checkout_url;
}

export function commercePaymentConfirmed(data, expected) {
  return verifiedCommerceCheckout(data,expected).status==='paid';
}

export function invoiceCardProvider({recurring,provider,northAvailable}) {
  return recurring ? (northAvailable ? 'north' : null) : provider;
}
