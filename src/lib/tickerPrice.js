import {fetchDUCMarket} from './ducPricing.js';
export const TICKER_MINT = 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
export const TICKER_POOL = 'XRsc29bsiam8ptTKFkBma9egXJs87GxD9o4pR4S61wa';
export const TICKER_SOURCE_URL = `https://www.geckoterminal.com/solana/pools/${TICKER_POOL}`;
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;

export function dexQuote(pairs) {
  const pair = (Array.isArray(pairs) ? pairs : [])
    .filter(item => item.chainId === 'solana' && item.baseToken?.address === TICKER_MINT && positive(item.priceUsd))
    .sort((a, b) => (Number(b.liquidity?.usd) || 0) - (Number(a.liquidity?.usd) || 0))[0];
  if (!pair) throw new Error('No indexed market');
  return {
    sourceUrl: `https://dexscreener.com/solana/${/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(pair.pairAddress||'') ? pair.pairAddress : TICKER_MINT}`,
    price: Number(pair.priceUsd),
    change24h: typeof pair.priceChange?.h24 === 'number' && Number.isFinite(pair.priceChange.h24) ? pair.priceChange.h24 : null,
    symbol: pair.baseToken.symbol ? `$${pair.baseToken.symbol.replace(/^\$/, '')}` : '$DUC',
  };
}

export function geckoQuote(body) {
  const token = body?.data?.attributes;
  if (token?.address !== TICKER_MINT || !positive(token?.price_usd)) throw new Error('No indexed market');
  return { price: Number(token.price_usd), change24h: null, symbol: token.symbol ? `$${token.symbol.replace(/^\$/, '')}` : '$DUC' };
}

export function geckoPoolQuote(body) {
  const pool = body?.data;
  if (pool?.attributes?.address !== TICKER_POOL) throw new Error('Unexpected pool');
  const tokenId = `solana_${TICKER_MINT}`;
  const base = pool.relationships?.base_token?.data?.id === tokenId;
  const quote = pool.relationships?.quote_token?.data?.id === tokenId;
  if (!base && !quote) throw new Error('Token is not in the configured pool');
  const price = base ? pool.attributes.base_token_price_usd : pool.attributes.quote_token_price_usd;
  if (!positive(price)) throw new Error('Pool has no usable USD price');
  const token = body.included?.find(item => item.type === 'token' && item.id === tokenId);
  const change = pool.attributes.price_change_percentage?.h24;
  return {
    price: Number(price),
    // Pool changes describe the base token; never assign them to the quote token.
    change24h: base && change != null && change !== '' && Number.isFinite(Number(change)) ? Number(change) : null,
    symbol: token?.attributes?.symbol ? `$${token.attributes.symbol.replace(/^\$/, '')}` : '$DUC',
  };
}

export async function fetchTickerQuote(signal, fetcher = fetch) {
  const market = await fetchDUCMarket({signal,fetcher});
  return {price:Number(market.usd_per_duc),change24h:null,symbol:'$DUC',sourceName:'CoinGecko (GeckoTerminal)',sourceUrl:market.source_url,expiresAt:market.expires_at};
}
