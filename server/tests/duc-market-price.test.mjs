import test from 'node:test';
import assert from 'node:assert/strict';
import {DUC_MINT,DUC_REFRESH_MS,parseDUCMarketPrice,restoreDUCPrice,createDUCPriceService,usdToDUCRaw,ducRawToUsd,ducPerUSD} from '../duc-market-price.js';
import {assertFreshDUCQuote} from '../duc-quote-policy.js';
const body=(price='0.0009075667457',extra={})=>({data:{type:'simple_token_price',attributes:{token_prices:{[DUC_MINT]:price},...extra}}});
const start=Date.parse('2026-11-23T17:00:00Z');
const trade=(at,price='0.001')=>body(price,{last_trade_timestamp:{[DUC_MINT]:at/1000}});
test('CoinGecko extended decimal precision is retained exactly for integer token conversion',()=>{
 const price='0.0183283425325172991614654149363760954112281847504575592940039842';
 const q=parseDUCMarketPrice(body(price),{now:start});assert.equal(q.usd_per_duc,price);
 const denominator=10n**BigInt(price.split('.')[1].length),numerator=BigInt(price.replace('.',''));
 const expected=(denominator*1000000n+numerator-1n)/numerator;
 assert.equal(usdToDUCRaw('1',6,q),expected);assert.equal(restoreDUCPrice(q,start).usd_per_duc,price);
 assert.throws(()=>parseDUCMarketPrice(body('0.'+'1'.repeat(129)),{now:start}),e=>e.status===503);
});
test('exact mint and positive price required; old trades retain truthful timestamps',()=>{
 for(const b of [body(null),body('0'),body('-1'),body('NaN'),body('Infinity'),body('1e99'),{data:{type:'simple_token_price',attributes:{token_prices:{DUC:'2'}}}}])assert.throws(()=>parseDUCMarketPrice(b),e=>e.status===503);
 for(const timestamp of [(start+120000)/1000,'bad',0])assert.throws(()=>parseDUCMarketPrice(body('1',{last_trade_timestamp:{[DUC_MINT]:timestamp}}),{now:start}),e=>e.status===503);
 const at=start-8*24*3600000,q=parseDUCMarketPrice(trade(at),{now:start});assert.equal(q.last_trade_at,new Date(at).toISOString());assert.equal(q.price_status,'retained');assert.equal(q.available,true);assert.equal(Date.parse(q.expires_at)-start,90000);assert.ok(Object.isFrozen(q));
});
test('payment rounds up, dispenser down, and fractional-cent values remain exact',()=>{
 const market={usd_per_duc:'3'};assert.equal(usdToDUCRaw('1',6,market),333334n);assert.equal(usdToDUCRaw('1',6,market,'floor'),333333n);
 const tiny={usd_per_duc:'0.0009075667457'};assert.equal(ducRawToUsd(1000000000n,9,tiny),'0.0009075667457');assert.equal(ducRawToUsd(5000000000000n,9,tiny),'4.5378337285');assert.equal(usdToDUCRaw('0',9,tiny),0n);assert.equal(ducPerUSD({usd_per_duc:'0.25'}),'4');assert.throws(()=>usdToDUCRaw('-1',9,tiny));assert.throws(()=>usdToDUCRaw('100000000000000000000',9,tiny));
});
test('concurrent calls share one fetch and changed prices appear after 30 seconds',async()=>{
 let now=start,calls=0,price='0.001';const get=createDUCPriceService({clock:()=>now,env:{},fetcher:async(url,options)=>{calls++;assert.match(url,/include_inactive_source=true/);assert.equal(options.redirect,'error');return {ok:true,json:async()=>body(price)};}});
 const results=await Promise.all(Array.from({length:20},()=>get()));assert.equal(calls,1);assert.deepEqual(results[0],results[19]);now+=DUC_REFRESH_MS-1;await get();assert.equal(calls,1);now++;price='0.002';const q=await get();assert.equal(calls,2);assert.equal(q.usd_per_duc,price);assert.equal(q.observed_at,new Date(now).toISOString());assert.equal(q.refresh_interval_seconds,30);
});
test('network outages and invalid responses hold the verified rate without relabelling its age',async()=>{
 let now=start,mode='good';const get=createDUCPriceService({clock:()=>now,env:{},fetcher:async()=>{if(mode==='down')throw Error('private provider body');return {ok:true,json:async()=>mode==='bad'?body('NaN'):body('0.001')};}});
 const first=await get();for(const failure of ['down','bad']){mode=failure;now+=DUC_REFRESH_MS;const q=await get();assert.equal(q.available,true);assert.equal(q.price_status,'retained');assert.equal(q.refresh_status,'unavailable');assert.equal(q.observed_at,first.observed_at);assert.equal(usdToDUCRaw('1',6,q),1000000000n);}
 now+=7*24*3600000;const q=await get();assert.equal(q.usd_per_duc,first.usd_per_duc);assert.equal(q.quote_issued_at,new Date(now).toISOString());assert.ok(!JSON.stringify(q).includes('private provider'));
});
test('rate limits honor Retry-After while keeping the last available price',async()=>{
 for(const retryAfter of ['120',new Date(start+150000).toUTCString()]){let now=start,calls=0;const get=createDUCPriceService({clock:()=>now,env:{},fetcher:async()=>{calls++;return calls===1?{ok:true,json:async()=>body()}:{ok:false,status:429,headers:{get:()=>retryAfter}};}});
 const first=await get();now+=DUC_REFRESH_MS;const q=await get();assert.equal(q.usd_per_duc,first.usd_per_duc);assert.equal(q.refresh_status,'rate_limited');assert.equal(Date.parse(q.next_check_at),start+150000);now=start+149999;await get();assert.equal(calls,2);now++;await get();assert.equal(calls,3);}
});
test('without any verified provider or saved value the service never invents a price',async()=>{
 let now=start,calls=0;const get=createDUCPriceService({clock:()=>now,env:{},fetcher:async()=>{calls++;return {ok:true,json:async()=>body(null)};}});await assert.rejects(get(),e=>e.status===503);await assert.rejects(get());assert.equal(calls,1);now+=DUC_REFRESH_MS;await assert.rejects(get());assert.equal(calls,2);
});
test('persisted rates survive restart without extending existing payment quotes',async()=>{
 let saved=null,now=start;const store={load:async()=>saved,save:async q=>{saved=JSON.parse(JSON.stringify(q));}};
 const first=createDUCPriceService({clock:()=>now,env:{},store,fetcher:async()=>({ok:true,json:async()=>trade(start-8*24*3600000)})});const old=await first();assertFreshDUCQuote(old,now);now+=24*3600000;
 const restarted=createDUCPriceService({clock:()=>now,env:{},store,fetcher:async()=>{throw Error('offline');}});const q=await restarted();assert.equal(q.usd_per_duc,old.usd_per_duc);assert.equal(q.observed_at,old.observed_at);assert.equal(q.last_trade_at,old.last_trade_at);assert.equal(Date.parse(q.expires_at),now+90000);assertFreshDUCQuote(q,now);assert.throws(()=>assertFreshDUCQuote(old,now),e=>e.code==='DUC_QUOTE_EXPIRED');
});
test('corrupt cache or wrong mint cannot enable a conversion',async()=>{
 const record=parseDUCMarketPrice(trade(start-1000),{now:start});for(const change of [{mint:'other'},{source:'fixed'},{provider:'other'},{usd_per_duc:'-1'},{observed_at:'bad'},{observed_at:new Date(start+120000).toISOString()},{last_trade_at:'bad'}])assert.equal(restoreDUCPrice({...record,...change},start),null);
 let calls=0;const get=createDUCPriceService({clock:()=>start,env:{DUC_MINT_ADDRESS:'other'},store:{load:async()=>record},fetcher:async()=>{calls++;}});await assert.rejects(get(),e=>e.status===503);assert.equal(calls,0);
});
test('older fallback trades cannot roll back the retained price',async()=>{
 let now=start,calls=0;const get=createDUCPriceService({clock:()=>now,env:{},fetcher:async()=>({ok:true,json:async()=>++calls===1?trade(start-1000,'0.002'):trade(start-2000,'0.001')})});await get();now+=DUC_REFRESH_MS;assert.equal((await get()).usd_per_duc,'0.002');
});
test('provider credentials stay out of fallback requests and persisted rates',async()=>{
 const seen=[];let saved;const get=createDUCPriceService({clock:()=>start,env:{COINGECKO_PRO_API_KEY:'secret-value'},store:{load:async()=>null,save:async q=>{saved=q;}},fetcher:async(url,options)=>{seen.push({url,options});return {ok:seen.length>1,json:async()=>body()};}});
 const q=await get();assert.equal(q.provider,'geckoterminal');assert.equal(seen.length,2);assert.match(seen[0].url,/^https:\/\/pro-api\.coingecko\.com\//);assert.ok(!seen[0].url.includes('secret-value'));assert.equal(seen[0].options.headers['x-cg-pro-api-key'],'secret-value');assert.ok(!JSON.stringify(seen[1]).includes('secret-value'));assert.ok(!JSON.stringify({q,saved}).includes('secret-value'));
});
