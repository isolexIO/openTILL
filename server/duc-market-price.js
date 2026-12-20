// Hold the last verified CoinGecko rate until the provider supplies a new one.
// Rate age and refresh status remain explicit; each payment still expires.
import {createDUCPriceFileStore} from './duc-price-store.js';
export const DUC_MINT = 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
export const DUC_SOURCE_URL = `https://www.geckoterminal.com/solana/tokens/${DUC_MINT}`;
export const DUC_REFRESH_MS = 30_000;
const VALID_MS = 90_000;
const RETRY_MS = 60_000;
const U64 = (1n << 64n) - 1n;
const unavailable = () => Object.assign(new Error('Live CoinGecko DUC pricing is unavailable. Try again shortly.'), {status:503,code:'DUC_PRICE_UNAVAILABLE'});

export function decimalParts(value) {
  const text=String(value ?? '').trim();
  const match=/^(\d{1,40})(?:\.(\d{1,128}))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text);
  if(!match) throw new Error('Invalid non-negative decimal amount');
  const exponent=Number(match[3]||0), scale=(match[2]||'').length-exponent;
  if(Math.abs(scale)>128 || Math.abs(exponent)>40) throw new Error('Decimal amount outside supported precision');
  const digits=BigInt(match[1]+(match[2]||''));
  return scale<0 ? {numerator:digits*10n**BigInt(-scale),denominator:1n} : {numerator:digits,denominator:10n**BigInt(scale)};
}
function ratioString(numerator,denominator,places=24) {
  const whole=numerator/denominator,remainder=numerator%denominator;
  if(!remainder)return String(whole);
  const fraction=(remainder*10n**BigInt(places)/denominator).toString().padStart(places,'0').replace(/0+$/,'');
  return fraction?`${whole}.${fraction}`:String(whole);
}
function priceParts(market) {
  if(market?.available===false||market?.price_status==='reference'||market?.source==='raydium_cpmm')throw unavailable();
  if(market?.price_status==='retained' && (market.source!=='coingecko_onchain'||market.mint!==DUC_MINT||market.pricing_policy!=='last_available_coingecko'))throw unavailable();
  const p=decimalParts(market?.usd_per_duc);
  if(p.numerator<=0n)throw unavailable();
  return p;
}
export function usdToDUCRaw(usd,decimals,market,rounding='ceil') {
  if(!Number.isInteger(decimals)||decimals<0||decimals>9||!['ceil','floor'].includes(rounding))throw new Error('Invalid DUC precision or rounding');
  const a=decimalParts(usd),p=priceParts(market);
  const n=a.numerator*p.denominator*10n**BigInt(decimals),d=a.denominator*p.numerator;
  const raw=rounding==='ceil'?(n+d-1n)/d:n/d;
  if(raw>U64)throw Object.assign(new Error('DUC amount exceeds token transfer limits'),{status:400});
  return raw;
}
export function ducRawToUsd(raw,decimals,market) {
  if(!Number.isInteger(decimals)||decimals<0||decimals>9)throw new Error('Invalid DUC precision');
  const n=BigInt(raw),p=priceParts(market);
  if(n<0n||n>U64)throw new Error('Invalid DUC amount');
  return ratioString(n*p.numerator,10n**BigInt(decimals)*p.denominator);
}
export function ducPerUSD(market) {const p=priceParts(market);return ratioString(p.denominator,p.numerator);}

export function parseDUCMarketPrice(body,{now=Date.now(),provider='geckoterminal'}={}) {
  if(body?.data?.type!=='simple_token_price')throw unavailable();
  const attrs=body.data.attributes,price=attrs?.token_prices?.[DUC_MINT];
  let value;try{value=decimalParts(price);}catch{throw unavailable();}
  if(value.numerator<=0n||!Number.isFinite(Number(price))||Number(price)<=0)throw unavailable();
  const stamp=attrs.last_trade_timestamp?.[DUC_MINT];
  // If provided, distinguish the actual last trade from the retrieval timestamp.
  let lastTrade=null;
  if(stamp!=null){const at=Number(stamp)*1000;if(!Number.isFinite(at)||at<=0||at>now+60_000)throw unavailable();lastTrade=new Date(at).toISOString();}
  const delta=attrs.h24_price_change_percentage?.[DUC_MINT];
  return Object.freeze({available:true,mint:DUC_MINT,usd_per_duc:ratioString(value.numerator,value.denominator,128),price_usd:Number(price),source:'coingecko_onchain',provider,source_name:'CoinGecko (GeckoTerminal)',source_url:DUC_SOURCE_URL,observed_at:new Date(now).toISOString(),expires_at:new Date(now+VALID_MS).toISOString(),last_trade_at:lastTrade,price_status:lastTrade&&now-Date.parse(lastTrade)>24*60*60*1000?'retained':'current',change_24h:delta!=null&&delta!==''&&Number.isFinite(Number(delta))?Number(delta):null});
}

function retryDelay(response,now) {
  const value=response.headers?.get?.('retry-after');
  if(!value)return RETRY_MS;
  const delay=/^\d+(?:\.\d+)?$/.test(value)?Number(value)*1000:Date.parse(value)-now;
  return Number.isFinite(delay)?Math.max(RETRY_MS,delay):RETRY_MS;
}

export function restoreDUCPrice(record,now=Date.now()) {
  if(record?.mint!==DUC_MINT||record.source!=='coingecko_onchain'||!['geckoterminal','coingecko'].includes(record.provider))return null;
  const observed=Date.parse(record.observed_at),traded=record.last_trade_at==null?null:Date.parse(record.last_trade_at);
  if(!Number.isFinite(observed)||observed<=0||observed>now+60_000||traded!==null&&(!Number.isFinite(traded)||traded<=0||traded>observed+60_000))return null;
  try{return parseDUCMarketPrice({data:{type:'simple_token_price',attributes:{token_prices:{[DUC_MINT]:record.usd_per_duc},...(traded!==null?{last_trade_timestamp:{[DUC_MINT]:traded/1000}}:{})}}},{now:observed,provider:record.provider});}catch{return null;}
}

export function createDUCPriceService({fetcher=(...args)=>fetch(...args),clock=Date.now,env=process.env,store=null}={}) {
  let cached=null,inflight=null,initialized=null,nextCheck=0,lastChecked=null,lastFailure=null;
  const cooldowns=new Map();
  async function initialize(){
    if(!initialized)initialized=(async()=>{if(store)cached=restoreDUCPrice(await store.load().catch(()=>null),clock());})();
    await initialized;
  }
  function snapshot(){
    const now=clock(),oldTrade=cached.last_trade_at&&now-Date.parse(cached.last_trade_at)>24*60*60*1000;
    return Object.freeze({...cached,price_status:lastFailure||oldTrade||now-Date.parse(cached.observed_at)>=DUC_REFRESH_MS?'retained':'current',
      pricing_policy:'last_available_coingecko',refresh_status:lastFailure?.code==='DUC_PRICE_RATE_LIMITED'?'rate_limited':lastFailure?'unavailable':'ok',
      last_checked_at:lastChecked?new Date(lastChecked).toISOString():null,next_check_at:new Date(nextCheck).toISOString(),refresh_interval_seconds:DUC_REFRESH_MS/1000,
      // This bounds the newly issued conversion snapshot, not the market's age.
      quote_issued_at:new Date(now).toISOString(),expires_at:new Date(now+VALID_MS).toISOString()});
  }
  async function refresh(){
    const pro=env.COINGECKO_PRO_API_KEY,demo=env.COINGECKO_DEMO_API_KEY||env.COINGECKO_API_KEY;
    const sources=[];
    if(pro||demo)sources.push({url:`https://${pro?'pro-api':'api'}.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/${DUC_MINT}?include_24hr_price_change=true&include_inactive_source=true`,headers:{[pro?'x-cg-pro-api-key':'x-cg-demo-api-key']:pro||demo},provider:'coingecko'});
    sources.push({url:`https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/${DUC_MINT}?include_24hr_price_change=true&include_inactive_source=true`,headers:{accept:'application/json'},provider:'geckoterminal'});
    let rateLimited=false,retryAt=clock()+DUC_REFRESH_MS;
    lastChecked=clock();
    for(const source of sources){
      if((cooldowns.get(source.provider)||0)>clock()){rateLimited=true;retryAt=Math.max(retryAt,cooldowns.get(source.provider));continue;}
      try{
        const response=await fetcher(source.url,{headers:source.headers,redirect:'error',signal:AbortSignal.timeout(8000)});
        if(response.status===429){rateLimited=true;const until=clock()+retryDelay(response,clock());cooldowns.set(source.provider,until);retryAt=Math.max(retryAt,until);}
        if(!response.ok)continue;
        const market=parseDUCMarketPrice(await response.json(),{now:clock(),provider:source.provider});
        // Never replace a newer observed trade with an older one from a fallback.
        if(cached?.last_trade_at && (!market.last_trade_at || Date.parse(market.last_trade_at)<Date.parse(cached.last_trade_at)))continue;
        cached=market;
        nextCheck=clock()+DUC_REFRESH_MS;lastFailure=null;
        if(store)await store.save(cached).catch(()=>console.error('DUC price cache write unavailable; retaining the verified rate in memory.'));
        return snapshot();
      }catch{/* Never publish URLs, headers, keys, or provider error bodies. */}
    }
    const error=unavailable();
    if(rateLimited)Object.assign(error,{code:'DUC_PRICE_RATE_LIMITED',message:'CoinGecko is limiting price requests. The last available DUC rate is retained.'});
    nextCheck=retryAt;error.retry_at=new Date(nextCheck).toISOString();lastFailure=error;
    if(cached)return snapshot();
    throw error;
  }
  return async function getPrice(){
    // A mint configuration error must never reuse a rate for another token.
    if(env.DUC_MINT_ADDRESS&&env.DUC_MINT_ADDRESS!==DUC_MINT)throw unavailable();
    await initialize();
    if(inflight)return inflight;
    if(clock()<nextCheck){if(cached)return snapshot();throw lastFailure||unavailable();}
    inflight=refresh();try{return await inflight;}finally{inflight=null;}
  };
}
export const getDUCMarketPrice=createDUCPriceService({store:process.env.NODE_TEST_CONTEXT?null:createDUCPriceFileStore()});
let refreshTimer=null;
export function startDUCPriceRefresh(){
  if(refreshTimer)return;
  refreshTimer=true;
  const refresh=async()=>{
    let next=Date.now()+DUC_REFRESH_MS;
    try{const quote=await getDUCMarketPrice();next=Date.parse(quote.next_check_at)||next;}
    catch(error){next=Date.parse(error.retry_at)||next;}
    // Schedule from completion/deadline so network latency cannot skip a tick.
    refreshTimer=setTimeout(refresh,Math.max(1000,next-Date.now()));refreshTimer.unref();
  };
  refresh();
}
