import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import pool from '../db.js';
import router from '../wallet-auth.js';
import {optionalAuth} from '../auth.js';
import {tokenHash} from '../wallet-invitations.js';
test('activation, signature forgery, replay, concurrent clock-in and signed clock-out',{skip:process.env.WALLET_DB_TEST!=='1'},async()=>{
 const id=crypto.randomUUID(),employee=crypto.randomUUID(),merchant=crypto.randomUUID(),invite=crypto.randomBytes(32).toString('hex'),key=nacl.sign.keyPair(),address=bs58.encode(key.publicKey),nonces=[];
 const app=express();app.use(express.json());app.use(optionalAuth);app.use('/wallet',router);app.use((e,req,res,next)=>res.status(500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));let token;
 async function post(path,body,auth=true){const r=await fetch(`http://127.0.0.1:${server.address().port}/wallet/`+path,{method:'POST',headers:{'Content-Type':'application/json',...(auth&&token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 async function challenge(purpose,extra={}){const r=await post('challenge',{address,purpose,...extra});assert.equal(r.status,200,JSON.stringify(r.body));nonces.push(tokenHash(r.body.nonce));return r.body;}
 const proof=c=>({nonce:c.nonce,address,signature:Array.from(nacl.sign.detached(new TextEncoder().encode(c.message),key.secretKey))});
 try{
  await pool.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',[id,'Wallet test',id+'@example.invalid','!wallet-only','staff','pending',JSON.stringify({merchant_id:merchant,employee_record_id:employee})]);
  await pool.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('Employee',?,?)",[employee,JSON.stringify({id:employee,user_id:id,merchant_id:merchant,is_active:false})]);
  await pool.query('INSERT INTO account_activation_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)',[crypto.randomUUID(),id,tokenHash(invite),Date.now()+60000]);
  const c=await challenge('activate',{invitation:invite});const activated=await post('verify',proof(c),false);assert.equal(activated.status,200,JSON.stringify(activated.body));token=activated.body.token;
  assert.equal((await post('verify',proof(c))).status,401);
  assert.equal((await post('challenge',{address,purpose:'activate',invitation:invite})).status,401);
  assert.equal((await post('challenge',{address,purpose:'clock_in'},false)).status,401);
  const forged=await challenge('login');assert.equal((await post('verify',{...proof(forged),signature:Array(64).fill(0)})).status,401);assert.equal((await post('verify',proof(forged))).status,401);
  const a=await challenge('clock_in'),b=await challenge('clock_in');const both=await Promise.all([post('verify',proof(a)),post('verify',proof(b))]);assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);
  const shift=both.find(r=>r.status===200).body;assert.equal(shift.time_entry.user_id,id);assert.equal(shift.time_entry.merchant_id,merchant);assert.equal(shift.user.currently_clocked_in,true);
  const out=await challenge('clock_out');const ended=await post('verify',proof(out));assert.equal(ended.status,200,JSON.stringify(ended.body));assert.equal(ended.body.user.currently_clocked_in,false);assert.equal(ended.body.time_entry.status,'clocked_out');assert.ok(ended.body.time_entry.hours_worked>=0);
  assert.equal((await post('verify',proof(out))).status,401);
  const absent=await challenge('clock_out');assert.equal((await post('verify',proof(absent))).status,409);
 }finally{
  server.closeAllConnections();await new Promise(r=>server.close(r));
  await pool.query("DELETE FROM entity_records WHERE entity_name='TimeEntry' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.user_id'))=?",[id]);await pool.query("DELETE FROM entity_records WHERE entity_name='Employee' AND id=?",[employee]);
  await pool.query('DELETE FROM wallet_challenges WHERE user_id=?',[id]);for(const hash of nonces)await pool.query('DELETE FROM wallet_challenges WHERE nonce_hash=?',[hash]);await pool.query('DELETE FROM user_wallets WHERE user_id=?',[id]);await pool.query('DELETE FROM audit_logs WHERE user_id=?',[id]);await pool.query('DELETE FROM users WHERE id=?',[id]);await pool.end();
 }
});
