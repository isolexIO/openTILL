import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import bs58 from 'bs58';
import {readDUCPool,createDUCReferenceService,POOL,USDC,DUC} from '../duc-pool-price.js';
import {createDUCPriceService,usdToDUCRaw} from '../duc-market-price.js';
import {dispenserQuoteAmounts} from '../duc-dispenser-routes.js';
import {parseDUCMarketStatus,usableDUCMarket,ducEstimate} from '../../src/lib/ducPricing.js';
import db from '../db.js';
after(()=>db.end());

const start=1797554700000;
function fixture(){
  const cp='CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C';
  const programs=['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
  const state=Buffer.alloc(637),vaults=[Buffer.alloc(165),Buffer.alloc(178)];
  const write=(buf,offset,key)=>buf.set(bs58.decode(key),offset);
  state.set(Buffer.from('f7ede3f5d7c3de46','hex'));
  state[331]=state[332]=6;
  state.writeBigUInt64LE(1n,333);
  const raw=[5000000n,100000000n];
  const cfg={now:start,slot:100,bookTime:start/1000,blockTime:start/1000,pool:POOL,slip:0,provider:false,state,vaults};
  const pack=(bytes,owner)=>({owner,executable:false,data:[bytes.toString('base64'),'base64']});
  const fetcher=async (url,opt)=>{
    const ok=data=>({ok:true,json:async()=>data});
    assert.equal(opt.redirect,'error');
    if(opt.method==='POST'){
      const {method,params}=JSON.parse(opt.body);
      if(method==='getBlockTime')return ok({jsonrpc:'2.0',id:1,result:cfg.blockTime});
      assert.equal(method,'getMultipleAccounts');assert.equal(params[0][0],POOL);assert.equal(params[1].commitment,'finalized');
      for(const [i,mint] of [USDC,DUC].entries()){
        write(state,72+32*i,params[0][1+i]);write(state,168+32*i,mint);write(state,232+32*i,programs[i]);
      }
      return ok({jsonrpc:'2.0',id:1,result:{context:{slot:cfg.slot},value:[pack(state,cp),...vaults.map((v,i)=>pack(v,programs[i]))]}});
    }
    if(url.includes('kraken.com'))return ok({error:[],result:{USDCUSD:{asks:[['0.9999','1200',cfg.bookTime]],bids:[['0.9997','1400',cfg.bookTime]]}}});
    if(url.includes('coingecko.com'))return ok(cfg.provider?{'usd-coin':{usd:cfg.provider,last_updated_at:cfg.now/1000}}:{});
    assert.ok(url.startsWith('https://transaction-v1.raydium.io/compute/swap-base-in?'));
    const params=new URL(url).searchParams;
    const inputMint=params.get('inputMint'),outputMint=params.get('outputMint'),inputAmount=params.get('amount');
    return ok({success:true,data:{inputMint,outputMint,inputAmount,actualInputAmount:inputAmount,swapType:'BaseIn',
      outputAmount:String(inputMint===USDC?99500:4975+cfg.slip),routePlan:[{inputMint,outputMint,poolId:cfg.pool}]}});
  };
  for(const [i,mint] of [USDC,DUC].entries()){
    write(vaults[i],0,mint);write(vaults[i],32,'GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL');vaults[i][108]=1;
    vaults[i].writeBigUInt64LE(raw[i]+60000n,64);
    for(const off of [341,357,397])state.writeBigUInt64LE(20000n,off+8*i);
  }
  cfg.read=()=>readDUCPool({fetcher,clock:()=>cfg.now});
  return cfg;
}
test('current spot deducts every fee bucket, validates two swap directions and uses fresh USDC/USD',async()=>{
  const f=fixture(),spot=await f.read();
  assert.equal(spot.usdc_reserve_raw,'5000000');assert.equal(spot.duc_reserve_raw,'100000000');
  assert.equal(spot.usd_per_duc,'0.04999');assert.equal(spot.usdc_usd,'0.9998000000');
  assert.equal(spot.last_trade_at,null);
  f.bookTime-=100;f.provider=0.999;assert.equal((await f.read()).usd_per_duc,'0.04995');
});
test('rejects stale slots, stale USD, depeg, wrong vault, disabled pool, insolvency, quote drift or unrelated route',async()=>{
  for(const upset of [
    f=>f.blockTime-=31,f=>f.bookTime-=90,f=>f.provider=0.96,f=>f.vaults[0][0]^=1,
    f=>f.state[329]=4,f=>f.state.writeBigUInt64LE(6000000n,341),f=>f.slip=-100,f=>f.slip=100,
    f=>f.pool=DUC,f=>f.state[332]=9,f=>f.state[0]=0,f=>f.vaults[1][108]=2
  ]){const f=fixture();upset(f);await assert.rejects(f.read());}
});
test('reference survives provider outages and process restarts with original time and no conversion authority',async()=>{
  const f=fixture();let saved,reads=0;
  const store={save:async value=>{saved=value;},load:async()=>saved};
  const make=()=>createDUCReferenceService({store,clock:()=>f.now,read:()=>{reads++;return f.read();}});
  const service=make();
  const [ref]=await Promise.all(Array.from({length:10},()=>service.update()));
  assert.equal(reads,1);assert.equal(ref.stale,false);assert.equal(ref.available,false);
  assert.equal(ref.usd_per_duc,'0.04999');assert.equal(ref.observed_at,new Date(start).toISOString());
  const status=()=>parseDUCMarketStatus({available:false,mint:DUC,source:'coingecko_onchain',code:'DUC_PRICE_INACTIVE',reference:service.latest()},f.now);
  assert.equal(status().reference,undefined);
  assert.equal(ducEstimate('3',ref,start),null);
  assert.equal(usableDUCMarket(ref,start),false);
  assert.throws(()=>usdToDUCRaw('1',6,ref));
  assert.throws(()=>dispenserQuoteAmounts(1000000n,6,2,ref));
  f.now+=30000;
  assert.equal(service.latest().stale,true);
  assert.deepEqual(await make().update(),{...ref,stale:true});
  f.blockTime+=30;f.slot++;
  assert.equal((await service.update()).stale,false);
  assert.equal(service.latest().slot,101);
  f.pool=USDC;assert.equal((await service.update()).stale,true);
  saved={...saved,mint:USDC};assert.equal(await make().update(),null);
});
test('dispenser and checkout retain the last verified index through outages and resume at the new rate',async()=>{
  let now=start,price='0.05';
  const get=createDUCPriceService({clock:()=>now,env:{},fetcher:async()=>({ok:true,json:async()=>({data:{type:'simple_token_price',attributes:{token_prices:{[DUC]:price}}}})})});
  const market=await get();
  assert.equal(usdToDUCRaw('1',6,market),20000000n);
  assert.deepEqual(dispenserQuoteAmounts(1000000n,6,2,market),{base:20000000n,bonus:400000n,output:20400000n});
  now+=30000;price=null;
  const retained=await get();
  assert.equal(retained.price_status,'retained');
  assert.equal(usableDUCMarket(retained,now),true);
  assert.equal(usdToDUCRaw('1',6,retained),20000000n);
  assert.equal(dispenserQuoteAmounts(1000000n,6,2,retained).output,20400000n);
  assert.throws(()=>usdToDUCRaw('1',6,{...retained,source:'raydium_cpmm'}));
  assert.throws(()=>usdToDUCRaw('1',6,{...retained,pricing_policy:'fixed'}));
  now+=30000;price='0.1';
  assert.equal(usdToDUCRaw('1',6,await get()),10000000n);
});
