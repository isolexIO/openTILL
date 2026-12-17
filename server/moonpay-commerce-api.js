import crypto from 'node:crypto';
import {fail} from './workflow-store.js';

export const COMMERCE_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const commerceId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
const invalid = () => fail(409, 'MoonPay Commerce payment details need merchant reconciliation.', 'COMMERCE_VERIFICATION_FAILED');
export const rawInteger = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value);
export const nativeUSDC = currency => currency?.symbol === 'USDC' && currency.mintAddress === COMMERCE_USDC_MINT && currency.decimals === 6 && currency.type === 'DIGITAL' && currency.blockchain?.engine?.type === 'SOL';

export function commerceCredentials(env = process.env) {
  const apiKey = env.MOONPAY_COMMERCE_API_KEY, secret = env.MOONPAY_COMMERCE_API_SECRET;
  if (/^(?:pk|sk|wk)_(?:live|test)_/.test(apiKey) || /^(?:pk|sk|wk)_(?:live|test)_/.test(secret) || typeof apiKey !== 'string' || apiKey.length < 12 || apiKey.length > 1024 || typeof secret !== 'string' || secret.length < 12 || secret.length > 4096 || /[\s\r\n]/.test(apiKey + secret)) {
    throw fail(503, 'MoonPay Commerce platform credentials are required.', 'COMMERCE_CREDENTIALS_REQUIRED');
  }
  if (env.MOONPAY_COMMERCE_PLATFORM_APPROVED !== 'true') throw fail(503, 'MoonPay Commerce platform approval is required.', 'COMMERCE_PLATFORM_APPROVAL_REQUIRED');
  return {apiKey, secret, environment: 'live', credentialId: crypto.createHash('sha256').update(apiKey).digest('hex')};
}

// Commerce and Ramps credentials are unrelated. No configurable host or devnet fallback.
export async function callCommerceApi(config, path, {method = 'GET', body} = {}, fetchImpl = fetch) {
  if (config?.environment !== 'live' || !config.apiKey || !config.secret || !commerceId(config.companyId)) throw fail(503, 'A linked live Commerce merchant is required.');
  if (!['/wallet/all', '/currency/all', '/paylink/create/api-key', '/charge/api-key'].includes(path) && !/^\/charge\/api-key\/[a-f0-9-]{36}$/.test(path)) throw fail(500, 'Unsupported Commerce operation');
  if (!['GET', 'POST'].includes(method)) throw fail(500, 'Unsupported Commerce method');
  const url = new URL('https://api.hel.io/v1' + path);
  url.searchParams.set('apiKey', config.apiKey);
  try {
    const response = await fetchImpl(url, {method, redirect: 'error', signal: AbortSignal.timeout(15000), headers: {Authorization: 'Bearer ' + config.secret, 'x-merchant-id': config.companyId, 'Content-Type': 'application/json', Accept: 'application/json'}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    if (!response.ok && method==='GET' && [401,403].includes(response.status) && path==='/wallet/all')
      throw fail(409,'MoonPay could not authorize this merchant. Confirm Platform API access and ask MoonPay to link this Merchant ID to openTILL.','COMMERCE_LINK_REQUIRED');
    if (!response.ok) throw Error('Provider rejected request');
    const result = await response.json();
    if (!result || typeof result !== 'object') throw Error('Invalid response');
    return result;
  } catch (error) {
    if(error?.code==='COMMERCE_LINK_REQUIRED')throw fail(409,'MoonPay could not authorize this merchant. Confirm Platform API access and ask MoonPay to link this Merchant ID to openTILL.','COMMERCE_LINK_REQUIRED');
    // Do not expose provider errors, request URLs, credentials, or customer data.
    throw fail(503, 'MoonPay Commerce could not verify this operation. Check its status before retrying.', 'COMMERCE_RESPONSE_UNCERTAIN');
  }
}

export function commerceChargeUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw invalid(); }
  if (url.origin !== 'https://app.hel.io' || url.username || url.password || url.hash || url.search || !/^\/charge\/[a-f0-9-]{36}$/.test(url.pathname)) throw invalid();
  const token = url.pathname.split('/').pop();
  if (!uuid(token)) throw invalid();
  url.searchParams.set('cardonly', 'true');
  return {token, url: url.href};
}

export function fixedCommercePaylink(attempt) {
  return {name: 'openTILL order ' + attempt.id, price: attempt.raw_amount, pricingCurrency: attempt.currency_id, template: 'OTHER', dynamic: false, maxTransactions: 1, features: {canChangeQuantity: false, canChangePrice: false, requireMaxTransactions: true, canSwapTokens: false, canPayWithCard: true, splitRevenue: false, allowAffiliate: false}, recipients: [{walletId: attempt.wallet_id, currencyId: attempt.currency_id}]};
}

export function validateCommercePaylink(paylink, attempt, {allowInactive = false} = {}) {
  const recipient = paylink?.recipients?.[0];
  if ((!allowInactive && (paylink?.disabled !== false || paylink?.inactive !== false)) || paylink?.features?.allowAffiliate === true || !nativeUSDC(paylink?.pricingCurrency) || paylink.pricingCurrency.id !== attempt.currency_id) throw invalid();
  if (paylink.features.requireMaxTransactions !== true || paylink.maxTransactions !== 1) throw invalid();
  if (!commerceId(paylink?.id) || attempt.paylink_id && paylink.id !== attempt.paylink_id || paylink.company?.id !== attempt.company_id || paylink.dynamic !== false || paylink.price !== attempt.raw_amount || !nativeUSDC(paylink.currency) || paylink.currency.id !== attempt.currency_id || paylink.features?.canChangePrice !== false || paylink.features?.canChangeQuantity !== false || paylink.features?.canPayWithCard !== true || paylink.features?.splitRevenue === true || paylink.features?.isEscrowed === true || !Array.isArray(paylink.recipients) || paylink.recipients.length !== 1 || !nativeUSDC(recipient.currency) || recipient.currency.id !== attempt.currency_id || recipient.wallet?.id !== attempt.wallet_id || recipient.wallet?.publicKey !== attempt.settlement_wallet) throw invalid();
  return paylink;
}

export function verifyCommerceCharge(charge, attempt, {feeContractVerified = false} = {}) {
  if (!charge || charge.id !== attempt.charge_id || charge.token !== attempt.charge_token || charge.requestAmount !== attempt.raw_amount || charge.pricingCurrencyRequestAmount !== attempt.raw_amount || charge.currencySymbol !== 'USDC' || charge.isSubscriptionRenewal !== false || Date.parse(charge.expiresAt) !== attempt.expires_at_ms) throw invalid();
  validateCommercePaylink(charge.paylink, attempt, {allowInactive: charge.paylinkTx?.meta?.transactionStatus === 'SUCCESS'});
  const tx = charge.paylinkTx;
  if (tx === null) return {status: 'open'};
  if (!tx || !commerceId(tx.id) || tx.paylinkId !== attempt.paylink_id || tx.quantity !== 1) throw invalid();
  const meta = tx.meta;
  if (meta?.transactionStatus !== 'SUCCESS') return {status: 'pending'};
  if (!nativeUSDC(meta.currency) || meta.recipientPK !== attempt.settlement_wallet || meta.splitRevenue === true || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(meta.transactionSignature || '') || !rawInteger(meta.amount) || meta.totalAmount !== meta.amount || !rawInteger(tx.fee)) throw invalid();
  // Current provider examples express amount/totalAmount as net and fee as raw
  // USDC. Enabling this requires a verified account-specific provider fixture.
  if (!feeContractVerified) throw fail(409, 'The Commerce settlement contract needs confirmation before fulfillment.', 'COMMERCE_FEE_REVIEW_REQUIRED');
  if (BigInt(meta.amount) <= 0n || BigInt(meta.amount) + BigInt(tx.fee) !== BigInt(attempt.raw_amount)) throw invalid();
  return {status: 'paid', transactionId: tx.id, signature: meta.transactionSignature, grossRaw: attempt.raw_amount, netRaw: meta.amount, feeRaw: tx.fee};
}

export function commerceTransferMatches(attempt, receipt, tx) {
  if (!tx?.meta || tx.meta.err || !tx.transaction?.signatures?.includes(receipt.signature) || !Number.isFinite(tx.blockTime) || tx.blockTime < Number(attempt.created_at_ms) / 1000 - 30 || tx.blockTime > Number(attempt.expires_at_ms) / 1000 || !Array.isArray(tx.meta.postTokenBalances)) return false;
  const pre = tx.meta.preTokenBalances || [], post = tx.meta.postTokenBalances;
  let received = 0n;
  try {
    for (const token of post.filter(row => row.owner === attempt.settlement_wallet && row.mint === COMMERCE_USDC_MINT)) {
      if (token.uiTokenAmount?.decimals !== 6 || !rawInteger(token.uiTokenAmount.amount)) return false;
      const before = pre.find(row => row.accountIndex === token.accountIndex && row.mint === COMMERCE_USDC_MINT);
      if (before && (before.owner !== attempt.settlement_wallet || before.uiTokenAmount?.decimals !== 6 || !rawInteger(before.uiTokenAmount.amount))) return false;
      received += BigInt(token.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount || '0');
    }
    return received === BigInt(receipt.netRaw) && received > 0n;
  } catch { return false; }
}

export function verifyCommerceWebhook(rawBody, signature, secret) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length > 262144 || !/^[a-f0-9]{64}$/.test(signature || '') || typeof secret !== 'string' || secret.length < 16) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
