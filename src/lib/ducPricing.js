export const DUC_MINT = 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
export const DUC_SOURCE_URL = `https://www.geckoterminal.com/solana/tokens/${DUC_MINT}`;

export function usableDUCMarket(market, now = Date.now()) {
  return market?.available === true && market.mint === DUC_MINT && market.source === 'coingecko_onchain'
    && (!market.price_status || market.price_status==='current' || (market.price_status==='retained' && market.pricing_policy==='last_available_coingecko'))
    && Number.isFinite(Number(market.usd_per_duc)) && Number(market.usd_per_duc) > 0
    && Date.parse(market.expires_at) > now;
}
export function chipUSDPrice(chip) {
  if (['FREE','INCLUDED'].includes(chip?.billing_type)) return 0;
  const value = chip?.billing_type === 'RECURRING' ? chip.recurring_price_usd : chip?.price_usd;
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
}
export function ducEstimate(usd, market, now = Date.now()) {
  if (usd === null || usd === undefined || usd === '' || !Number.isFinite(Number(usd)) || Number(usd) < 0) return null;
  if (Number(usd) === 0) return 0;
  if (!usableDUCMarket(market, now)) return null;
  const amount = Number(usd) / Number(market.usd_per_duc);
  return Number.isFinite(amount) ? amount : null;
}
export const formatUSD = value => Number(value).toLocaleString(undefined, {style:'currency', currency:'USD', minimumFractionDigits:2, maximumFractionDigits:8});
export const formatDUC = value => Number(value).toLocaleString(undefined, {maximumFractionDigits:6});
const priceStatusMessages = {
  DUC_PRICE_INACTIVE: 'CoinGecko has no active DUC market price.',
  DUC_PRICE_RATE_LIMITED: 'The DUC price provider is temporarily rate limited.',
  DUC_PRICE_UNAVAILABLE: 'Live CoinGecko price unavailable. Please try again shortly.',
};

// Provider diagnostics are display-only. They never become a usable market quote.
export function parseDUCMarketStatus(value, now = Date.now()) {
  if (value?.available !== false || value.mint !== DUC_MINT || value.source !== 'coingecko_onchain'
      || !Object.hasOwn(priceStatusMessages, value.code)) return null;
  const status = {available:false, mint:DUC_MINT, source:'coingecko_onchain', source_url:DUC_SOURCE_URL,
    code:value.code, error:priceStatusMessages[value.code], retry_at:null, last_known_price:null};
  const retryAt = Date.parse(value.retry_at);
  if (Number.isFinite(retryAt) && retryAt > now && retryAt <= now + 24 * 60 * 60 * 1000) status.retry_at = new Date(retryAt).toISOString();
  const last = value.last_known_price;
  const traded = Date.parse(last?.last_trade_at), observed = Date.parse(last?.observed_at);
  const price = Number(last?.usd_per_duc);
  if (value.code === 'DUC_PRICE_INACTIVE' && last?.mint === DUC_MINT && last.source === 'coingecko_onchain'
      && typeof last.usd_per_duc === 'string' && /^(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?$/.test(last.usd_per_duc)
      && Number.isFinite(price) && price > 0 && Number.isFinite(traded) && traded > 0
      && Number.isFinite(observed) && observed >= traded && observed <= now + 60000 && traded <= now) {
    status.last_known_price = {usd_per_duc:last.usd_per_duc, price_usd:price,
      last_trade_at:new Date(traded).toISOString(), observed_at:new Date(observed).toISOString(),
      mint:DUC_MINT, source:'coingecko_onchain'};
  }
  return status;
}

export async function fetchDUCMarket({signal, fetcher = fetch} = {}) {
  let response, market;
  try {
    response = await fetcher('/api/public/duc-price', {signal, cache:'no-store'});
    market = await response.json();
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error(priceStatusMessages.DUC_PRICE_UNAVAILABLE);
  }
  if (!response.ok || !usableDUCMarket(market)) {
    const status = !response.ok ? parseDUCMarketStatus(market) : null;
    const error = new Error(status?.error || priceStatusMessages.DUC_PRICE_UNAVAILABLE);
    if (status) error.marketStatus = status;
    throw error;
  }
  return market;
}

export function merchantAcceptsDUC(settings) {
  const pay=settings?.solana_pay;
  return pay?.enabled===true && !!pay.wallet_address && ['mainnet','mainnet-beta'].includes(pay.network||'mainnet-beta')
    && (String(pay.accepted_token||'').toUpperCase()==='DUC' || String(pay.accepted_token||'').toUpperCase()==='CUSTOM' && pay.custom_token_mint===DUC_MINT);
}
