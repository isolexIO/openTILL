import {test} from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import {PublicKey} from '@solana/web3.js';
import {createMobileWalletProvider} from '../../src/lib/mobileWallet.js';
import {authenticateMobileWallet} from '../../src/lib/mobileWalletLogin.js';

test('one tap authorizes, fetches challenge, signs and verifies without reopening wallet',async()=>{
 const key=nacl.sign.keyPair(),address=new PublicKey(key.publicKey).toBase58(),calls=[];
 const provider=createMobileWalletProvider({PublicKey,identity:{uri:'https://main.opentill.io'},transact:fn=>{
  calls.push('open');return fn({
   async authorize(){calls.push('authorize');return {auth_token:'token',accounts:[{address:Buffer.from(key.publicKey).toString('base64')}]};},
   async signMessages({payloads}){calls.push('sign');assert.equal(new TextDecoder().decode(payloads[0]),'exact server challenge');return [nacl.sign.detached(payloads[0],key.secretKey)];}
  });
 }});
 const pending=authenticateMobileWallet({signIn:fn=>provider.signIn(fn),
  createChallenge:async request=>{calls.push('challenge');assert.equal(request.address,address);return {nonce:'server-nonce',message:'exact server challenge'};},
  verifyChallenge:async request=>{calls.push('verify');assert.equal(request.nonce,'server-nonce');assert(nacl.sign.detached.verify(new TextEncoder().encode('exact server challenge'),Uint8Array.from(request.signature),key.publicKey));return {user:{id:'verified'}};}
 });
 assert.deepEqual(calls,['open','authorize']);
 assert.deepEqual(await pending,{user:{id:'verified'}});
 assert.deepEqual(calls,['open','authorize','challenge','sign','verify']);
});
test('failed challenge, cancellation or changed proof never verify',async()=>{
 for(const mode of ['challenge','cancel','changed']){
  let verified=false;
  await assert.rejects(authenticateMobileWallet({
   signIn:async getChallenge=>{if(mode==='cancel')throw Error('cancelled');const c=await getChallenge('address');return {address:mode==='changed'?'other':'address',message:c.message,signature:new Uint8Array(64)};},
   createChallenge:async()=>{if(mode==='challenge')throw Error('offline');return {nonce:'nonce',message:'challenge'};},
   verifyChallenge:async()=>{verified=true;}
  }));assert.equal(verified,false);
 }
});
