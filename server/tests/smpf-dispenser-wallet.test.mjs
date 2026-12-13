import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import {createSMPFDispenserWallet} from '../../src/lib/smpfDispenserWallet.js';
import {DUC_MINT} from '../../src/lib/ducPricing.js';

const buyer=Keypair.generate(),other=Keypair.generate(),vault=Keypair.generate();
const address=buyer.publicKey.toBase58();
const user={id:'user-a',wallet_address:address};
const backup={version:1,fixture:true};
const record={address,user_id:user.id,backup};
function transaction(){
  const tx=new Transaction({feePayer:buyer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()});
  tx.add(SystemProgram.transfer({fromPubkey:buyer.publicKey,toPubkey:vault.publicKey,lamports:1}));
  tx.add(SystemProgram.transfer({fromPubkey:vault.publicKey,toPubkey:buyer.publicKey,lamports:1}));
  tx.partialSign(vault);return tx;
}
function fixture(overrides={}){
  const state={decrypted:[],listed:[],passwords:[]};
  const helper=createSMPFDispenserWallet({
    getUser:async()=>user,isPreview:async()=>false,
    listWallets:async ownerId=>{state.listed.push(ownerId);return [record];},
    getWallet:async()=>record,
    decryptWallet:async(_backup,password)=>{state.passwords.push(password);const result={address,secretKey:Uint8Array.from(buyer.secretKey),secretKeyB64:'test-only'};state.decrypted.push(result);return result;},
    ...overrides,
  });
  return {...helper,state};
}

test('list is scoped to current owner and exposes no encrypted or plaintext key material',async()=>{
  const local=fixture({listWallets:async ownerId=>{assert.equal(ownerId,user.id);return [record,{address:other.publicKey.toBase58(),user_id:'user-b',backup},{address:other.publicKey.toBase58(),backup},{address,backup}];}});
  const result=await local.loadSMPFDispenserWallets();
  assert.deepEqual(result.wallets,[{address},{address}]);
  assert.doesNotMatch(JSON.stringify(result),/backup|secret|fixture/);
  assert.equal(result.ownerId,user.id);
});

test('absent identity never enumerates all saved wallets',async()=>{
  const local=fixture({getUser:async()=>null});
  await assert.rejects(local.loadSMPFDispenserWallets(),/Sign in/);
  assert.deepEqual(local.state.listed,[]);
});

test('demo and preview sessions cannot load or sign SMPF purchases',async()=>{
  for(const changes of [{demo_session:true},{is_impersonating:true},{is_demo:true},{merchant_id:'demo'}]){
    const local=fixture({getUser:async()=>({...user,...changes})});
    await assert.rejects(local.loadSMPFDispenserWallets(),/Exit/);
    assert.deepEqual(local.state.listed,[]);
  }
  await assert.rejects(fixture({isPreview:async()=>true}).loadSMPFDispenserWallets(),/preview/);
});

test('local password approval adds only buyer signature and preserves vault signature',async()=>{
  const local=fixture(),context=await local.loadSMPFDispenserWallets(),tx=transaction();
  const vaultSignature=Buffer.from(tx.signatures.find(s=>s.publicKey.equals(vault.publicKey)).signature);
  const message=tx.serializeMessage();
  const result=await local.signSMPFDispenserTransaction({transaction:tx,address,password:'fixture-wallet-password',context});
  assert.equal(result,tx);assert.equal(result.verifySignatures(),true);
  assert.deepEqual(result.serializeMessage(),message);
  assert.deepEqual(result.signatures.find(s=>s.publicKey.equals(vault.publicKey)).signature,vaultSignature);
  assert.deepEqual(local.state.passwords,['fixture-wallet-password']);
  assert.ok(local.state.decrypted[0].secretKey.every(value=>value===0));
  assert.equal(local.state.decrypted[0].secretKeyB64,'');
});

test('wrong local owner and changed bound address are rejected before decryption',async()=>{
  const local=fixture(),context=await local.loadSMPFDispenserWallets();
  for(const overrides of [{getWallet:async()=>({...record,user_id:'user-b'})},{getUser:async()=>({...user,wallet_address:other.publicKey.toBase58()})}]){
    const changed=fixture(overrides);
    await assert.rejects(changed.signSMPFDispenserTransaction({transaction:transaction(),address,password:'fixture',context}),/own account|changed/);
    assert.equal(changed.state.decrypted.length,0);
  }
});

test('switching accounts while decrypting cannot sign and wipes temporary key bytes',async()=>{
  let calls=0;
  const local=fixture({getUser:async()=>++calls<3?user:{...user,id:'user-b'}});
  const context=await local.loadSMPFDispenserWallets(),tx=transaction();
  await assert.rejects(local.signSMPFDispenserTransaction({transaction:tx,address,password:'fixture',context}),/changed while unlocking/);
  assert.equal(tx.signatures.find(s=>s.publicKey.equals(buyer.publicKey)).signature,null);
  assert.ok(local.state.decrypted[0].secretKey.every(value=>value===0));
});

test('mismatched backup key is rejected and wiped',async()=>{
  const recovered={address,secretKey:Uint8Array.from(other.secretKey),secretKeyB64:'fixture'};
  const local=fixture({decryptWallet:async()=>recovered}),context=await local.loadSMPFDispenserWallets();
  await assert.rejects(local.signSMPFDispenserTransaction({transaction:transaction(),address,password:'fixture',context}),/backup key/);
  assert.ok(recovered.secretKey.every(value=>value===0));assert.equal(recovered.secretKeyB64,'');
});

test('password and fee-payer checks precede local decryption',async()=>{
  const local=fixture(),context=await local.loadSMPFDispenserWallets();
  await assert.rejects(local.signSMPFDispenserTransaction({transaction:transaction(),address,password:'',context}),/password/);
  const tx=transaction();tx.feePayer=other.publicKey;
  await assert.rejects(local.signSMPFDispenserTransaction({transaction:tx,address,password:'fixture',context}),/selected SMPF wallet/);
  assert.equal(local.state.decrypted.length,0);
});

const customerContext={customerId:'customer-1',customerKey:'member@example.test',sessionPin:'123456',walletAddress:address};
const customer={id:customerContext.customerId,email:customerContext.customerKey};
function customerFixture(overrides={}){
  return fixture({getUser:async()=>{throw Object.assign(new Error('not signed in'),{status:401});},
    verifyCustomer:async supplied=>{assert.equal(supplied,customerContext);return {success:true,customer};},
    listWallets:async owner=>{assert.equal(owner,customerContext.customerKey);return [{...record,user_id:owner},{...record,user_id:null},{...record,user_id:'another@example.test'},{address:other.publicKey.toBase58(),user_id:owner,backup}];},
    getWallet:async()=>({...record,user_id:customerContext.customerKey}),...overrides});
}

test('customer PIN identity supports only that customer owner and exact supplied wallet',async()=>{
  const local=customerFixture(),context=await local.loadSMPFDispenserWallets(customerContext);
  assert.deepEqual(context.wallets,[{address}]);assert.equal(context.kind,'customer');
  const tx=await local.signSMPFDispenserTransaction({transaction:transaction(),address,password:'fixture-wallet-password',context,customerContext});
  assert.equal(tx.verifySignatures(),true);
  assert.ok(local.state.decrypted[0].secretKey.every(value=>value===0));
});

test('customer ID or identifier mismatch and missing PIN do not enumerate local wallets',async()=>{
  for(const returned of [{...customer,id:'customer-2'},{...customer,email:'another@example.test'},null]){
    let listed=false;const local=customerFixture({verifyCustomer:async()=>({success:true,customer:returned}),listWallets:async()=>{listed=true;return[];}});
    await assert.rejects(local.loadSMPFDispenserWallets(customerContext),/Customer session changed/);assert.equal(listed,false);
  }
  await assert.rejects(customerFixture().loadSMPFDispenserWallets({...customerContext,sessionPin:''}),/customer portal again/);
});

test('a wallet-authenticated customer can use only their verified portal and local SMPF backup, without a PIN',async()=>{
  const signedIn = {...customerContext,sessionPin:undefined};
  let checks = 0;
  const local = customerFixture({
    getUser:async()=>({id:'platform-user',role:'customer'}),
    verifyCustomer:async input=>{
      assert.equal(input, signedIn);
      checks++;
      return {success:true,customer};
    },
  });
  const context = await local.loadSMPFDispenserWallets(signedIn);
  assert.deepEqual(context.wallets,[{address}]);
  const signed = await local.signSMPFDispenserTransaction({
    transaction:transaction(),address,password:'fixture-wallet-password',context,customerContext:signedIn,
  });
  assert.equal(signed.verifySignatures(),true);
  assert.equal(checks,3);
});

test('missing wallet proof or a changed customer blocks the dispenser before listing or signing',async()=>{
  const signedIn={...customerContext,sessionPin:undefined};
  for(const role of [undefined,'merchant_owner','customer']){
    const local=customerFixture({
      getUser:async()=>role?{id:'user',role}:null,
      verifyCustomer:async()=>({success:true,requires_link:true}),
      listWallets:async()=>assert.fail('An unverified account must not enumerate backups'),
    });
    await assert.rejects(local.loadSMPFDispenserWallets(signedIn),/customer portal again|Customer session changed/);
  }
  let checks=0;
  const local=customerFixture({
    getUser:async()=>({id:'user',role:'customer'}),
    verifyCustomer:async()=>({success:true,customer:++checks===3?{...customer,id:'different'}:customer}),
  });
  const context=await local.loadSMPFDispenserWallets(signedIn),tx=transaction();
  await assert.rejects(local.signSMPFDispenserTransaction({transaction:tx,address,password:'fixture',context,customerContext:signedIn}),/Customer session changed/);
  assert.equal(tx.signatures.find(s=>s.publicKey.equals(buyer.publicKey)).signature,null);
  assert.ok(local.state.decrypted[0].secretKey.every(value=>value===0));
});

test('customer verification still blocks preview, demo, and forbidden platform sessions',async()=>{
  for(const overrides of [{isPreview:async()=>true},{getUser:async()=>({...user,demo_session:true})},{getUser:async()=>{throw Object.assign(new Error('forbidden'),{status:403});}}]){
    await assert.rejects(customerFixture(overrides).loadSMPFDispenserWallets(customerContext));
  }
});

const verifiedBinding=(wallet=address)=>({success:true,ownership_verified:true,network:'solana',mint:DUC_MINT,wallet_address:wallet});

test('wallet-only account resolves its verified binding and sorts it before older owned wallets',async()=>{
  let verifiedCalls=0;
  const local=fixture({getUser:async()=>({id:user.id}),getVerifiedWallet:async()=>{verifiedCalls++;return verifiedBinding();},
    listWallets:async owner=>{assert.equal(owner,user.id);return [{address:other.publicKey.toBase58(),user_id:owner,backup},{address,backup},{address:vault.publicKey.toBase58(),backup}];}});
  const context=await local.loadSMPFDispenserWallets();
  assert.equal(context.boundAddress,address);
  assert.deepEqual(context.wallets,[{address},{address:other.publicKey.toBase58()}]);
  assert.equal(verifiedCalls,1);
});

test('existing profile binding does not require the fallback endpoint',async()=>{
  const local=fixture({getVerifiedWallet:async()=>{throw Error('Fallback must not replace a profile binding');}});
  assert.equal((await local.loadSMPFDispenserWallets()).boundAddress,address);
});

test('failed or unverified fallback never enumerates stale local wallets',async()=>{
  const failures=[Object.assign(Error('forbidden'),{status:403}),Object.assign(Error('selection required'),{status:409}),Error('network unavailable')];
  for(const failure of failures){
    const local=fixture({getUser:async()=>({id:user.id}),getVerifiedWallet:async()=>{throw failure;}});
    await assert.rejects(local.loadSMPFDispenserWallets(),error=>error===failure);
    assert.deepEqual(local.state.listed,[]);
  }
  for(const override of [{success:false},{ownership_verified:false},{network:'devnet'},{mint:'other'},{wallet_address:'invalid'}]){
    const local=fixture({getUser:async()=>({id:user.id}),getVerifiedWallet:async()=>({...verifiedBinding(),...override})});
    await assert.rejects(local.loadSMPFDispenserWallets(),/verify|invalid/);
    assert.deepEqual(local.state.listed,[]);
  }
});

test('account or profile binding changes during fallback verification are rejected',async()=>{
  for(const changedUser of [{id:'user-b'},{id:user.id,wallet_address:other.publicKey.toBase58()},{id:user.id,demo_session:true}]){
    let calls=0;
    const local=fixture({getUser:async()=>++calls===1?{id:user.id}:changedUser,getVerifiedWallet:async()=>verifiedBinding()});
    await assert.rejects(local.loadSMPFDispenserWallets(),/changed|Exit/);
    assert.deepEqual(local.state.listed,[]);
  }
});

test('fallback ownership is checked again before and after local decryption',async()=>{
  let verifiedCalls=0;
  const local=fixture({getUser:async()=>({id:user.id}),getVerifiedWallet:async()=>{verifiedCalls++;return verifiedBinding();}});
  const context=await local.loadSMPFDispenserWallets();
  const signed=await local.signSMPFDispenserTransaction({transaction:transaction(),address,password:'fixture',context});
  assert.equal(signed.verifySignatures(),true);
  assert.equal(verifiedCalls,3);
});

test('changed verified fallback cannot sign with the earlier binding',async()=>{
  for(const changeAt of [2,3]){
    let verifiedCalls=0;
    const local=fixture({getUser:async()=>({id:user.id}),getVerifiedWallet:async()=>verifiedBinding(++verifiedCalls>=changeAt?other.publicKey.toBase58():address)});
    const context=await local.loadSMPFDispenserWallets(),tx=transaction();
    await assert.rejects(local.signSMPFDispenserTransaction({transaction:tx,address,password:'fixture',context}),/changed/);
    assert.equal(tx.signatures.find(s=>s.publicKey.equals(buyer.publicKey)).signature,null);
    if(changeAt===2)assert.equal(local.state.decrypted.length,0);
    else assert.ok(local.state.decrypted[0].secretKey.every(value=>value===0));
  }
});
