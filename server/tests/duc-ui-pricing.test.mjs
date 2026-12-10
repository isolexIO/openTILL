import test from 'node:test';
import assert from 'node:assert/strict';
import {DUC_MINT, DUC_SOURCE_URL, usableDUCMarket, chipUSDPrice, ducEstimate, formatUSD, fetchDUCMarket, parseDUCMarketStatus, merchantAcceptsDUC} from '../../src/lib/ducPricing.js';
const now=Date.now();
const market={available:true,mint:DUC_MINT,source:'coingecko_onchain',usd_per_duc:'0.0009075667457',observed_at:new Date(now-1000).toISOString(),expires_at:new Date(now+60000).toISOString()};

test('UI uses the exact DUC mint and rejects stale or alternate-source prices',()=>{
  assert.equal(usableDUCMarket(market,now),true);
  for(const changed of [{expires_at:new Date(now).toISOString()},{mint:'other'},{source:'fixed'},{available:false},{usd_per_duc:'0'},{usd_per_duc:'NaN'}]){
    assert.equal(usableDUCMarket({...market,...changed},now),false);
    assert.equal(ducEstimate(5,{...market,...changed},now),null);
  }
});
test('USD Chip prices never reinterpret legacy DUC amounts',()=>{
  assert.equal(chipUSDPrice({billing_type:'ONE_TIME',price_duc:5000}),null);
  assert.equal(chipUSDPrice({billing_type:'RECURRING',price_usd:8,price_duc:5000}),null);
  assert.equal(chipUSDPrice({billing_type:'ONE_TIME',price_usd:'4.53783373'}),4.53783373);
  assert.equal(chipUSDPrice({billing_type:'RECURRING',recurring_price_usd:'0.00090757'}),0.00090757);
  assert.equal(chipUSDPrice({billing_type:'FREE'}),0);
});

test('retained CoinGecko snapshots support conversion while keeping payment quote expiry',async()=>{
 const retained={...market,usd_per_duc:'0.001',price_status:'retained',pricing_policy:'last_available_coingecko',observed_at:new Date(now-8*24*3600000).toISOString(),last_trade_at:new Date(now-9*24*3600000).toISOString(),refresh_interval_seconds:30};
 assert.equal(usableDUCMarket(retained,now),true);assert.equal(ducEstimate('5',retained,now),5000);
 assert.deepEqual(await fetchDUCMarket({fetcher:async()=>({ok:true,json:async()=>retained})}),retained);
 assert.equal(usableDUCMarket(retained,Date.parse(retained.expires_at)),false);
 assert.equal(ducEstimate('5',retained,Date.parse(retained.expires_at)),null);
});
test('DUC listing estimate divides the USD base by live price without a fallback',()=>{
  assert.equal(ducEstimate('5',{...market,usd_per_duc:'0.001'},now),5000);
  assert.equal(ducEstimate('5',null,now),null);
  assert.equal(ducEstimate(null,market,now),null);
  assert.equal(ducEstimate(-1,market,now),null);
  assert.equal(ducEstimate(0,null,now),0);
  assert.match(formatUSD(0.00090757),/0\.00090757/);
  assert.match(formatUSD(4.53783373),/4\.53783373/);
});
test('UI price fetch uses only the shared server source and never a fixed fallback',async()=>{
  const calls=[];
  assert.deepEqual(await fetchDUCMarket({fetcher:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>market};}}),market);
  assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/public/duc-price');assert.equal(calls[0].options.cache,'no-store');
  await assert.rejects(fetchDUCMarket({fetcher:async()=>({ok:false,json:async()=>({available:false})})}),/unavailable/);
});
const inactiveStatus = () => ({available:false, mint:DUC_MINT, source:'coingecko_onchain', code:'DUC_PRICE_INACTIVE',
  source_url:'https://untrusted.example', error:'Untrusted provider details', retry_at:new Date(now+60000).toISOString(),
  last_known_price:{mint:DUC_MINT, source:'coingecko_onchain', usd_per_duc:'0.0009075667457',
    price_usd:999, last_trade_at:new Date(now-7*86400000).toISOString(), observed_at:new Date(now-1000).toISOString()}});

test('inactive market status preserves a labelled historical price without enabling conversions',async()=>{
  let error;
  try { await fetchDUCMarket({fetcher:async()=>({ok:false,status:503,json:async()=>inactiveStatus()})}); }
  catch (caught) { error=caught; }
  assert.equal(error.marketStatus.code,'DUC_PRICE_INACTIVE');
  assert.equal(error.marketStatus.source_url,DUC_SOURCE_URL);
  assert.equal(error.marketStatus.last_known_price.price_usd,0.0009075667457);
  assert.equal(error.message,'CoinGecko has no active DUC market price.');
  for (const value of [error.marketStatus,error.marketStatus.last_known_price]) {
    assert.equal(usableDUCMarket(value,now),false);
    assert.equal(ducEstimate(5,value,now),null);
  }
  assert.equal(ducEstimate(5,{...market,usd_per_duc:'0.001'},now),5000);
});

test('price status accepts only the expected token, source, and known failure codes',()=>{
  for (const changed of [{mint:'wrong'},{source:'fixed'},{available:true},{code:'toString'},{code:'UNKNOWN'}]) {
    assert.equal(parseDUCMarketStatus({...inactiveStatus(),...changed},now),null);
  }
  const rateLimited=parseDUCMarketStatus({...inactiveStatus(),code:'DUC_PRICE_RATE_LIMITED'},now);
  assert.match(rateLimited.error,/rate limited/);
  assert.equal(rateLimited.last_known_price,null);
  assert.equal(rateLimited.retry_at,new Date(now+60000).toISOString());
  assert.equal(parseDUCMarketStatus({...inactiveStatus(),retry_at:'invalid'},now).retry_at,null);
  assert.equal(parseDUCMarketStatus({...inactiveStatus(),retry_at:new Date(now-1).toISOString()},now).retry_at,null);
  for (const changed of [{mint:'wrong'},{source:'fixed'},{usd_per_duc:'NaN'},{usd_per_duc:'0'},
    {last_trade_at:'bad'},{last_trade_at:new Date(now+1).toISOString()},{observed_at:new Date(now+120000).toISOString()},
    {observed_at:new Date(now-8*86400000).toISOString()}]) {
    const value=inactiveStatus();value.last_known_price={...value.last_known_price,...changed};
    assert.equal(parseDUCMarketStatus(value,now).last_known_price,null);
  }
});

test('malformed or unrelated pricing failures fall back safely and cancellation remains cancellable',async()=>{
  const badStatus={...inactiveStatus(),mint:'another-token'};
  for (const fetcher of [async()=>({ok:false,json:async()=>badStatus}),
    async()=>({ok:false,json:async()=>{throw new SyntaxError('private provider response');}}),
    async()=>{throw new Error('private network details');}]) {
    await assert.rejects(fetchDUCMarket({fetcher}),error=>error.message==='Live CoinGecko price unavailable. Please try again shortly.' && !error.marketStatus);
  }
  const abort=Object.assign(new Error('cancelled'),{name:'AbortError'});
  await assert.rejects(fetchDUCMarket({fetcher:async()=>{throw abort;}}),error=>error===abort);
});
test('Merchant catalog DUC estimates require configured mainnet DUC acceptance',()=>{
  const pay={enabled:true,wallet_address:'merchant-wallet',network:'mainnet',accepted_token:'DUC'};
  assert.equal(merchantAcceptsDUC({solana_pay:pay}),true);
  assert.equal(merchantAcceptsDUC({solana_pay:{...pay,accepted_token:'CUSTOM',custom_token_mint:DUC_MINT}}),true);
  for(const changed of [{enabled:false},{wallet_address:''},{network:'devnet'},{accepted_token:'USDC'},{accepted_token:'CUSTOM',custom_token_mint:'other'}])assert.equal(merchantAcceptsDUC({solana_pay:{...pay,...changed}}),false);
});
import {paymentQuoteState,assertPaymentQuoteOpen,canReplacePaymentQuote} from '../../src/lib/paymentQuoteExpiry.js';
import fs from 'node:fs';
import vm from 'node:vm';

test('a still-fresh live quote takes precedence over a historical error status',()=>{
  const source=fs.readFileSync(new URL('../../src/lib/useDUCMarket.js',import.meta.url),'utf8');
  const query={data:market,error:{marketStatus:parseDUCMarketStatus(inactiveStatus(),now)}};
  let clock=now;
  const context=vm.createContext({useState:()=>[clock,()=>{}],useEffect(){},useQuery:()=>query,usableDUCMarket,fetchDUCMarket,Date});
  vm.runInContext(source.slice(source.indexOf('export function')).replace('export function','function'),context);
  const live=context.useDUCMarket();assert.equal(live.market,market);assert.equal(live.status,null);
  clock=Date.parse(market.expires_at);
  const expired=context.useDUCMarket();assert.equal(expired.market,null);assert.equal(expired.status.code,'DUC_PRICE_INACTIVE');
  assert.equal(ducEstimate(5,expired.status,clock),null);
});

test('Payment quote countdown expires exactly at the deadline and missing deadlines fail closed',()=>{
  const expiresAt=new Date(now+2000).toISOString();
  assert.deepEqual(paymentQuoteState(expiresAt,now),{expired:false,secondsLeft:2});
  assert.deepEqual(paymentQuoteState(expiresAt,now+2000),{expired:true,secondsLeft:0});
  assert.equal(paymentQuoteState(undefined,now).expired,true);
  assert.throws(()=>assertPaymentQuoteOpen(expiresAt,now+2000),/expired/);
  assert.equal(canReplacePaymentQuote({expiresAt,checkedExpired:true,noPaymentSent:true},now),false);
  for(const flags of [{checkedExpired:false,noPaymentSent:true},{checkedExpired:true,noPaymentSent:false}])assert.equal(canReplacePaymentQuote({expiresAt,...flags},now+3000),false);
  assert.equal(canReplacePaymentQuote({expiresAt,checkedExpired:true,noPaymentSent:true},now+3000),true);
});

test('An expired subscription wallet link cannot open even before the UI timer rerenders',()=>{
  const source=fs.readFileSync(new URL('../../src/components/payment/DUCSubscriptionCheckout.jsx',import.meta.url),'utf8');
  const code=source.slice(source.indexOf(' function openWallet('),source.indexOf('\n return <section'));
  const errors=[];let prevented=0;
  const context=vm.createContext({quote:{expires_at:new Date(Date.now()-1).toISOString()},assertPaymentQuoteOpen,setError:e=>errors.push(e)});
  vm.runInContext(code,context);context.openWallet({preventDefault:()=>prevented++});
  assert.equal(prevented,1);assert.match(errors[0],/expired/);
});

test('An expired Solana payment link cannot be copied from a stale UI event',()=>{
  const source=fs.readFileSync(new URL('../../src/components/customer-display/SolanaPayScreen.jsx',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('  const handleCopyUrl ='),source.indexOf('  const progress ='));
  let copied=0;const errors=[];
  const context=vm.createContext({expiresAt:new Date(Date.now()-1).toISOString(),assertPaymentQuoteOpen,setError:e=>errors.push(e),navigator:{clipboard:{writeText:()=>copied++}}});
  vm.runInContext(code+'\nglobalThis.copy=handleCopyUrl;',context);context.copy();
  assert.equal(copied,0);assert.match(errors[0],/expired/);
});

test('Expired Chip quote never unlocks or signs; expiry during unlock blocks submission',async()=>{
  const source=fs.readFileSync(new URL('../../src/components/merchant/ChipCheckout.jsx',import.meta.url),'utf8');
  const code=source.slice(source.indexOf(' async function approve()'),source.indexOf(' if(!user)'));
  async function attempt(expiredInitially){
    const expiry=Date.now()+5000;let time=expiredInitially?expiry:expiry-1000;const calls={unlocks:0,signs:0,submits:0};
    const context=vm.createContext({order:{expires_at:new Date(expiry).toISOString(),wallet:'wallet',id:'purchase',transaction:'transaction'},user:{id:'owner'},password:'local-only',
      assertPaymentQuoteOpen:at=>assertPaymentQuoteOpen(at,time),getWallet:async()=>({user_id:'owner',backup:{}}),decryptWallet:async()=>{calls.unlocks++;time=expiry;return {secretKeyB64:'test'};},b64ToBuf:()=>new Uint8Array(64),
      Keypair:{fromSecretKey:()=>({publicKey:{toBase58:()=> 'wallet'},secretKey:new Uint8Array(64)})},Transaction:{from:()=>({feePayer:{toBase58:()=> 'wallet'},partialSign:()=>calls.signs++,serialize:()=>new Uint8Array()})},bytes:()=>new Uint8Array(),b64:()=>'',
      setPassword(){},setOrder(){},openTILL:{chipPurchaseAction:async()=>{calls.submits++;return {order:{}};}}});
    vm.runInContext(code,context);await assert.rejects(context.approve(),/expired/);return calls;
  }
  assert.deepEqual(await attempt(true),{unlocks:0,signs:0,submits:0});
  assert.deepEqual(await attempt(false),{unlocks:1,signs:0,submits:0});
});
