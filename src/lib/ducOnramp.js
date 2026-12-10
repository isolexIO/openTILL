import {DUC_MINT} from './ducPricing.js';

export function onrampReady(status) {
  return status?.success===true && status.ready===true && status.checkout_enabled===true
    && status.provider==='moonpay_gateway' && status.network==='solana' && status.mint===DUC_MINT
    && status.top_up_only===true && status.pays_order===false;
}
export function ownTopUpWallet(user) {
  if(!user || user.is_impersonating || user.demo_session) return '';
  const address=user.smpf_wallet_address||user.solana_wallet_address||user.wallet_address||'';
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ? address : '';
}
export function verifiedOnrampWallet(data) {
  if(data?.success!==true || data.ownership_verified!==true || data.network!=='solana' || data.mint!==DUC_MINT
    || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(data.wallet_address||'')) throw new Error('Connect and verify your own Solana wallet before buying DUC.');
  return data.wallet_address;
}
export function validateTopUpResponse(data,{walletAddress,usdAmount}) {
  if(data?.success!==true || data.provider!=='moonpay_gateway' || data.environment!=='live'
    || data.mint!==DUC_MINT || data.network!=='solana' || data.wallet_address!==walletAddress
    || data.top_up_only!==true || data.pays_order!==false || Number(data.usd_amount)!==Number(usdAmount)) {
    throw new Error('The top-up details changed. Refresh your wallet and try again.');
  }
  let url;try{url=new URL(data.url);}catch{throw new Error('The provider link is unavailable. Please try again.');}
  if(url.protocol!=='https:' || url.hostname!=='buy.moonpay.com' || url.pathname!=='/v2/buy' || url.port || url.username || url.password || url.hash) {
    throw new Error('The provider link could not be verified.');
  }
  const params=url.searchParams;
  if(new Set(params.keys()).size!==[...params.keys()].length || params.get('contractAddress')!==DUC_MINT
    || params.get('networkCode')!=='solana' || params.get('walletAddress')!==walletAddress
    || params.get('baseCurrencyCode')!=='usd' || Number(params.get('baseCurrencyAmount'))!==Number(usdAmount)
    || params.get('redirectURL')!=='https://main.opentill.io/SMPFWallet?moonpay_return=1'
    || !/^pk_live_[A-Za-z0-9_-]{8,200}$/.test(params.get('apiKey')||'') || !params.get('signature')) {
    throw new Error('The provider link does not match the reviewed top-up.');
  }
  // Preserve the server-signed bytes. Never rebuild or append URL parameters.
  return data.url;
}
export function suggestedTopUpUSD(value) {
  const number=Number(value);
  return Number.isFinite(number)&&number>0 ? Math.min(10000,Math.max(1,Math.ceil(number*100)/100)).toFixed(2) : '25.00';
}
export function validTopUpUSD(value) {
  return /^\d+(?:\.\d{1,2})?$/.test(String(value)) && Number(value)>=1 && Number(value)<=10000;
}
export function validateSandboxTopUpResponse(data,{walletAddress,usdAmount}) {
  if(data?.success!==true || data.provider!=='moonpay_sandbox' || data.environment!=='sandbox'
    || data.token!=='SOL' || data.mint!==null || data.network!=='devnet' || data.wallet_address!==walletAddress
    || data.top_up_only!==true || data.pays_order!==false || Number(data.usd_amount)!==Number(usdAmount)) throw new Error('The sandbox checkout details could not be verified.');
  let url;try{url=new URL(data.url);}catch{throw new Error('The sandbox link could not be verified.');}
  const params=url.searchParams;
  if(url.protocol!=='https:' || url.hostname!=='buy-sandbox.moonpay.com' || url.pathname!=='/' || url.port || url.username || url.password || url.hash
    || new Set(params.keys()).size!==[...params.keys()].length || params.get('currencyCode')!=='sol'
    || params.get('walletAddress')!==walletAddress || params.get('baseCurrencyCode')!=='usd'
    || Number(params.get('baseCurrencyAmount'))!==Number(usdAmount)
    || params.get('redirectURL')!=='https://main.opentill.io/SMPFWallet?moonpay_return=1'
    || !/^pk_test_[A-Za-z0-9_-]{8,200}$/.test(params.get('apiKey')||'') || !params.get('signature')) throw new Error('The sandbox link does not match the reviewed test.');
  return data.url;
}
