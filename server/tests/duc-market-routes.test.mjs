import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import router from '../duc-market-routes.js';
import {DUC_MINT} from '../duc-market-price.js';

test('public route serves the latest available rate with trade age and bounded quote expiry',async()=>{
  const nativeFetch=globalThis.fetch,oldMint=process.env.DUC_MINT_ADDRESS;
  process.env.DUC_MINT_ADDRESS=DUC_MINT;
  const at=Math.floor((Date.now()-8*24*3600000)/1000);let calls=0;
  globalThis.fetch=async url=>{
    calls++;
    const historical=String(url).includes('include_inactive_source=true');
    return {ok:true,json:async()=>({data:{type:'simple_token_price',attributes:{token_prices:{[DUC_MINT]:historical?'0.0009':null},...(historical?{last_trade_timestamp:{[DUC_MINT]:at}}:{})}}})};
  };
  const app=express();app.use(router);const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const url=`http://127.0.0.1:${server.address().port}/api/public/duc-price`;
    const responses=await Promise.all(Array.from({length:8},()=>nativeFetch(url)));
    for(const response of responses){
      assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal(response.headers.get('retry-after'),null);
      const body=await response.json();assert.equal(body.available,true);assert.equal(body.price_status,'retained');assert.equal(body.refresh_interval_seconds,30);
      assert.equal(body.last_trade_at,new Date(at*1000).toISOString());
      assert.equal(body.usd_per_duc,'0.0009');assert.ok(Date.parse(body.expires_at)>Date.now());
      assert.equal(body.pricing_policy,'last_available_coingecko');assert.ok(Date.parse(body.next_check_at)>Date.now());
    }
    assert.equal(calls,1);
  }finally{
    globalThis.fetch=nativeFetch;if(oldMint===undefined)delete process.env.DUC_MINT_ADDRESS;else process.env.DUC_MINT_ADDRESS=oldMint;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
});
