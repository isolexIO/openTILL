import test from 'node:test';
import assert from 'node:assert/strict';
import { TICKER_MINT, TICKER_POOL, geckoPoolQuote, fetchTickerQuote } from '../src/lib/tickerPrice.js';

function poolBody(base = true) {
  return { data: {
    attributes: { address: TICKER_POOL, base_token_price_usd: '0.00001234', quote_token_price_usd: '150', price_change_percentage: { h24: '-4.5' } },
    relationships: {
      base_token: { data: { id: base ? `solana_${TICKER_MINT}` : 'solana_other' } },
      quote_token: { data: { id: base ? 'solana_other' : `solana_${TICKER_MINT}` } },
    },
  }, included: [{ type: 'token', id: `solana_${TICKER_MINT}`, attributes: { symbol: 'DUC' } }] };
}

test('reads the configured pool base token USD price and change', () => {
  assert.deepEqual(geckoPoolQuote(poolBody()), { price: 0.00001234, change24h: -4.5, symbol: '$DUC' });
});
test('reads quote token USD price without using the base token change', () => {
  assert.deepEqual(geckoPoolQuote(poolBody(false)), { price: 150, change24h: null, symbol: '$DUC' });
});
test('rejects a different pool, missing mint, and invalid prices', () => {
  const body = poolBody();
  body.data.attributes.address = 'wrong';
  assert.throws(() => geckoPoolQuote(body), /Unexpected pool/);
  const missing = poolBody();
  missing.data.relationships.base_token.data.id = 'solana_wrong';
  assert.throws(() => geckoPoolQuote(missing), /not in/);
  for (const price of [null, 'NaN', '-1', '0']) {
    const invalid = poolBody();
    invalid.data.attributes.base_token_price_usd = price;
    assert.throws(() => geckoPoolQuote(invalid), /usable USD/);
  }
});
function marketBody(overrides={}) {
  return {available:true,mint:TICKER_MINT,source:'coingecko_onchain',
    source_url:`https://www.geckoterminal.com/solana/tokens/${TICKER_MINT}`,
    usd_per_duc:'0.00001234',expires_at:new Date(Date.now()+90000).toISOString(),...overrides};
}

test('ticker uses the shared server CoinGecko quote and preserves its source and expiry', async () => {
  const market=marketBody(),signal=new AbortController().signal;let calls=0;
  const quote=await fetchTickerQuote(signal,async(url,options)=>{
    calls++;assert.equal(url,'/api/public/duc-price');
    assert.equal(options.signal,signal);assert.equal(options.cache,'no-store');
    return {ok:true,json:async()=>market};
  });
  assert.equal(calls,1);
  assert.deepEqual(quote,{price:0.00001234,change24h:null,symbol:'$DUC',sourceName:'CoinGecko (GeckoTerminal)',sourceUrl:market.source_url,expiresAt:market.expires_at});
});

test('retained server price remains usable only with a fresh quote expiry', async () => {
  const retained=marketBody({price_status:'retained',refresh_status:'unavailable',observed_at:'2026-01-01T00:00:00Z'});
  const quote=await fetchTickerQuote(undefined,async()=>({ok:true,json:async()=>retained}));
  assert.equal(quote.price,Number(retained.usd_per_duc));assert.equal(quote.expiresAt,retained.expires_at);
  await assert.rejects(fetchTickerQuote(undefined,async()=>({ok:true,json:async()=>({...retained,expires_at:new Date(Date.now()-1).toISOString()})})),/Live CoinGecko price unavailable/);
});

test('ticker rejects unavailable, wrong-mint, wrong-source and invalid-price responses', async () => {
  const cases=[{available:false},{mint:'wrong'},{source:'dexscreener'},{usd_per_duc:'0'},{usd_per_duc:'-1'},{usd_per_duc:'NaN'},{expires_at:'invalid'}];
  for(const invalid of cases)await assert.rejects(fetchTickerQuote(undefined,async()=>({ok:true,json:async()=>marketBody(invalid)})),/Live CoinGecko price unavailable/);
});

test('server failure does not fall back to a separate browser market or expose provider diagnostics', async () => {
  let calls=0;
  await assert.rejects(fetchTickerQuote(undefined,async url=>{
    calls++;assert.equal(url,'/api/public/duc-price');throw Error('private provider diagnostic');
  }),error=>error.message==='Live CoinGecko price unavailable. Please try again shortly.');
  assert.equal(calls,1);
  await assert.rejects(fetchTickerQuote(undefined,async()=>({ok:false,status:429,json:async()=>marketBody({available:false,code:'DUC_PRICE_RATE_LIMITED',error:'private provider diagnostic'})})),error=>{
    assert.equal(error.message,'The DUC price provider is temporarily rate limited.');
    assert.equal(error.marketStatus.available,false);assert.doesNotMatch(error.message,/private provider/);return true;
  });
});

test('cancellation is forwarded to fetch and AbortError is preserved', async () => {
  const controller=new AbortController();controller.abort();
  const abort=new DOMException('The operation was aborted.','AbortError');
  await assert.rejects(fetchTickerQuote(controller.signal,async(url,options)=>{
    assert.equal(url,'/api/public/duc-price');assert.equal(options.signal,controller.signal);assert.equal(options.signal.aborted,true);throw abort;
  }),error=>error===abort);
});
