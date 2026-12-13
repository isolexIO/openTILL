import { initializeSignupTerms, getSignupTerms } from '../signup-terms.js';
import { initializeCustomerAuth, createCustomerAuthRouter } from '../customer-auth-routes.js';
import { cleanupWalletSignupCustomer } from './customer-wallet-fixtures.mjs';
import { optionalAuth } from '../auth.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import pool from '../db.js';
import router from '../wallet-auth.js';
import {tokenHash} from '../wallet-invitations.js';
import {mapCities} from '../admin-map-geography.js';

const locationId = subject => 'map-' + crypto.createHash('sha256').update(subject).digest('hex');
const parsed = value => typeof value === 'string' ? JSON.parse(value) : value;
async function locationCount() {
 const [[row]] = await pool.query("SELECT COUNT(*) AS total FROM entity_records WHERE entity_name='AdminMapLocation'");
 return Number(row.total);
}
async function assertPrivateLocation(user, location) {
 const subject = 'user:' + user.id, id = locationId(subject);
 const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=?', ['AdminMapLocation', id]);
 assert.equal(rows.length, location ? 1 : 0);
 if (location) {
  const { updated_at, ...stored } = parsed(rows[0].record_json);
  assert.ok(Number.isFinite(Date.parse(updated_at)));
  assert.deepEqual(stored, { id, subject, ...location, source: 'signup', version: 1 });
 }
 assert.doesNotMatch(JSON.stringify(user), /"signup_location"|"city_id"|"latitude"|"longitude"/);
}

test('public wallet signup atomically creates each role and rejects forgery, escalation and replay',{skip:process.env.WALLET_DB_TEST!=='1'},async()=>{
 await initializeSignupTerms(pool);
 await initializeCustomerAuth(pool);
 const users=[],nonces=[],app=express();app.use(express.json());app.use(optionalAuth);app.use('/wallet',router);app.use(createCustomerAuthRouter({pool}));app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(path,body){if(path==='challenge'&&body.purpose==='signup'&&['builder','ambassador','merchant_owner','customer'].includes(body.registration?.role)){const t=await getSignupTerms(pool,body.registration.role);body={...body,terms_acceptance:{accepted:true,version:t.version,sha256:t.sha256}};}const r=await fetch(`http://127.0.0.1:${server.address().port}/wallet/`+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{
  const city = mapCities.find(place => place.name === 'Toledo' && place.country === 'US' && place.region === 'Ohio');
  assert.ok(city);
  const place = { country: 'US', city_id: city.id };
  for(const [role, location, walletFirst] of [
   ['builder', place], ['ambassador', {country:'US', city_id:null}],
   ['merchant_owner', place, true], ['customer', place], ['merchant_owner', null]
  ]){
   const key=nacl.sign.keyPair(),address=bs58.encode(key.publicKey),email=crypto.randomUUID()+'@example.invalid';
   const registration = {
    role, ...(walletFirst ? { wallet_first:true } : {name:'Wallet signup test',email,company:'Test project'}),
    ...(location ? {signup_location:location} : {})
   };
   assert.equal((await post('challenge',{address,purpose:'signup',registration:{...registration,role:'super_admin'}})).status,400);
   if(role==='builder'){
    const before = await locationCount();
    const bad = await post('challenge',{address,purpose:'signup',registration});
    assert.equal(bad.status,200);
    nonces.push(tokenHash(bad.body.nonce));
    assert.equal((await post('verify',{address,nonce:bad.body.nonce,signature:Array(64).fill(0)})).status,401);
    const [none]=await pool.query('SELECT id FROM users WHERE email=?',[email]);
    assert.equal(none.length,0);
    assert.equal(await locationCount(),before);
   }
   const c=await post('challenge',{address,purpose:'signup',registration});assert.equal(c.status,200);nonces.push(tokenHash(c.body.nonce));
   const [[challenge]] = await pool.query('SELECT * FROM wallet_challenges WHERE nonce_hash=? FOR UPDATE', [tokenHash(c.body.nonce)]);
   assert.deepEqual(JSON.parse(challenge.message).registration.signup_location ?? null, location);
   assert.ok(c.body.message.endsWith(crypto.createHash('sha256').update(challenge.message).digest('base64url')));
   assert.equal(c.body.message.includes(city.id), false);
   // Additional fields supplied during verification must never change the signed location or turn on sharing.
   const forged = {country:'CA', city_id:null};
   const proof={address,nonce:c.body.nonce,signature:Array.from(nacl.sign.detached(new TextEncoder().encode(c.body.message),key.secretKey)),registration:{role:'super_admin',signup_location:forged},signup_location:forged};
   const verified=await post('verify',proof);assert.equal(verified.status,200);users.push(verified.body.user.id);assert.equal(verified.body.user.role,role);assert.equal(verified.body.user.status,'active');
   assert.equal((await post('verify',proof)).status,401);
   await assertPrivateLocation(verified.body.user,location);
   const [wallets]=await pool.query('SELECT user_id FROM user_wallets WHERE BINARY wallet_address=BINARY ?',[address]);assert.equal(wallets[0].user_id,verified.body.user.id);
   if(role==='customer'){
    const [[link]]=await pool.query('SELECT customer_id FROM customer_portal_wallet_links WHERE user_id=?',[verified.body.user.id]);
    assert.equal(link.customer_id,verified.body.user.id);
    const challenge=await post('challenge',{address,purpose:'login'});nonces.push(tokenHash(challenge.body.nonce));
    const login=await post('verify',{address,nonce:challenge.body.nonce,signature:Array.from(nacl.sign.detached(new TextEncoder().encode(challenge.body.message),key.secretKey))});
    assert.equal(login.status,200);
    for(const token of [verified.body.token,login.body.token]){
      const response=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/customerAuth`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'wallet_login'})});
      assert.equal(response.status,200);assert.equal((await response.json()).customer.id,link.customer_id);
    }
   }
   if(role!=='customer'){const entity={builder:'Builder',ambassador:'Ambassador',merchant_owner:'Merchant'}[role];const id=verified.body.user[{builder:'builder_id',ambassador:'ambassador_id',merchant_owner:'merchant_id'}[role]];const [records]=await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=?',[entity,id]);assert.equal(records.length,1);const record=typeof records[0].record_json==='string'?JSON.parse(records[0].record_json):records[0].record_json;assert.equal(record.user_id,verified.body.user.id);}
  }
 }finally{
  server.closeAllConnections();await new Promise(r=>server.close(r));
  for(const id of users)await pool.query("DELETE FROM entity_records WHERE entity_name='AdminMapLocation' AND id=?", [locationId('user:' + id)]);
  for(const id of users)await cleanupWalletSignupCustomer(pool,id);
  for(const id of users){await pool.query('DELETE FROM signup_terms_acceptances WHERE user_id=?',[id]);await pool.query("DELETE FROM entity_records WHERE entity_name IN ('Builder','Ambassador','Merchant') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.user_id'))=?",[id]);await pool.query('DELETE FROM user_wallets WHERE user_id=?',[id]);await pool.query('DELETE FROM audit_logs WHERE user_id=?',[id]);await pool.query('DELETE FROM users WHERE id=?',[id]);}
  for(const hash of nonces)await pool.query('DELETE FROM wallet_challenges WHERE nonce_hash=?',[hash]);await pool.end();
 }
});
