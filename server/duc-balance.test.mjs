import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {Connection} from '@solana/web3.js';
import router from './solana-read-workflows.js';
import pool from './db.js';

test('DUC endpoint sums mint accounts and reports RPC failures instead of zero',async()=>{
 const query=pool.query,read=Connection.prototype.getParsedTokenAccountsByOwner;
 const mint='HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
 let mode='funded';
 pool.query=async()=>[[{id:'settings',record_json:{verified_duc_mint:mint}}]];
 Connection.prototype.getParsedTokenAccountsByOwner=async(owner,filter)=>{
  assert.equal(filter.mint.toBase58(),mint);
  if(mode==='fail')throw Error('RPC unavailable');
  const amounts=mode==='zero'?[]:['499.5','0.5'];
  return {value:amounts.map(uiAmountString=>({account:{data:{parsed:{info:{tokenAmount:{uiAmountString}}}}}}))};
 };
 const app=express();app.use(express.json());app.use(router);
 app.use((error,req,res,next)=>res.status(error.status||503).json({error:'Lookup unavailable'}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const request=async address=>{
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/functions/getDucBalance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address})});
  return {status:response.status,data:await response.json()};
 };
 try {
  const address='3pSPrMvhSUadobsoSfCBVicCbdkTXFFbHcRJZcgQSMPF';
  assert.equal((await request(address)).data.ducBalance,500);
  mode='zero';assert.equal((await request(address)).data.ducBalance,0);
  mode='fail';const failed=await request(address);assert.equal(failed.status,503);assert.equal(failed.data.ducBalance,undefined);
  assert.equal((await request('invalid')).status,400);
 } finally {pool.query=query;Connection.prototype.getParsedTokenAccountsByOwner=read;await new Promise(resolve=>server.close(resolve));await pool.end();}
});
