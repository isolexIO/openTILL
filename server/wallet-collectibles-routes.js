import crypto from 'node:crypto';
import { Router } from 'express';
import { getAddress, verifyMessage } from 'ethers';
import { PublicKey } from '@solana/web3.js';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { fail, route, throttle, transaction, parse } from './workflow-store.js';
import { collectSolanaNames, collectFreename } from './wallet-collectibles-chain.js';

export async function initializeWalletCollectibles(db=pool){
 await db.query(`CREATE TABLE IF NOT EXISTS wallet_collectible_evm_links (
 user_id CHAR(36) PRIMARY KEY, wallet_address CHAR(42) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 verified_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export function collectibleAuthority(req){
 if(!req.user?.id)throw fail(401,'Sign in to view wallet names and NFTs');
 if(req.merchantPreview||req.merchantContext||req.actor||req.demoSession||req.user.is_impersonating||req.user.demo_session||parse(req.user.profile).is_demo)throw fail(403,'Exit preview and demo sessions before opening wallet collectibles');
 if(req.body?.user_id&&req.body.user_id!==req.user.id)throw fail(403,'Only your own linked wallets may be used');
 return req.user.id;
}
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const normalizeEvm=value=>{try{if(typeof value!=='string'||!/^0x[0-9a-fA-F]{40}$/.test(value))throw Error();return getAddress(value).toLowerCase();}catch{throw fail(400,'A valid EVM wallet address is required');}};
function normalizeSolana(value){try{if(typeof value!=='string')throw Error();const p=new PublicKey(value);if(p.equals(PublicKey.default))throw Error();return p.toBase58();}catch{throw fail(400,'A valid linked Solana wallet address is required');}}
export function verifyCollectibleProof(address,message,signature){
 if(typeof signature!=='string'||!/^0x[0-9a-fA-F]{130}$/.test(signature)||typeof message!=='string')return false;
 try{return verifyMessage(message,signature).toLowerCase()===normalizeEvm(address);}catch{return false;}
}
export function createWalletCollectibleService({db=pool,solana=collectSolanaNames,freename=collectFreename,now=Date.now,origin=new URL(process.env.PUBLIC_APP_URL||'https://main.opentill.io').origin}={}){
 const cache=new Map();
 async function cached(key,load){
  const existing=cache.get(key);if(existing&&existing.until>now())return existing.value;
  const value=Promise.resolve().then(load).then(result=>({...result,checked_at:new Date(now()).toISOString()}));cache.set(key,{value,until:now()+30000});
  if(cache.size>200){for(const[k,v]of cache)if(v.until<=now())cache.delete(k);if(cache.size>200)cache.delete(cache.keys().next().value);}
  try{return await value;}catch(e){cache.delete(key);throw e;}
 }
 async function linkedSolana(req){
  const userId=collectibleAuthority(req);if(req.body?.network&&req.body.network!=='mainnet-beta')throw fail(400,'Names and NFTs are shown on Solana mainnet');
  const address=normalizeSolana(req.body?.address);
  const [[link]]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ?',[userId,address]);
  if(!link)throw fail(403,'Link this SMPF wallet to your account before viewing names and NFTs','WALLET_NOT_LINKED');
  return {userId,address};
 }
 return {
  async inventory(req){
   const {userId,address}=await linkedSolana(req);
   const [[link]]=await db.query('SELECT wallet_address FROM wallet_collectible_evm_links WHERE user_id=?',[userId]);
   const evm=link?.wallet_address?normalizeEvm(link.wallet_address):null;
   const [names,domains]=await Promise.all([cached('solana:'+address,()=>solana(address)),evm?cached('evm:'+evm,()=>freename(evm)):Promise.resolve({status:'link_required',items:[],message:'Freename NFTs minted on Solana appear under Solana NFTs. Link an external EVM wallet to view its supported FNS registry domains.'})]);
   return {success:true,wallet:{solana:address,evm},...names,freename:domains};
  },
  async challenge(req){
   const userId=collectibleAuthority(req),address=normalizeEvm(req.body?.address),nonce=crypto.randomBytes(32).toString('hex'),expires=now()+300000;
   const message=JSON.stringify({application:'openTILL',origin,purpose:'view_freename_collectibles',account:userId,wallet:address,nonce,expires:new Date(expires).toISOString(),statement:'Link this external EVM wallet to display public domain NFTs in SMPF. This does not authorize login, payments, transfers or token approvals.'},null,2);
   await db.query('INSERT INTO wallet_challenges (nonce_hash,wallet_address,purpose,user_id,message,expires_at) VALUES (?,?,?,?,?,?)',[hash(nonce),address,'nft_evm',userId,message,expires]);
   return {success:true,nonce,message};
  },
  async link(req){
   const userId=collectibleAuthority(req),address=normalizeEvm(req.body?.address),nonce=req.body?.nonce;
   if(typeof nonce!=='string'||!/^[a-f0-9]{64}$/.test(nonce))throw fail(400,'A fresh collectible wallet challenge is required');
   return transaction(db,async conn=>{
    const [[c]]=await conn.query('SELECT * FROM wallet_challenges WHERE nonce_hash=? FOR UPDATE',[hash(nonce)]);
    if(!c||c.used_at||Number(c.expires_at)<=now()||c.user_id!==userId||c.purpose!=='nft_evm'||c.wallet_address!==address)throw fail(401,'Wallet challenge expired or already used');
    let context;try{context=JSON.parse(c.message);}catch{}
    if(!context||context.origin!==origin||context.purpose!=='view_freename_collectibles'||context.account!==userId||context.wallet!==address||context.nonce!==nonce||!verifyCollectibleProof(address,c.message,req.body.signature))throw fail(401,'Wallet signature does not match this account and challenge');
    const [[other]]=await conn.query('SELECT user_id FROM wallet_collectible_evm_links WHERE wallet_address=? FOR UPDATE',[address]);
    if(other&&other.user_id!==userId)throw fail(409,'This collectible wallet is linked to another account');
    const [[current]]=await conn.query('SELECT user_id FROM wallet_collectible_evm_links WHERE user_id=? FOR UPDATE',[userId]);
    try {
     if(current)await conn.query('UPDATE wallet_collectible_evm_links SET wallet_address=?,verified_at=CURRENT_TIMESTAMP WHERE user_id=?',[address,userId]);
     else await conn.query('INSERT INTO wallet_collectible_evm_links (user_id,wallet_address) VALUES (?,?)',[userId,address]);
    }catch(error){if(error.code==='ER_DUP_ENTRY')throw fail(409,'This collectible wallet is linked to another account');throw error;}
    await conn.query('UPDATE wallet_challenges SET used_at=NOW() WHERE nonce_hash=?',[hash(nonce)]);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[userId,'wallet.collectibles.link','WalletCollectibleLink',userId,req.ip,JSON.stringify({address,scope:'read_only_collectibles'})]);
    cache.delete('evm:'+address);return {success:true,address};
   });
  },
  async unlink(req){const userId=collectibleAuthority(req);await db.query('DELETE FROM wallet_collectible_evm_links WHERE user_id=?',[userId]);return {success:true};}
 };
}
export function createWalletCollectiblesRouter(options={}){
 const router=Router(),service=createWalletCollectibleService(options);
 const handlers={getWalletCollectibles:'inventory',createCollectibleEvmChallenge:'challenge',linkCollectibleEvmWallet:'link',unlinkCollectibleEvmWallet:'unlink'};
 for(const[action,method]of Object.entries(handlers))router.post('/api/functions/'+action,requireAuth,throttle(action==='getWalletCollectibles'?30:10),route(req=>service[method](req)));
 return router;
}
export default createWalletCollectiblesRouter();
