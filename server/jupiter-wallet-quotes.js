import {ASSETS,jupiterAmount,tokenDisplay} from '../shared/wallet-funding.js';
import {requireJupiterSwap} from './jupiter-swap-policy.js';
import {fail} from './workflow-store.js';

// Quote-only requests. No wallet addresses, transaction data or signing material leave the wallet.
export function createJupiterQuotes({db,env=process.env,fetchImpl=globalThis.fetch,now=Date.now}={}){
  const cache=new Map();
  let next=0;
  return async function quote(req) {
    const version=await requireJupiterSwap(db);
    const {from,to,amount,...other}=req.body||{};
    if(Object.keys(other).length)throw fail(400,'Only a token pair and amount are accepted.');
    let raw;
    try{raw=jupiterAmount(from,to,amount);}catch(e){throw fail(400,e.message);}
    const id=version+'-'+from+'-'+to+'-'+raw;
    const hit=cache.get(id);
    if(hit&&hit.expires>now())return hit.value;
    if(next>now())throw fail(429,'Please wait a few seconds before requesting another quote.');
    const headers={Accept:'application/json'};
    if(env.JUPITER_API_KEY)headers['x-api-key']=env.JUPITER_API_KEY;
    next=now()+(env.JUPITER_API_KEY?120:2100);
    const params=new URLSearchParams({inputMint:ASSETS[from].mint,outputMint:ASSETS[to].mint,amount:raw});
    let value;
    try{
      const response=await fetchImpl('https://api.jup.ag/swap/v2/order?'+params,{headers,redirect:'error',signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(data?.inputMint!==ASSETS[from].mint||data.outputMint!==ASSETS[to].mint||data.inAmount!==raw||
        data.transaction||data.errorCode||data.error)throw Error();
      value={success:true,from,to,input:raw,output:tokenDisplay(to,data.outAmount),quote_only:true};
    }catch{throw fail(503,'No verified Jupiter quote is available for this pair and amount right now.');}
    if(await requireJupiterSwap(db)!==version)throw fail(409,'Jupiter Swap settings changed. Request a fresh quote.');
    if(cache.size>=200)cache.delete(cache.keys().next().value);
    cache.set(id,{expires:now()+8000,value});
    return value;
  };
}
export const jupiterQuote=createJupiterQuotes();
