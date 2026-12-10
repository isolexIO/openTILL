import test from 'node:test';import assert from 'node:assert/strict';import {createHmac,webcrypto} from 'node:crypto';
import {createRecoveryWallet,walletFromPhrase} from '../../src/lib/smpfRecovery.js';
import {encryptWallet,decryptWallet,verifyBackupFile,bufToB64} from '../../src/lib/smpfCrypto.js';
import {validateWalletKey} from '../../src/lib/smpfKeyIntegrity.js';
import {walletRestoreUrl} from '../../src/lib/smpfDeviceTransfer.js';
import {mnemonicToSeedSync,entropyToMnemonic} from 'bip39';import nacl from 'tweetnacl';import bs58 from 'bs58';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const fixture=Array(11).fill('abandon').concat('about').join(' '); // Published fixture; never fund.
test('12-word recovery matches independently derived Solana account and rejects wrong words/address',async()=>{
 const recovered=await walletFromPhrase(fixture);let state=createHmac('sha512','ed25519 seed').update(mnemonicToSeedSync(fixture)).digest();
 for(const i of [44,501,0,0]){const data=Buffer.alloc(37);state.copy(data,1,0,32);data.writeUInt32BE(i+0x80000000,33);state=createHmac('sha512',state.subarray(32)).update(data).digest();}
 const reference=nacl.sign.keyPair.fromSeed(state.subarray(0,32));assert.equal(recovered.address,bs58.encode(reference.publicKey));assert.deepEqual(recovered.secretBytes,new Uint8Array(reference.secretKey));
 assert.equal((await walletFromPhrase('  '+fixture.toUpperCase().replaceAll(' ','\n ')+' ')).address,recovered.address);
 await assert.rejects(walletFromPhrase(Array(12).fill('abandon').join(' ')));await assert.rejects(walletFromPhrase('not a phrase'));await assert.rejects(walletFromPhrase(fixture,'different-address'));recovered.secretBytes.fill(0);reference.secretKey.fill(0);
});
test('new standard wallet has 12 words and 24-word existing wallets remain recoverable',async()=>{
 const fresh=await createRecoveryWallet();assert.equal(fresh.mnemonic.split(' ').length,12);const restored=await walletFromPhrase(fresh.mnemonic,fresh.address);assert.equal(restored.secretKeyB64,fresh.secretKeyB64);restored.secretBytes.fill(0);
 const words=entropyToMnemonic(Buffer.alloc(32));assert.equal(words.split(' ').length,24);const r=await walletFromPhrase(words);assert.equal(validateWalletKey(r.secretBytes,r.address),r.address);r.secretBytes.fill(0);
});
test('desktop to mobile backup and back restores the same signing wallet with separate device passwords',async()=>{
 const one=await walletFromPhrase(fixture);const backup=await encryptWallet(one.secretBytes,'fixture-desktop-password',one.address),file=JSON.stringify(backup);
 assert.ok(!file.includes(fixture)&&!file.includes(one.secretKeyB64));const phone=await verifyBackupFile(file,'fixture-desktop-password');assert.equal(phone.address,one.address);
 const mobileBackup=await encryptWallet(phone.secretKey,'fixture-mobile-password',phone.address);const returned=await verifyBackupFile(JSON.stringify(mobileBackup),'fixture-mobile-password');
 assert.equal(returned.address,one.address);assert.equal(returned.secretKeyB64,one.secretKeyB64);const msg=new TextEncoder().encode('unfunded local recovery test');assert.ok(nacl.sign.detached.verify(msg,nacl.sign.detached(msg,returned.secretKey),bs58.decode(one.address)));
 await assert.rejects(decryptWallet(backup,'wrong-password'));const tampered={...backup,ciphertext:backup.ciphertext.slice(0,4)+'AAAA'+backup.ciphertext.slice(8)};await assert.rejects(decryptWallet(tampered,'fixture-desktop-password'));one.secretBytes.fill(0);phone.secretKey.fill(0);returned.secretKey.fill(0);
});
test('key integrity rejects old malformed keypairs and cross-wallet metadata',async()=>{
 const key=nacl.sign.keyPair.fromSeed(new Uint8Array(32));const address=bs58.encode(key.publicKey),bad=new Uint8Array(key.secretKey);bad[40]^=1;
 assert.throws(()=>validateWalletKey(bad));assert.throws(()=>validateWalletKey(key.secretKey,'other-wallet'));await assert.rejects(encryptWallet(bad,'test-password',address));key.secretKey.fill(0);bad.fill(0);
});
async function oldFile(secret,address){
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));const base=await crypto.subtle.importKey('raw',new TextEncoder().encode('legacy-test-password'),'PBKDF2',false,['deriveKey']);const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:1000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt']);const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify({address,secretKey:bufToB64(secret)})));return {version:1,iterations:1000,salt:bufToB64(salt),iv:bufToB64(iv),ciphertext:bufToB64(new Uint8Array(ciphertext))};
}
test('legacy encrypted backup compatibility retains key integrity checks and bounded input work',async()=>{
 const pair=nacl.sign.keyPair.fromSeed(new Uint8Array(32)),address=bs58.encode(pair.publicKey),legacy=await oldFile(pair.secretKey,address);const r=await verifyBackupFile(JSON.stringify(legacy),'legacy-test-password');assert.equal(r.address,address);r.secretKey.fill(0);
 const forged=await oldFile(pair.secretKey,bs58.encode(nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(1)).publicKey));await assert.rejects(decryptWallet(forged,'legacy-test-password'));
 for(const b of [{...legacy,iterations:2147483647},{...legacy,iterations:-1},{...legacy,kdf:'unknown'},{...legacy,iv:'AA=='},{...legacy,salt:'AA=='}])await assert.rejects(decryptWallet(b,'legacy-test-password'));await assert.rejects(verifyBackupFile('x'.repeat(65537),'password'));pair.secretKey.fill(0);
});
test('device QR links carry public address only and retain customer portal context',()=>{
 const address=bs58.encode(nacl.sign.keyPair.fromSeed(new Uint8Array(32)).publicKey),u=new URL(walletRestoreUrl('https://main.opentill.io',address));assert.equal(u.pathname,'/SMPFWalletOnboarding');assert.deepEqual([...u.searchParams.keys()],['restore','address']);assert.equal(u.searchParams.get('address'),address);assert.equal(u.hash,'');const customer=new URL(walletRestoreUrl('https://main.opentill.io',address,true));assert.equal(customer.pathname,'/CustomerPortal');assert.equal(customer.searchParams.get('wallet'),'restore');
});
