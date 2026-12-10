import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {test}=require('node:test');
const assert=require('node:assert/strict');
const nacl=require('tweetnacl');
const bs58=require('bs58');
async function fixture(mode) {
 const {createSeekerLogin}=await import('../../src/lib/seekerLogin.js');
 const key=nacl.sign.keyPair(),address=bs58.encode(key.publicKey),calls=[];
 const wallet={
  async authorize(request){calls.push(request);return {authToken:'cached',walletUriBase:'https://connect.solanamobile.com',accounts:[{address,publicKey:key.publicKey}]}},
  async signMessages({addresses,payloads}){assert.equal(addresses[0],address);if(mode==='reject')throw Object.assign(Error('declined'),{code:'request-declined'});return [mode==='bad'?new Uint8Array(64):nacl.sign.detached(payloads[0],key.secretKey)]}
 };
 const config={relayDomain:'relay.solanamobile.com'};
 const link={async transact(c,fn,options){assert.equal(c,config);calls.push(options);return fn(wallet)}};
 return {login:createSeekerLogin({link,config}),calls,address,key};
}
test('Seeker SDK session signs the exact server challenge and reuses authorization',async()=>{
 const f=await fixture();const challenge=async address=>{assert.equal(address,f.address);return {message:'server nonce'}};
 const signed=await f.login.signIn(challenge);assert.equal(signed.address,f.address);
 assert(nacl.sign.detached.verify(new TextEncoder().encode('server nonce'),signed.signature,f.key.publicKey));
 await f.login.signIn(challenge);assert.equal(f.calls[2].walletUriBase,'https://connect.solanamobile.com');assert.equal(f.calls[3].authToken,'cached');
 const count=f.calls.length;await f.login.disconnect();assert.equal(f.calls.length,count);
 await f.login.signIn(challenge);assert.equal(f.calls[5].authToken,undefined);
});
test('Seeker rejects invalid signatures',async()=>{const f=await fixture('bad');await assert.rejects(f.login.signIn(async()=>({message:'nonce'})),/unexpected signed message/)});
test('Seeker wallet rejection is propagated without retry',async()=>{const f=await fixture('reject');await assert.rejects(f.login.signIn(async()=>({message:'nonce'})),{code:'request-declined'});assert.equal(f.calls.length,2)});
