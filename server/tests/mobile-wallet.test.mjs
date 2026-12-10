import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {PublicKey, Keypair, Transaction, SystemProgram} = require('@solana/web3.js');
async function fixture() {
  const {createMobileWalletProvider} = await import('../../src/lib/mobileWallet.js');
  const signer = Keypair.generate();
  const key = signer.publicKey;
  const address = key.toBuffer().toString('base64');
  const calls = [];
  const wallet = {
    async authorize(params) { calls.push(params); return {auth_token: 'token', accounts: [{address}]}; },
    async deauthorize() {},
    async getCapabilities() { return {features: ['solana:signTransactions']}; },
    async signMessages({payloads}) { return [Uint8Array.from([...payloads[0], ...require('tweetnacl').sign.detached(payloads[0], signer.secretKey)])]; },
    async signTransactions({transactions}) { return transactions; },
    async signAndSendTransactions(options) { calls.push(options); return ['signature']; }
  };
  const provider = createMobileWalletProvider({transact: fn => fn(wallet), PublicKey, identity: {uri: 'https://toledo.isolex.net', name: 'ReactR Web'}});
  return {provider, wallet, key, calls};
}
test('mobile wallet authorizes mainnet, reuses authorization, and extracts message signature', async () => {
  const f = await fixture();
  assert.equal((await f.provider.connect()).publicKey.toBase58(), f.key.toBase58());
  const signed = await f.provider.signMessage(new TextEncoder().encode('one-time login'));
  assert(require('tweetnacl').sign.detached.verify(new TextEncoder().encode('one-time login'), signed.signature, f.key.toBytes()));
  assert.equal(f.calls[0].chain, 'solana:mainnet');
  assert.equal(f.calls[1].auth_token, 'token');
});
test('mobile wallet rejects changed accounts before signing', async () => {
  const f = await fixture(); await f.provider.connect();
  let signed = false, disconnected = false;
  f.provider.on('disconnect', () => { disconnected = true; });
  f.wallet.authorize = async () => ({auth_token: 'other', accounts: [{address: 'other'}]});
  f.wallet.signMessages = async () => { signed = true; };
  await assert.rejects(f.provider.signMessage(new Uint8Array([1])), /account changed/);
  assert.equal(signed, false); assert.equal(disconnected, true); assert.equal(f.provider.publicKey, null);
});
test('mobile wallet rejects altered message payloads', async () => {
  const f = await fixture(); await f.provider.connect();
  f.wallet.signMessages = async () => [new Uint8Array(65)];
  await assert.rejects(f.provider.signMessage(new Uint8Array([1])), /unexpected signed message/);
});
test('mobile wallet preserves partial signatures and never submits sign-only purchases', async () => {
  const f = await fixture(); await f.provider.connect();
  const delegate = Keypair.generate();
  const tx = new Transaction({feePayer: f.key, recentBlockhash: Keypair.generate().publicKey.toBase58()});
  tx.add(SystemProgram.transfer({fromPubkey: delegate.publicKey, toPubkey: f.key, lamports: 1})); tx.partialSign(delegate);
  const before = tx.serialize({requireAllSignatures: false});
  const result = await f.provider.signTransaction(tx);
  assert.deepEqual(result.serialize({requireAllSignatures: false}), before);
  assert.equal(f.calls.some(call => call.transactions), false);
  assert.deepEqual(await f.provider.signAndSendTransaction(tx), {signature: 'signature'});
  assert.equal(f.calls.at(-1).skipPreflight, false);
});
test('mobile wallet surfaces unsupported sign-only operations and cancellation without retry', async () => {
  const f = await fixture(); await f.provider.connect();
  f.wallet.getCapabilities = async () => ({features: []});
  await assert.rejects(f.provider.signTransaction({}), /does not support signing without submission/);
  let attempts = 0;
  f.wallet.signAndSendTransactions = async () => { attempts++; throw Error('User cancelled'); };
  await assert.rejects(f.provider.signAndSendTransaction({}), /User cancelled/);
  assert.equal(attempts, 1);
});

test('mobile login opens only one association and signs the server challenge for that account',async()=>{
 const {createMobileWalletProvider}=await import('../../src/lib/mobileWallet.js');
 const key=Keypair.generate();const calls=[];let associations=0;
 const wallet={
  async authorize(){calls.push('authorize');return {auth_token:'token',accounts:[{address:key.publicKey.toBuffer().toString('base64')}]};},
  async signMessages({addresses,payloads}){
   calls.push('sign');assert.equal(addresses[0],key.publicKey.toBuffer().toString('base64'));
   const nacl=require('tweetnacl');const signature=nacl.sign.detached(payloads[0],key.secretKey);
   return [Uint8Array.from([...payloads[0],...signature])];
  }
 };
 const provider=createMobileWalletProvider({transact:fn=>{associations++;return fn(wallet)},PublicKey,identity:{uri:'https://toledo.isolex.net'}});
 const result=await provider.signIn(async address=>{calls.push('challenge');assert.equal(address,key.publicKey.toBase58());return {message:'server nonce 123'}});
 assert.equal(associations,1);assert.deepEqual(calls,['authorize','challenge','sign']);
 assert.equal(result.address,key.publicKey.toBase58());assert.equal(result.message,'server nonce 123');
 assert(require('tweetnacl').sign.detached.verify(new TextEncoder().encode(result.message),result.signature,key.publicKey.toBytes()));
});
test('single-session login rejects an altered message and does not request a second association',async()=>{
 const f=await fixture();f.wallet.signMessages=async()=>[new Uint8Array(65)];
 await assert.rejects(f.provider.signIn(async()=>({message:'login'})),/unexpected signed message/);
 assert.equal(f.calls.length,1);
});

test('login accepts detached, message-first, and signature-first results only for the original challenge and key',async()=>{
 const {extractMessageSignature}=await import('../../src/lib/mobileWallet.js');
 const nacl=require('tweetnacl');const key=Keypair.generate();const message=new TextEncoder().encode('exact server login challenge');
 const signature=nacl.sign.detached(message,key.secretKey);
 for(const result of [signature,Uint8Array.from([...message,...signature]),Uint8Array.from([...signature,...message])]){
  assert.deepEqual(extractMessageSignature(result,message,key.publicKey),signature);
  assert.throws(()=>extractMessageSignature(result,new TextEncoder().encode('different challenge'),key.publicKey),/unexpected signed message/);
  assert.throws(()=>extractMessageSignature(result,message,Keypair.generate().publicKey),/unexpected signed message/);
 }
});

test('React adapter starts the working provider handoff synchronously and publishes the connected key', async () => {
 const {OpenTillMobileWalletAdapter}=await import('../../src/lib/mobileWalletAdapter.js');
 const key=Keypair.generate().publicKey;
 let started=false,finish;
 const provider={publicKey:null,on(){},connect(){started=true;return new Promise(resolve=>{finish=()=>{provider.publicKey=key;resolve()}})}};
 const adapter=new OpenTillMobileWalletAdapter({provider});
 let announced;
 adapter.on('connect',key=>{announced=key});
 const pending=adapter.connect();
 assert.equal(started,true,'Must start handoff before the button handler returns');
 assert.equal(adapter.connecting,true);
 await adapter.connect();
 finish();await pending;
 assert.equal(announced,key);assert.equal(adapter.connected,true);assert.equal(adapter.connecting,false);
});

test('React adapter never launches from autoConnect and forwards detached signatures and errors', async () => {
 const {OpenTillMobileWalletAdapter}=await import('../../src/lib/mobileWalletAdapter.js');
 let attempts=0;
 const signature=new Uint8Array(64);
 const provider={publicKey:null,on(){},connect(){attempts++;throw Error('User cancelled')},async signMessage(){return {signature}}};
 const adapter=new OpenTillMobileWalletAdapter({provider});
 await adapter.autoConnect();assert.equal(attempts,0);
 let surfaced;
 adapter.on('error',error=>{surfaced=error});
 await assert.rejects(adapter.connect(),/User cancelled/);
 assert.equal(surfaced.message,'User cancelled');assert.equal(attempts,1);assert.equal(adapter.connecting,false);
 assert.equal(await adapter.signMessage(new Uint8Array([1])),signature);
});
