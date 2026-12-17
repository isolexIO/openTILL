import test from 'node:test';
import assert from 'node:assert/strict';
import {createJupiterQuotes} from '../jupiter-wallet-quotes.js';
import {ASSETS,jupiterAmount,tokenDisplay,jupiterURL} from '../../shared/wallet-funding.js';
const db={query:async()=>[[{record_json:{enabled:true,version:1}}]]};
const req={body:{from:'USDC',to:'DUC',amount:'10.00'}};
const fixture={inputMint:ASSETS.USDC.mint,outputMint:ASSETS.DUC.mint,inAmount:'10000000',outAmount:'51723456',transaction:null};
test('Jupiter quotes are mint-bound, exact, cached briefly and contain no address or transaction',async()=>{
  const calls=[];
  const quote=createJupiterQuotes({db,env:{},fetchImpl:async url=>{calls.push(url);return {ok:true,json:async()=>fixture};}});
  const data=await quote(req);
  assert.deepEqual(data,{success:true,from:'USDC',to:'DUC',output:'51.723456',input:'10000000',quote_only:true});
  await quote(req);
  assert.equal(calls.length,1);
  assert.deepEqual([...new URL(calls[0]).searchParams.keys()],['inputMint','outputMint','amount']);
  assert.ok(jupiterURL('USDC','DUC').includes(fixture.inputMint+'-'+fixture.outputMint));
  assert.equal(tokenDisplay('SOL','1'),'0.000000001');
  assert.equal(tokenDisplay('USDC','1000000'),'1');
});
test('invalid precision, unwanted signing inputs, stale or substituted quotes fail closed',async()=>{
  for(const value of ['1e3','-1','0','0.0000001','1.0.2'])assert.throws(()=>jupiterAmount('DUC','SOL',value));
  assert.throws(()=>jupiterAmount('DUC','DUC','10'));
  assert.throws(()=>jupiterURL('SOL','OTHER'));
  assert.throws(()=>jupiterAmount(['USDC'],'SOL','10'));
  assert.throws(()=>jupiterURL('SOL',['DUC']));
  await assert.rejects(createJupiterQuotes({db})({body:{...req.body,taker:'wallet'}}));
  for (const delta of [{inAmount:'1'},{outAmount:'0'},{transaction:'sign'},{inputMint:'other'},{outputMint:'other'}]){
    await assert.rejects(createJupiterQuotes({db,fetchImpl:async()=>({ok:true,json:async()=>({...fixture,...delta})})})(req));
  }
});
