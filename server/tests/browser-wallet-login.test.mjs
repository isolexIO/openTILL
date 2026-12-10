import {test} from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import {browserWallet,prepareBrowserLogin,approveBrowserLogin,authenticatePhantomPopup} from '../../src/lib/browserWalletLogin.js';
test('direct Solana provider is selected without using another injected chain',()=>{
 const p={connect(){},signMessage(){}};
 assert.equal(browserWallet({phantom:{solana:p},ethereum:{},solana:{}},'Phantom'),p);
 assert.throws(()=>browserWallet({solana:p,ethereum:p},'Phantom'),/install and unlock/);
});
test('Phantom signup bridge accepts only its window, origin, request ID and server challenge',async()=>{
 let listener,requestId,verified=0;
 const popup={closed:false,close(){this.closed=true;},postMessage(data){requestId=data.requestId;}};
 globalThis.window={location:{origin:'https://main.opentill.io'},addEventListener(_name,fn){listener=fn;},removeEventListener(){},open(url){requestId=url.split('#')[1];return popup;}};
 const emit=(type,extra={},origin='https://main.opentill.io')=>listener({origin,source:popup,data:{channel:'opentill-wallet-auth',requestId,type,...extra}});
 try{
  const pending=authenticatePhantomPopup({purpose:'signup',createChallenge:async()=>({nonce:'expected',message:'challenge'}),verifyChallenge:async()=>{verified++;return {user:{id:'signed'}};}});
  await emit('proof',{nonce:'bad',address:'wallet'},'https://evil.example');assert.equal(verified,0);
  await listener({origin:'https://main.opentill.io',source:{},data:{channel:'opentill-wallet-auth',requestId,type:'proof',nonce:'bad',address:'wallet'}});assert.equal(verified,0);
  await emit('proof',{requestId:'other-request',nonce:'bad',address:'wallet'});assert.equal(verified,0);
  await emit('connected',{address:'wallet'});await emit('proof',{nonce:'expected',address:'wallet',signature:[]});
  assert.equal((await pending).user.id,'signed');assert.equal(verified,1);
 }finally{delete globalThis.window;}
});
test('Phantom popup cannot request a challenge for a different selected signup wallet',async()=>{
 let listener,requestId,challenges=0;
 const popup={close(){},postMessage(){}};
 globalThis.window={location:{origin:'https://main.opentill.io'},addEventListener(_n,fn){listener=fn;},removeEventListener(){},open(url){requestId=url.split('#')[1];return popup;}};
 try{
  const pending=authenticatePhantomPopup({purpose:'signup',expectedAddress:'new-wallet',createChallenge:async()=>{challenges++;},verifyChallenge:async()=>{throw Error('Must not verify');}});
  const rejected=assert.rejects(pending,/different wallet/);
  await listener({origin:'https://main.opentill.io',source:popup,data:{channel:'opentill-wallet-auth',requestId,type:'connected',address:'super-admin-wallet'}});
  await rejected;assert.equal(challenges,0);
 }finally{delete globalThis.window;}
});
test('connect prepares the exact server challenge; the next click signs before verification',async()=>{
 const keys=nacl.sign.keyPair(),address=bs58.encode(keys.publicKey),events=[];
 const provider={publicKey:{toString:()=>address},connect:async()=>{events.push('connect');},signMessage:async bytes=>{events.push('sign');return {signature:nacl.sign.detached(bytes,keys.secretKey)};}};
 const prepared=await prepareBrowserLogin({provider,createChallenge:async b=>{events.push('challenge');assert.equal(b.address,address);return {nonce:'nonce',message:'server challenge'};}});
 assert.deepEqual(events,['connect','challenge']);
 const result=await approveBrowserLogin(prepared,async b=>{events.push('verify');assert.equal(b.signature.length,64);assert.equal(b.nonce,'nonce');return {user:{id:'user'}};});
 assert.equal(result.user.id,'user');assert.deepEqual(events,['connect','challenge','sign','verify']);
});
test('expired challenges, account changes and invalid signatures never reach verification',async()=>{
 const keys=nacl.sign.keyPair(),address=bs58.encode(keys.publicKey);let verified=0;
 const provider={publicKey:{toString:()=>address},signMessage:async()=>({signature:new Uint8Array(64)})};
 const prepared={provider,address,nonce:'n',message:'exact challenge',preparedAt:Date.now()};
 for(const value of [{...prepared,preparedAt:Date.now()-300000},{...prepared,address:'other'},prepared])await assert.rejects(approveBrowserLogin(value,async()=>{verified++;}));
 assert.equal(verified,0);
});
