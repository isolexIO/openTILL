// Read-only valuation of the DUC/USDC Raydium CPMM. Never build or sign a swap here.
import bs58 from 'bs58';
export const POOL = 'XRsc29bsiam8ptTKFkBma9egXJs87GxD9o4pR4S61wa';
export const DUC = 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const CPMM = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C';
const AUTHORITY = 'GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL';
const VAULTS = ['2241QdcbMMWQ644AxejGUJgx1w6xw6KrECZZVS6zVC1c','9CsXy53mcBPFCzaT8GQc9tphADUpckdcXHZ7ZTjGmHHV'];
const PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const iso = ms => new Date(ms).toISOString();
const address = (buf,offset) => bs58.encode(buf.subarray(offset,offset+32));
function requireValid(condition) {
  if (!condition) throw new Error('DUC market verification failed');
}
function recent(seconds,now,maxAge) {
  return Number.isSafeInteger(seconds) && seconds*1000 <= now+5000 && seconds*1000 >= now-maxAge;
}
function account(item, owner, length) {
  requireValid(item?.owner===owner && item.executable===false && item.data?.[1]==='base64');
  const bytes=Buffer.from(item.data[0],'base64');
  requireValid(bytes.length===length);
  return bytes;
}

// Raydium CP-Swap PoolState::vault_amount_without_fee. Both mints have six decimals.
// https://github.com/raydium-io/raydium-cp-swap/blob/master/programs/cp-swap/src/states/pool.rs
export function poolBalances(accounts, blockTime) {
  const pool=account(accounts[0],CPMM,637);
  requireValid(pool.subarray(0,8).toString('hex')==='f7ede3f5d7c3de46' && !(pool[329]&4)
    && pool[331]===6 && pool[332]===6 && pool.readBigUInt64LE(333)>0n && pool.readBigUInt64LE(373)<=BigInt(blockTime));
  return [USDC,DUC].map((mint,i)=>{
    const vault=account(accounts[i+1],PROGRAMS[i],i===0?165:178);
    requireValid(address(pool,72+32*i)===VAULTS[i] && address(pool,168+32*i)===mint
      && address(pool,232+32*i)===PROGRAMS[i] && address(vault,0)===mint
      && address(vault,32)===AUTHORITY && vault[108]===1);
    const available=[341,357,397].reduce((net,offset)=>net-pool.readBigUInt64LE(offset+8*i),vault.readBigUInt64LE(64));
    requireValid(available>0n);
    return available;
  });
}
function checkSwap(quote,inputMint,outputMint,amount) {
  const swap=quote?.data, path=swap?.routePlan;
  requireValid(quote?.success===true && swap?.swapType==='BaseIn' && swap.inputMint===inputMint
    && swap.outputMint===outputMint && swap.inputAmount===amount && swap.actualInputAmount===amount
    && Array.isArray(path) && path.length===1 && path[0].poolId===POOL
    && path[0].inputMint===inputMint && path[0].outputMint===outputMint
    && /^[1-9]\d{0,19}$/.test(swap.outputAmount));
  return BigInt(swap.outputAmount);
}
async function usdReference(get,clock) {
  // Both paths require timestamps and a near-peg price. Never assume a dollar.
  const [book,coin]=await Promise.all([
    get('https://api.kraken.com/0/public/Depth?pair=USDCUSD&count=1').catch(()=>null),
    get('https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd&include_last_updated_at=true').catch(()=>null),
  ]);
  const now=clock(),pair=book?.result?.USDCUSD, cg=coin?.['usd-coin'];
  const ask=pair?.asks?.[0],bid=pair?.bids?.[0];
  const freshBook=book?.error?.length===0 && recent(ask?.[2],now,60000) && recent(bid?.[2],now,60000);
  const freshCoin=recent(cg?.last_updated_at,now,120000);
  requireValid(freshBook||freshCoin);
  if(freshBook) {
    const a=Number(ask[0]),b=Number(bid[0]);
    requireValid(a>=b && a-b<=0.002 && a<=1.01 && b>=0.99 && Number(ask[1])>0 && Number(bid[1])>0);
    if(freshCoin) requireValid(Math.abs((a+b)/2-Number(cg.usd))<=0.003);
    return {provider:'Kraken',usd:((a+b)/2).toFixed(10),time:Math.min(ask[2],bid[2])};
  }
  requireValid(typeof cg.usd==='number' && cg.usd>=0.99 && cg.usd<=1.01);
  return {provider:'CoinGecko',usd:cg.usd.toFixed(10),time:cg.last_updated_at};
}

export async function readDUCPool({fetcher=fetch,clock=Date.now,rpcUrl='https://api.mainnet-beta.solana.com'}={}) {
  const signal=AbortSignal.timeout(6500);
  async function get(url,options={}) {
    const r=await fetcher(url,{...options,signal,redirect:'error',cache:'no-store'});
    requireValid(r.ok);
    return r.json();
  }
  async function rpc(method,params) {
    const result=await get(rpcUrl,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    requireValid(!result.error && result.id===1 && result.jsonrpc==='2.0');
    return result.result;
  }
  const swap=(from,to,amount)=>get('https://transaction-v1.raydium.io/compute/swap-base-in?'+
    new URLSearchParams({inputMint:from,outputMint:to,amount,slippageBps:'50',txVersion:'V0'}))
    .then(data=>checkSwap(data,from,to,amount));
  const reserves=async()=>{
    const response=await rpc('getMultipleAccounts',[[POOL,...VAULTS],{encoding:'base64',commitment:'finalized'}]);
    const slot=response?.context?.slot;
    requireValid(Number.isSafeInteger(slot)&&slot>0);
    const time=await rpc('getBlockTime',[slot]);
    requireValid(recent(time,clock(),30000));
    return {slot,time,amounts:poolBalances(response.value,time)};
  };
  const [{slot,time,amounts:[usdc,duc]},buy,sell,ref]=await Promise.all([
    reserves(),swap(USDC,DUC,'5000'),swap(DUC,USDC,'100000'),usdReference(get,clock)
  ]);
  // Each direct quote must bracket the fee-adjusted reserve price within 1%.
  const now=clock();
  requireValid(recent(time,now,30000) && !signal.aborted
    && buy*usdc<=5000n*duc && buy*usdc*100n>=5000n*duc*99n
    && sell*duc<=100000n*usdc && sell*duc*100n>=100000n*usdc*99n);
  const scaled=usdc*BigInt(ref.usd.replace('.',''))*10n**14n/duc;
  requireValid(scaled>0n);
  const parts=scaled.toString().padStart(25,'0');
  const price=parts.slice(0,-24)+'.'+parts.slice(-24).replace(/0+$/,'').padEnd(1,'0');
  return Object.freeze({available:false,price_status:'reference',mint:DUC,pool:POOL,source:'raydium_cpmm',provider:'raydium',
    source_name:'Raydium spot × '+ref.provider+' USDC/USD',source_url:'https://solscan.io/account/'+POOL,
    observed_at:iso(now),slot,slot_time:iso(time*1000),usdc_usd:ref.usd,usdc_observed_at:iso(ref.time*1000),
    usdc_reserve_raw:String(usdc),duc_reserve_raw:String(duc),usd_per_duc:price,price_usd:Number(price),
    change_24h:null,last_trade_at:null,low_liquidity:usdc<10000000000n});
}

// A separate, display-only cache. Neither a saved observation nor a pool
// quote may ever be returned by the financial price service.
function asReference(raw,now) {
  if(raw?.mint!==DUC || raw.pool!==POOL || raw.source!=='raydium_cpmm' || raw.provider!=='raydium'
    || !['Raydium spot × Kraken USDC/USD','Raydium spot × CoinGecko USDC/USD'].includes(raw.source_name)
    || !(Number(raw.usd_per_duc)>0 && Number.isFinite(Number(raw.usd_per_duc)))
    || !/^\d{1,20}(\.\d{1,24})?$/.test(raw.usd_per_duc) || !/^[1-9]\d{0,19}$/.test(raw.usdc_reserve_raw)
    || !Number.isSafeInteger(raw.slot) || raw.slot<=0) return null;
  const at=Date.parse(raw.observed_at),block=Date.parse(raw.slot_time),usd=Date.parse(raw.usdc_observed_at);
  if(!(at>0 && at<=now+5000 && block>=at-30000 && block<=at+5000 && usd>=at-130000 && usd<=at+5000))return null;
  return Object.freeze({available:false,price_status:'reference',source:'raydium_cpmm',provider:'raydium',
    source_name:raw.source_name,source_url:'https://solscan.io/account/'+POOL,mint:DUC,pool:POOL,
    usd_per_duc:raw.usd_per_duc,observed_at:iso(at),expires_at:iso(at+30000),slot:raw.slot,
    slot_time:iso(block),usdc_observed_at:iso(usd),usdc_reserve_raw:raw.usdc_reserve_raw,
    low_liquidity:BigInt(raw.usdc_reserve_raw)<10000000000n});
}
export function createDUCReferenceService({read=readDUCPool,store=null,clock=Date.now}={}) {
  let last=null,ready=false,pending=null,failed=false;
  function latest(){
    return last && {...last,stale:failed || clock()>=Date.parse(last.expires_at)};
  }
  async function refresh(){
    if(!ready){
      if(store)last=asReference(await store.load().catch(()=>null),clock());
      ready=true;
    }
    try {
      const current=asReference(await read(),clock());
      if(!current || Date.parse(current.expires_at)<=clock() || current.slot<=(last?.slot??0))throw new Error('Not a fresh observation');
      last=current;failed=false;
      if(store)await store.save(last).catch(()=>console.error('DUC display history unavailable.'));
    } catch { failed=true; }
    return latest();
  }
  return {latest,update(){
    if(pending)return pending;
    pending=refresh().finally(()=>{pending=null;});
    return pending;
  }};
}
