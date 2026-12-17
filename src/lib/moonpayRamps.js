import {customerRampMessage} from '../../shared/moonpay-ramp-proof.js';

export const MOONPAY_RAMP_RETURN = 'https://main.opentill.io/MoonPay?moonpay_return=1';
export const MOONPAY_RAMP_ASSETS = Object.freeze({SOL: 'sol', USDC: 'usdc_sol'});
const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const signaturePattern = /^[A-Za-z0-9+/]{43}=$/;
const problem = () => new Error('The MoonPay details could not be verified. Refresh and prepare a new link.');

export function verifiedRampWallet(data) {
  if (data?.success !== true || data.ownership_verified !== true || data.network !== 'solana' || !addressPattern.test(data.wallet_address || '')) {
    throw new Error('Connect and verify your own Solana wallet before continuing.');
  }
  return data.wallet_address;
}

// The standalone page uses the account wallet. In a wallet panel the visible
// address is fixed by the selected wallet, never by a login-wallet fallback.
export function rampWalletState({walletAddress, verifiedWallet, customerId}) {
  const usesSmpf = walletAddress !== undefined || !!customerId;
  const address = usesSmpf ? walletAddress : verifiedWallet;
  const selectedWallet = typeof address === 'string' && addressPattern.test(address) ? address : '';
  // The customer portal requires a separate signed challenge during prepare.
  const walletMatches = !!selectedWallet && (!!customerId || selectedWallet === verifiedWallet);
  return {usesSmpf, selectedWallet, walletMatches};
}

export function rampAvailability(status, asset, direction) {
  if (status?.success !== true || status.provider !== 'moonpay_ramps' || status.environment !== 'live' || status.network !== 'solana'
    || !Object.hasOwn(MOONPAY_RAMP_ASSETS, asset) || !['buy', 'sell'].includes(direction) || !Array.isArray(status.assets)) return {ready: false, reason: 'unavailable'};
  const matches = status.assets.filter(item => item?.asset === asset);
  if (matches.length !== 1 || matches[0].currency_code !== MOONPAY_RAMP_ASSETS[asset]) return {ready: false, reason: 'unavailable'};
  const entry = matches[0][direction];
  return {ready: entry?.ready === true, reason: typeof entry?.reason === 'string' ? entry.reason : 'unavailable'};
}

export function validateRampResponse(data, {walletAddress, asset, direction, environment = 'live'}) {
  const sandbox = environment === 'sandbox';
  if (!['live', 'sandbox'].includes(environment) || !['buy', 'sell'].includes(direction) || !Object.hasOwn(MOONPAY_RAMP_ASSETS, asset)
    || (sandbox && asset !== 'SOL') || !addressPattern.test(walletAddress || '') || data?.success !== true || data.provider !== 'moonpay_ramps'
    || data.environment !== environment || data.network !== (sandbox ? 'devnet' : 'solana') || data.direction !== direction || data.asset !== asset
    || data.currency_code !== MOONPAY_RAMP_ASSETS[asset] || data.wallet_address !== walletAddress || data.pays_order !== false) throw problem();
  let url;
  try { url = new URL(data.url); } catch { throw problem(); }
  const host = `${direction}${sandbox ? '-sandbox' : ''}.moonpay.com`;
  if (url.protocol !== 'https:' || url.hostname !== host || url.pathname !== '/' || url.port || url.username || url.password || url.hash) throw problem();
  const p = url.searchParams;
  const common = ['apiKey', 'redirectURL', 'externalTransactionId', 'signature'];
  const allowed = new Set([...common, ...(direction === 'buy'
    ? ['currencyCode', 'walletAddress', 'baseCurrencyCode', 'showWalletAddressForm', 'allowedIpAddress']
    : ['baseCurrencyCode', 'refundWalletAddress', 'quoteCurrencyCode', 'showWalletAddressForm'])]);
  const keys = [...p.keys()];
  if (new Set(keys).size !== keys.length || keys.some(key => !allowed.has(key)) || common.some(key => !p.has(key))
    || p.get('redirectURL') !== MOONPAY_RAMP_RETURN || !new RegExp(`^pk_${sandbox ? 'test' : 'live'}_[A-Za-z0-9_-]{8,200}$`).test(p.get('apiKey') || '')
    || !signaturePattern.test(p.get('signature') || '') || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.get('externalTransactionId') || '')
    || (p.has('allowedIpAddress') && !signaturePattern.test(p.get('allowedIpAddress') || ''))) throw problem();
  if (direction === 'buy') {
    if (p.get('currencyCode') !== MOONPAY_RAMP_ASSETS[asset] || p.get('walletAddress') !== walletAddress || p.get('baseCurrencyCode') !== 'usd'
      || p.get('showWalletAddressForm') !== 'true' || !p.has('allowedIpAddress')) throw problem();
  } else if (p.get('baseCurrencyCode') !== MOONPAY_RAMP_ASSETS[asset] || p.get('refundWalletAddress') !== walletAddress || p.get('quoteCurrencyCode') !== 'usd' || p.get('showWalletAddressForm') !== 'true') throw problem();
  // Keep the server-signed bytes intact; never append or reconstruct parameters.
  return data.url;
}

export function validateCustomerRampChallenge(data, {customerId, walletAddress, direction, asset, provider = 'MoonPay', now = Date.now()}) {
  const expiresAt = Date.parse(data?.expires_at);
  if (data?.success !== true || data.wallet_address !== walletAddress || data.direction !== direction || data.asset !== asset
    || !addressPattern.test(walletAddress || '') || !['buy', 'sell'].includes(direction) || !Object.hasOwn(MOONPAY_RAMP_ASSETS, asset)
    || !/^[a-f0-9]{64}$/.test(data.nonce || '') || !Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 305000) throw problem();
  const expected = customerRampMessage({provider, customerId, walletAddress, direction, asset, nonce: data.nonce, expiresAt: data.expires_at});
  if (data.message !== expected) throw new Error('The wallet ownership message changed. Prepare a new link.');
  return data.message;
}

export function rampUnavailableMessage(reason) {
  if (/currency|asset|token|catalog/.test(reason || '')) return 'This asset is not currently available through the connected MoonPay service.';
  if (/disabled/.test(reason || '')) return 'This MoonPay service is not activated yet.';
  return 'MoonPay setup or provider approval is still pending for this service. Check availability again later.';
}
