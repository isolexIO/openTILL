// Hosted MoonPay Buy/Sell handoffs only. No money is moved, orders settled, or
// balances credited by preparing a URL or by returning from the hosted widget.
import {randomUUID} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {authorizeUser, authorizeDucOnrampAdmin, verifiedCurrentWallet, resolveOnrampClientIp, moonPayHmac, signMoonPayUrl} from './duc-onramp.js';

const API = 'https://api.moonpay.com';
const RETURN_URL = 'https://main.opentill.io/MoonPay?moonpay_return=1';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MOONPAY_RAMPS_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const ASSETS = Object.freeze([
  Object.freeze({asset:'SOL', currency_code:'sol', mint:null}),
  Object.freeze({asset:'USDC', currency_code:'usdc_sol', mint:MOONPAY_RAMPS_USDC_MINT}),
]);
const fail = (status, message, code) => Object.assign(new Error(message), {status, code});
const keyValid = (value, prefix) => typeof value === 'string' && new RegExp(`^${prefix}[A-Za-z0-9_-]{8,200}$`).test(value);

function configuration(env, sandbox = false) {
  const publishableKey = env[sandbox ? 'MOONPAY_SANDBOX_PUBLISHABLE_KEY' : 'MOONPAY_PUBLISHABLE_KEY'] || '';
  const secretKey = env[sandbox ? 'MOONPAY_SANDBOX_SECRET_KEY' : 'MOONPAY_SECRET_KEY'] || '';
  return {
    publishableKey, secretKey, sandbox,
    publishableKeyPresent:keyValid(publishableKey, sandbox ? 'pk_test_' : 'pk_live_'),
    secretKeyPresent:keyValid(secretKey, sandbox ? 'sk_test_' : 'sk_live_'),
    buyApproved:env.MOONPAY_BUY_APPROVED === 'true',
    sellApproved:env.MOONPAY_SELL_APPROVED === 'true',
    buyEnabled:env.MOONPAY_BUY_ENABLED === 'true',
    sellEnabled:env.MOONPAY_SELL_ENABLED === 'true',
    ipApproved:env.MOONPAY_IP_ENFORCEMENT_APPROVED === 'true',
    proxyVerified:env.MOONPAY_PROXY_IP_VERIFIED === 'true',
    sandboxEnabled:env.MOONPAY_SANDBOX_ENABLED === 'true',
  };
}

function setupBlock(c, direction) {
  if (!c.publishableKeyPresent || !c.secretKeyPresent) return c.sandbox ? 'sandbox_credentials_required' : 'partner_credentials_required';
  if (c.sandbox) {
    if (!c.sandboxEnabled) return 'sandbox_disabled';
  } else {
    if (!(direction === 'buy' ? c.buyApproved : c.sellApproved)) return direction + '_approval_required';
    if (!(direction === 'buy' ? c.buyEnabled : c.sellEnabled)) return 'disabled';
    if (direction === 'buy' && !c.ipApproved) return 'ip_enforcement_approval_required';
  }
  if (direction === 'buy' && !c.proxyVerified) return 'trusted_client_ip_configuration_required';
  return null;
}

function assertRealSession(req) {
  if (req.merchantPreview || req.merchantContext || req.demoSession || req.is_impersonating || req.demo_session
      || req.user?.is_impersonating || req.user?.demo_session || req.user?.is_demo || req.user?.demo_session_id
      || req.customer?.is_demo || req.customer?.demo_session || req.customer?.is_impersonating) {
    throw fail(403, 'MoonPay is unavailable in preview, impersonation or demo sessions.', 'RAMP_PREVIEW_FORBIDDEN');
  }
}

function parseSelection(body, sandbox = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(k => !['direction', 'asset'].includes(k))
      || !['buy', 'sell'].includes(body.direction)
      || !ASSETS.some(a => a.asset === body.asset)) {
    throw fail(400, 'Choose Buy or Sell and a supported Solana asset.', 'RAMP_INVALID_INPUT');
  }
  if (sandbox && body.asset !== 'SOL') throw fail(400, 'Sandbox testing supports SOL on Solana Devnet only.', 'RAMP_SANDBOX_SOL_ONLY');
  return {direction:body.direction, asset:ASSETS.find(a => a.asset === body.asset)};
}

function validateWallet(wallet) {
  try {
    if (typeof wallet !== 'string' || wallet.length > 44) throw new Error();
    const key = new PublicKey(wallet);
    if (key.toBase58() !== wallet || !PublicKey.isOnCurve(key.toBytes())) throw new Error();
    return wallet;
  } catch {
    throw fail(409, 'Link and verify your current Solana wallet first.', 'RAMP_WALLET_REQUIRED');
  }
}

async function boundedJson(response) {
  if (Number(response.headers?.get('content-length')) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel?.().catch(() => {});
    throw fail(502, 'MoonPay returned an unexpected catalog response.', 'RAMP_CATALOG_RESPONSE');
  }
  const reader = response.body?.getReader?.();
  if (!reader) throw fail(502, 'MoonPay returned an unexpected catalog response.', 'RAMP_CATALOG_RESPONSE');
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw fail(502, 'MoonPay returned an unexpected catalog response.', 'RAMP_CATALOG_RESPONSE');
      }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (e) {
    if (e.code === 'RAMP_CATALOG_RESPONSE') throw e;
    throw fail(502, 'MoonPay returned an unexpected catalog response.', 'RAMP_CATALOG_RESPONSE');
  } finally { reader.releaseLock(); }
}

// Cache only sanitized asset capabilities, never wallet addresses, signed URLs,
// customer IPs or provider error bodies. New handoffs always recheck the catalog.
let catalogCache = [];
async function fetchCatalog(c, {fetchImpl = globalThis.fetch, force = false, clock = Date.now} = {}) {
  const cached = catalogCache.find(x => x.key === c.publishableKey && x.fetchImpl === fetchImpl && x.until > clock());
  if (!force && cached) return cached.value;
  const url = new URL('/v3/currencies', API);
  url.searchParams.set('apiKey', c.publishableKey);
  url.searchParams.set('show', 'enabled');
  let response;
  try {
    response = await fetchImpl(url.href, {method:'GET', redirect:'error', signal:AbortSignal.timeout(10000), headers:{Accept:'application/json'}});
  } catch {
    throw fail(502, 'MoonPay could not be reached. Try again later.', 'RAMP_CATALOG_UNAVAILABLE');
  }
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw fail(502, 'MoonPay did not authorize or complete the catalog check.', 'RAMP_CATALOG_UNAVAILABLE');
  }
  const rows = await boundedJson(response);
  if (!Array.isArray(rows) || rows.length > 10000) throw fail(502, 'MoonPay returned an unexpected catalog response.', 'RAMP_CATALOG_RESPONSE');
  const value = ASSETS.map(asset => {
    const matches = rows.filter(row => row?.code === asset.currency_code);
    if (matches.length !== 1) return {asset:asset.asset, reason:matches.length ? 'asset_catalog_ambiguous' : 'asset_unavailable'};
    const row = matches[0];
    if (row.type !== 'crypto' || row.metadata?.networkCode !== 'solana'
        || (asset.mint ? row.metadata.contractAddress !== asset.mint : ![null, undefined, ''].includes(row.metadata.contractAddress))) {
      return {asset:asset.asset, reason:'asset_network_mismatch'};
    }
    // Require a positively established suspension state; absence is not readiness.
    if (row.isSuspended !== false) return {asset:asset.asset, reason:'asset_suspended'};
    return {asset:asset.asset, reason:null, sell:row.isSellSupported === true, test:row.supportsTestMode === true};
  });
  catalogCache = catalogCache.filter(x => x.key !== c.publishableKey && x.until > clock()).slice(-3);
  catalogCache.push({key:c.publishableKey, fetchImpl, until:clock() + 60000, value});
  return value;
}

function catalogBlock(c, asset, direction, catalog) {
  const entry = catalog?.find(row => row.asset === asset.asset);
  if (!entry) return 'catalog_unavailable';
  if (entry.reason) return entry.reason;
  if (c.sandbox && !entry.test) return 'sandbox_asset_unavailable';
  if (direction === 'sell' && !entry.sell) return 'asset_sell_unavailable';
  return null;
}

export async function getMoonPayRampStatus({env = process.env, fetchImpl = globalThis.fetch, clock = Date.now} = {}) {
  const c = configuration(env);
  let catalog = null;
  if (!setupBlock(c, 'buy') || !setupBlock(c, 'sell')) {
    try { catalog = await fetchCatalog(c, {fetchImpl, clock}); } catch { /* Readiness fails closed without exposing provider details. */ }
  }
  return {
    success:true, provider:'moonpay_ramps', environment:'live', network:'solana', pays_order:false,
    assets:ASSETS.map(asset => ({asset:asset.asset, currency_code:asset.currency_code,
      ...Object.fromEntries(['buy', 'sell'].map(direction => {
        const reason = setupBlock(c, direction) || catalogBlock(c, asset, direction, catalog);
        return [direction, {ready:!reason, reason}];
      })),
    })),
  };
}

export async function getMoonPayRampConfiguration(req, options = {}) {
  authorizeDucOnrampAdmin(req);
  authorizeUser(req);
  assertRealSession(req);
  const env = options.env || process.env;
  const c = configuration(env), sandbox = configuration(env, true);
  let ipUsable = false;
  try { resolveOnrampClientIp(req, {env}); ipUsable = true; } catch { /* Boolean diagnostic only. */ }
  return {
    ...await getMoonPayRampStatus(options),
    configuration:{
      live_publishable_key_present:c.publishableKeyPresent, live_secret_key_present:c.secretKeyPresent,
      buy_approval_recorded:c.buyApproved, sell_approval_recorded:c.sellApproved,
      buy_enabled:c.buyEnabled, sell_enabled:c.sellEnabled,
      ip_enforcement_approval_recorded:c.ipApproved, trusted_client_ip_verified:c.proxyVerified, client_ip_usable:ipUsable,
      sandbox_publishable_key_present:sandbox.publishableKeyPresent, sandbox_secret_key_present:sandbox.secretKeyPresent,
      sandbox_enabled:sandbox.sandboxEnabled,
      sandbox_buy_configured:!setupBlock(sandbox, 'buy'), sandbox_sell_configured:!setupBlock(sandbox, 'sell'),
    },
  };
}

export async function getMoonPayRampWallet(req, {db} = {}) {
  authorizeUser(req);
  assertRealSession(req);
  const wallet = validateWallet(await verifiedCurrentWallet(req, db));
  return {success:true, wallet_address:wallet, ownership_verified:true, network:'solana'};
}

function signedHandoff(c, {direction, asset, wallet, ip}) {
  const url = new URL(c.sandbox
    ? (direction === 'buy' ? 'https://buy-sandbox.moonpay.com/' : 'https://sell-sandbox.moonpay.com/')
    : (direction === 'buy' ? 'https://buy.moonpay.com/' : 'https://sell.moonpay.com/'));
  url.searchParams.set('apiKey', c.publishableKey);
  if (direction === 'buy') {
    url.searchParams.set('currencyCode', asset.currency_code);
    url.searchParams.set('walletAddress', wallet);
    url.searchParams.set('baseCurrencyCode', 'usd');
    url.searchParams.set('allowedIpAddress', moonPayHmac(ip, c.secretKey));
  } else {
    url.searchParams.set('baseCurrencyCode', asset.currency_code);
    url.searchParams.set('refundWalletAddress', wallet);
    url.searchParams.set('quoteCurrencyCode', 'usd');
  }
  url.searchParams.set('showWalletAddressForm', 'true');
  url.searchParams.set('redirectURL', RETURN_URL);
  url.searchParams.set('externalTransactionId', randomUUID());
  return {
    success:true, provider:'moonpay_ramps', environment:c.sandbox ? 'sandbox' : 'live',
    direction, asset:asset.asset, currency_code:asset.currency_code, network:c.sandbox ? 'devnet' : 'solana',
    wallet_address:wallet, url:signMoonPayUrl(url.href, c.secretKey), pays_order:false,
  };
}

// Internal entry point for the separate customer PIN/proof bridge. The caller
// must authenticate the customer and verify this exact wallet before calling.
// Never mount this function directly as a public HTTP route.
export async function prepareRampForVerifiedWallet(req, wallet, {env = process.env, fetchImpl = globalThis.fetch} = {}) {
  assertRealSession(req);
  const {direction, asset} = parseSelection(req.body);
  wallet = validateWallet(wallet);
  const c = configuration(env);
  if (setupBlock(c, direction)) throw fail(503, 'This MoonPay service is not activated. Please try again after setup is complete.', 'RAMP_SETUP_REQUIRED');
  const ip = direction === 'buy' ? resolveOnrampClientIp(req, {env}) : null;
  const catalog = await fetchCatalog(c, {fetchImpl, force:true});
  if (catalogBlock(c, asset, direction, catalog)) throw fail(409, 'This Solana asset is not currently available for the selected MoonPay service.', 'RAMP_ASSET_UNAVAILABLE');
  return signedHandoff(c, {direction, asset, wallet, ip});
}

export async function prepareMoonPayRamp(req, {db, ...options} = {}) {
  authorizeUser(req);
  assertRealSession(req);
  parseSelection(req.body);
  const wallet = await verifiedCurrentWallet(req, db);
  return prepareRampForVerifiedWallet(req, wallet, options);
}

export async function prepareMoonPayRampSandbox(req, {env = process.env, db, fetchImpl = globalThis.fetch} = {}) {
  authorizeDucOnrampAdmin(req);
  authorizeUser(req);
  assertRealSession(req);
  const {direction, asset} = parseSelection(req.body, true);
  const c = configuration(env, true);
  if (setupBlock(c, direction)) throw fail(503, 'Configure and enable the isolated MoonPay sandbox first.', 'RAMP_SANDBOX_SETUP_REQUIRED');
  const wallet = validateWallet(await verifiedCurrentWallet(req, db));
  const ip = direction === 'buy' ? resolveOnrampClientIp(req, {env}) : null;
  const catalog = await fetchCatalog(c, {fetchImpl, force:true});
  if (catalogBlock(c, asset, direction, catalog)) throw fail(409, 'SOL is not currently available for this MoonPay sandbox service.', 'RAMP_SANDBOX_ASSET_UNAVAILABLE');
  return signedHandoff(c, {direction, asset, wallet, ip});
}
