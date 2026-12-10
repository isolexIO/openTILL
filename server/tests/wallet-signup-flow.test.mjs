import {test} from 'node:test';
import assert from 'node:assert/strict';
import {signupWithSelectedWallet} from '../../src/lib/walletSignupFlow.js';

test('signup uses the selected wallet without opening an unrelated Phantom connection',async()=>{
 for(const walletName of ['Solflare','Jupiter','Mobile Wallet Adapter']){
  let regular=0,phantom=0;
  const result=await signupWithSelectedWallet({walletName,address:'new-wallet',signMessage:()=>{},registration:{role:'ambassador'},authenticateWallet:async options=>{regular++;assert.equal(options.address,'new-wallet');return {user:{id:'new-user'}};},authenticatePhantom:async()=>{phantom++;}});
  assert.equal(result.user.id,'new-user');assert.equal(regular,1);assert.equal(phantom,0);
 }
});
test('selected Phantom account is pinned through the compatibility flow',async()=>{
 let checked=false;
 await signupWithSelectedWallet({walletName:'Phantom',address:'selected-wallet',signMessage:()=>{},authenticateWallet:()=>{throw Error('Wrong path');},authenticatePhantom:async options=>{checked=true;assert.equal(options.expectedAddress,'selected-wallet');assert.equal(options.address,'selected-wallet');assert.equal(options.purpose,'signup');}});
 assert.equal(checked,true);
});
test('disconnected or changed wallets never start signup',async()=>{
 let calls=0;const base={walletName:'Solflare',address:'new-wallet',signMessage:()=>{},authenticateWallet:async()=>{calls++;}};
 await assert.rejects(signupWithSelectedWallet({...base,address:null}),/connect/);
 await assert.rejects(signupWithSelectedWallet({...base,isCurrent:()=>false}),/changed/);
 assert.equal(calls,0);
});
