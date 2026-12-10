import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import {Connection,PublicKey} from '@solana/web3.js';
import {AccountLayout,TOKEN_PROGRAM_ID} from '@solana/spl-token';
import pool from '../db.js';
import router from '../chip-purchase-routes.js';

test('Chip install route requires the live tenant owner and verified NFT, and audits exact changes',async()=>{
 const wallet='11111111111111111111111111111111',mint='So11111111111111111111111111111111111111112';
 const purchase={id:'p1',merchant_id:'m1',chip_id:'display-chip',status:'active',wallet,mint,signature:'verified',features:['kitchen_display'],created_at:'2026-12-01'};
 const installId='chip-'+crypto.createHash('sha256').update('m1:display-chip').digest('hex').slice(0,40);
 let install={id:installId,merchant_id:'m1',chip_id:'display-chip',purchase_id:'p1',source:'verified_chip_nft',is_active:true};
 let revoked=false,writes=0;const audits=[];
 const query=async(sql,args)=>{
  if(sql.startsWith('CREATE TABLE'))return [{}];
  if(sql.includes("entity_name='Chip'")){assert.deepEqual(args,[]);return [[]];}
  if(sql.startsWith('SELECT id,record_json')&&args[0]==='Merchant')return [[{id:args[1],record_json:{id:args[1],status:'active'}}]];
  if(sql.includes("entity_name='Merchant'"))return [[{record_json:{id:args[0],status:'active',features_enabled:['pos']}}]];
  if(sql.includes('FROM chip_purchase_orders'))return [args[0]==='m1'?[{record_json:purchase}]:[]];
  if(sql.includes("entity_name IN ('MotherboardInstall','ChipEntitlement')"))return [[{entity_name:'MotherboardInstall',record_json:install},...(revoked?[{entity_name:'ChipEntitlement',record_json:{chip_id:'display-chip',status:'revoked'}}]:[])]];
  if(sql.startsWith('SELECT id,record_json')&&args[0]==='MotherboardInstall')return [[{id:installId,record_json:install}]];
  if(sql.startsWith('UPDATE entity_records')){assert.equal(args[1],'MotherboardInstall');assert.equal(args[2],installId);install=JSON.parse(args[0]);writes++;return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){audits.push(args);return [{}];}
  throw Error('Unexpected SQL');
 };
 const originals={query:pool.query,getConnection:pool.getConnection,genesis:Connection.prototype.getGenesisHash,tokens:Connection.prototype.getTokenAccountsByOwner};
 pool.query=query;pool.getConnection=async()=>({query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}});
 Connection.prototype.getGenesisHash=async()=> '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
 Connection.prototype.getTokenAccountsByOwner=async()=>{const data=Buffer.alloc(AccountLayout.span);AccountLayout.encode({mint:new PublicKey(mint),owner:new PublicKey(wallet),amount:1n,delegateOption:0,delegate:PublicKey.default,state:1,isNativeOption:0,isNative:0n,delegatedAmount:0n,closeAuthorityOption:0,closeAuthority:PublicKey.default},data);return {value:[{pubkey:new PublicKey(mint),account:{data,owner:TOKEN_PROGRAM_ID,lamports:1,executable:false}}]};};
 const app=express();app.use(express.json());app.use((req,_res,next)=>{const role=req.get('x-fixture-role');if(role)req.user={id:'fixture-user',role,merchant_id:req.get('x-fixture-merchant')||'m1',is_impersonating:req.get('x-fixture-preview')==='true'};next();});app.use(router);app.use((e,_req,res,_next)=>res.status(e.status||500).json({error:'Request failed'}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const url=`http://127.0.0.1:${server.address().port}/api/merchant/chip-purchases/p1/install`;
 const request=async(headers={},enabled=false)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({enabled})});
 try{
  assert.equal((await request()).status,401);
  assert.equal((await request({'x-fixture-role':'staff'})).status,403);
  assert.equal((await request({'x-fixture-role':'merchant_owner','x-fixture-merchant':'m2'})).status,404);
  assert.equal((await request({'x-fixture-role':'merchant_owner','x-fixture-preview':'true'})).status,403);
  assert.equal(writes,0);
  let r=await request({'x-fixture-role':'merchant_owner'},false);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(install.is_active,false);
  r=await request({'x-fixture-role':'merchant_owner'},true);assert.equal(r.status,200);assert.equal(install.is_active,true);assert.equal(writes,2);assert.equal(audits.length,2);
  revoked=true;assert.equal((await request({'x-fixture-role':'merchant_owner'},true)).status,403);assert.equal(writes,2);
  for(const entry of audits){assert.equal(entry[1],'chip.installation.updated');assert.equal(JSON.parse(entry[5]).purchase_id,'p1');}
 }finally{await new Promise(resolve=>server.close(resolve));pool.query=originals.query;pool.getConnection=originals.getConnection;Connection.prototype.getGenesisHash=originals.genesis;Connection.prototype.getTokenAccountsByOwner=originals.tokens;}
});
after(()=>pool.end());
