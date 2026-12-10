import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Keypair,PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {NAME_PROGRAM_ID,SNS_ROOT_DOMAIN_ACCOUNT,CENTRAL_STATE,getSnsDomainKeySync,getReverseKeySync,REGISTER_PROGRAM_ID,Record,getRecordV2Key} from '@bonfida/spl-name-service';
import {SNS_RECORDS_ID,CENTRAL_STATE_SNS_RECORDS} from '@bonfida/sns-records';
import {SNS_AUTHORITY,SNS_MAINNET_GENESIS,snsUserSigned,snsAuthoritySigned} from '../sns-policy.js';
import {getSNSReadiness,buildUserPaidSNS,verifySNSName,buildSNSAuthorityTransfer,getSNSParentPayment,verifySNSAuthorityState,verifySNSParentRecords} from '../sns-chain.js';
import {loadSNSSigner} from '../sns-signer.js';

const parent = getSnsDomainKeySync('opentill').pubkey;
const encode = tx => tx.serialize({requireAllSignatures:false}).toString('base64');
const account = (owner,parentName=parent,nameClass=PublicKey.default,data=Buffer.alloc(0)) => ({owner:NAME_PROGRAM_ID,executable:false,data:Buffer.concat([parentName.toBuffer(),owner.toBuffer(),nameClass.toBuffer(),data])});
const reverseAccount = label => {
  const name = Buffer.from('\0'+label),size = Buffer.alloc(4);size.writeUInt32LE(name.length);
  return account(CENTRAL_STATE,parent,CENTRAL_STATE,Buffer.concat([size,name]));
};
const solRecord = (authority,payment) => {
  const header=Buffer.alloc(8);header.writeUInt16LE(1,0);header.writeUInt16LE(1,2);header.writeUInt32LE(32,4);
  return account(CENTRAL_STATE_SNS_RECORDS,parent,CENTRAL_STATE_SNS_RECORDS,Buffer.concat([header,authority.toBuffer(),payment.toBuffer(),payment.toBuffer()]));
};
const v2Record = (authority,content,association=0,verifier=PublicKey.default) => {
  const body=Buffer.from(content),header=Buffer.alloc(8);header.writeUInt16LE(1,0);header.writeUInt16LE(association,2);header.writeUInt32LE(body.length,4);
  return account(CENTRAL_STATE_SNS_RECORDS,parent,CENTRAL_STATE_SNS_RECORDS,Buffer.concat([header,authority.toBuffer(),...(association?[verifier.toBuffer()]:[]),body]));
};
function rpc(authority) {
  const accounts = new Map([[parent.toBase58(),account(authority,SNS_ROOT_DOMAIN_ACCOUNT)]]),rentSizes=[];
  return {
    accounts,rentSizes,
    getGenesisHash:async()=>SNS_MAINNET_GENESIS,
    getAccountInfo:async(key,commitment)=>{assert.equal(commitment,'finalized');return accounts.get(key.toBase58())||null;},
    getMultipleAccountsInfo:async(keys,commitment)=>{assert.equal(commitment,'finalized');return keys.map(key=>accounts.get(key.toBase58())||null);},
    getProgramAccounts:async(program,options)=>{assert.ok(program.equals(NAME_PROGRAM_ID));assert.equal(options.commitment,'finalized');return [...accounts].filter(([,info])=>info.data?.subarray(0,32).equals(parent.toBuffer())).map(([key,info])=>({pubkey:new PublicKey(key),account:info}));},
    getLatestBlockhash:async()=>({blockhash:Keypair.generate().publicKey.toBase58(),lastValidBlockHeight:100}),
    getMinimumBalanceForRentExemption:async(size,commitment)=>{assert.equal(commitment,'finalized');rentSizes.push(size);return size*10;},
    getFeeForMessage:async(message,commitment)=>{assert.equal(commitment,'finalized');return {value:message.header.numRequiredSignatures*5000};}
  };
}

test('user owns the child and pays both SNS rents and both-signature network fee',async()=>{
  const signer=Keypair.generate(),user=Keypair.generate(),c=rpc(signer.publicKey),label='pizza🍕';
  const result=await buildUserPaidSNS(c,label,user.publicKey.toBase58(),{signer});
  const tx=result.tx,name=tx.instructions[0],reverse=tx.instructions[1];
  assert.equal(tx.feePayer.toBase58(),user.publicKey.toBase58());
  assert.equal(name.programId.toBase58(),NAME_PROGRAM_ID.toBase58());
  assert.equal(name.keys[1].pubkey.toBase58(),user.publicKey.toBase58());
  assert.equal(name.keys[3].pubkey.toBase58(),user.publicKey.toBase58());
  assert.equal(name.keys[6].pubkey.toBase58(),signer.publicKey.toBase58());
  assert.equal(reverse.programId.toBase58(),REGISTER_PROGRAM_ID.toBase58());
  assert.equal(reverse.keys[5].pubkey.toBase58(),user.publicKey.toBase58());
  assert.equal(reverse.keys[8].pubkey.toBase58(),signer.publicKey.toBase58());
  const reverseSize=100+Buffer.byteLength('\0'+label);
  assert.deepEqual(c.rentSizes,[96,reverseSize]);
  assert.deepEqual(result.fee_quote,{currency:'SOL',network_fee_lamports:10000,rent_lamports:960+reverseSize*10,platform_fee_lamports:0,total_lamports:10960+reverseSize*10});
  assert.ok(tx.verifySignatures(false));assert.equal(tx.verifySignatures(),false);
  const prepared=encode(tx);tx.partialSign(user);
  const signed=snsUserSigned(prepared,encode(tx),user.publicKey.toBase58(),signer.publicKey.toBase58());
  assert.ok(signed.bytes.length>0);assert.ok(signed.signature.length>80);
});

test('exact message and both wallet signatures bind account, payer, recipient and instructions',async()=>{
  const signer=Keypair.generate(),user=Keypair.generate(),other=Keypair.generate(),c=rpc(signer.publicKey);
  const {tx}=await buildUserPaidSNS(c,'merchant',user.publicKey.toBase58(),{signer});
  const prepared=encode(tx);
  assert.throws(()=>snsUserSigned(prepared,prepared,user.publicKey.toBase58(),signer.publicKey.toBase58()),{code:'SNS_SIGNATURE_INVALID'});
  tx.partialSign(user);const signed=encode(tx);
  assert.throws(()=>snsUserSigned(prepared,signed,other.publicKey.toBase58(),signer.publicKey.toBase58()),{code:'SNS_SIGNATURE_INVALID'});
  assert.throws(()=>snsUserSigned(prepared,signed,user.publicKey.toBase58(),other.publicKey.toBase58()),{code:'SNS_SIGNATURE_INVALID'});
  const altered=Transaction.from(Buffer.from(signed,'base64'));
  altered.add(SystemProgram.transfer({fromPubkey:user.publicKey,toPubkey:other.publicKey,lamports:1}));
  // Even valid signatures from both parties cannot replace the approved message.
  altered.sign(user,signer);
  assert.throws(()=>snsUserSigned(prepared,encode(altered),user.publicKey.toBase58(),signer.publicKey.toBase58()),{code:'SNS_TRANSACTION_CHANGED'});
  const missingAuthority=Transaction.from(Buffer.from(prepared,'base64'));
  missingAuthority.signatures.forEach(entry=>entry.signature=null);
  assert.throws(()=>snsUserSigned(encode(missingAuthority),signed,user.publicKey.toBase58(),signer.publicKey.toBase58()),{code:'SNS_SIGNATURE_INVALID'});
  assert.throws(()=>snsUserSigned(prepared+'!',signed,user.publicKey.toBase58(),signer.publicKey.toBase58()),{code:'SNS_TRANSACTION_CHANGED'});
});

test('mainnet, parent owner, root and class are checked before any partial signature',async()=>{
  const signer=Keypair.generate(),user=Keypair.generate();
  await assert.rejects(buildUserPaidSNS({...rpc(signer.publicKey),getGenesisHash:async()=> 'devnet'},'merchant',user.publicKey.toBase58(),{signer}),{code:'SNS_WRONG_NETWORK'});
  await assert.rejects(buildUserPaidSNS(rpc(user.publicKey),'merchant',user.publicKey.toBase58(),{signer}),{code:'SNS_PARENT_OWNER_MISMATCH'});
  await assert.rejects(buildUserPaidSNS(rpc(signer.publicKey),'merchant',signer.publicKey.toBase58(),{signer}),{code:'SNS_USER_PAYER_REQUIRED'});
  for(const state of [account(signer.publicKey,PublicKey.default),account(signer.publicKey,SNS_ROOT_DOMAIN_ACCOUNT,user.publicKey),{owner:SystemProgram.programId,data:Buffer.alloc(96)}]) {
    const c=rpc(signer.publicKey);c.accounts.set(parent.toBase58(),state);
    await assert.rejects(buildUserPaidSNS(c,'merchant',user.publicKey.toBase58(),{signer}));
  }
});

test('existing names are never overwritten; matching reverse records are reused without rent',async()=>{
  const signer=Keypair.generate(),user=Keypair.generate(),c=rpc(signer.publicKey),key=getSnsDomainKeySync('merchant.opentill').pubkey,reverse=getReverseKeySync('merchant.opentill',true);
  c.accounts.set(key.toBase58(),account(user.publicKey));
  await assert.rejects(buildUserPaidSNS(c,'merchant',user.publicKey.toBase58(),{signer}),{code:'SNS_NAME_EXISTS'});
  c.accounts.delete(key.toBase58());c.accounts.set(reverse.toBase58(),reverseAccount('merchant'));
  const result=await buildUserPaidSNS(c,'merchant',user.publicKey.toBase58(),{signer});
  assert.equal(result.tx.instructions.length,1);assert.equal(result.fee_quote.rent_lamports,960);
  c.accounts.set(reverse.toBase58(),reverseAccount('another'));
  await assert.rejects(buildUserPaidSNS(c,'merchant',user.publicKey.toBase58(),{signer}),{code:'SNS_REVERSE_INVALID'});
});

test('finalized verification requires exact child owner, SNS parent/class and reverse record',async()=>{
  const signer=Keypair.generate(),user=Keypair.generate(),c=rpc(signer.publicKey),key=getSnsDomainKeySync('merchant.opentill').pubkey,reverse=getReverseKeySync('merchant.opentill',true);
  c.accounts.set(key.toBase58(),account(user.publicKey));c.accounts.set(reverse.toBase58(),reverseAccount('merchant'));
  assert.equal((await verifySNSName(c,'merchant',user.publicKey.toBase58())).verified,true);
  await assert.rejects(verifySNSName(c,'merchant',signer.publicKey.toBase58()),{code:'SNS_NAME_OWNER_MISMATCH'});
  c.accounts.set(key.toBase58(),account(user.publicKey,parent,signer.publicKey));
  await assert.rejects(verifySNSName(c,'merchant',user.publicKey.toBase58()),{code:'SNS_NAME_OWNER_MISMATCH'});
  c.accounts.set(key.toBase58(),account(user.publicKey));c.accounts.delete(reverse.toBase58());
  await assert.rejects(verifySNSName(c,'merchant',user.publicKey.toBase58()));
});

test('readiness clearly distinguishes missing key, owner transfer, wrong owner and ready',async()=>{
  const signer=Keypair.generate(),original=new PublicKey(SNS_AUTHORITY),c=rpc(original);
  const missing=await getSNSReadiness(c,{loadSigner:()=>loadSNSSigner({file:''})});
  assert.equal(missing.configured,false);assert.equal(missing.code,'SNS_SIGNER_NOT_CONFIGURED');assert.equal(missing.current_owner,SNS_AUTHORITY);
  const transfer=await getSNSReadiness(c,{loadSigner:()=>signer});
  assert.equal(transfer.configured,true);assert.equal(transfer.can_register,false);assert.equal(transfer.code,'SNS_AUTHORITY_TRANSFER_REQUIRED');assert.equal(transfer.authority,signer.publicKey.toBase58());
  const wrong=await getSNSReadiness(rpc(Keypair.generate().publicKey),{loadSigner:()=>signer});assert.equal(wrong.code,'SNS_PARENT_OWNER_MISMATCH');
  const transferred=rpc(signer.publicKey);
  const unpreserved=await getSNSReadiness(transferred,{loadSigner:()=>signer});assert.equal(unpreserved.can_register,false);assert.equal(unpreserved.code,'SNS_PARENT_PAYMENT_MISMATCH');
  transferred.accounts.set(getRecordV2Key('opentill',Record.SOL).toBase58(),solRecord(signer.publicKey,original));
  const ready=await getSNSReadiness(transferred,{loadSigner:()=>signer});assert.equal(ready.can_register,true);assert.equal(ready.payment_address,SNS_AUTHORITY);
  const failed=await getSNSReadiness({...c,getGenesisHash:async()=>{throw new Error('PRIVATE RPC URL');}},{loadSigner:()=>signer});
  assert.equal(failed.code,'SNS_RPC_UNAVAILABLE');assert.ok(!JSON.stringify(failed).includes('PRIVATE'));
});

test('one-time setup atomically transfers parent and preserves original payment wallet with verified SOL record',async()=>{
  const signer=Keypair.generate(),c=rpc(new PublicKey(SNS_AUTHORITY));
  const result=await buildSNSAuthorityTransfer(c,{signer});
  assert.equal(result.authority,signer.publicKey.toBase58());assert.equal(result.tx.feePayer.toBase58(),SNS_AUTHORITY);
  assert.equal(result.tx.instructions.length,5);
  const ix=result.tx.instructions[0];assert.equal(ix.programId.toBase58(),NAME_PROGRAM_ID.toBase58());assert.ok(ix.keys[0].pubkey.equals(parent));
  assert.equal(ix.data[0],2);assert.ok(ix.data.subarray(1).equals(signer.publicKey.toBuffer()));
  for(const recordInstruction of result.tx.instructions.slice(1)) {
    assert.ok(recordInstruction.programId.equals(SNS_RECORDS_ID));
    assert.equal(recordInstruction.keys[2].pubkey.toBase58(),SNS_AUTHORITY);
  }
  assert.equal(result.tx.compileMessage().header.numRequiredSignatures,2);
  assert.ok(result.tx.verifySignatures(false));assert.equal(result.tx.verifySignatures(),false);
  assert.deepEqual(c.rentSizes,[200]);
  assert.deepEqual(result.fee_quote,{currency:'SOL',network_fee_lamports:10000,rent_lamports:2000,platform_fee_lamports:0,total_lamports:12000});
  assert.equal(result.payment_address,SNS_AUTHORITY);
  assert.equal(result.parent_record_address,getRecordV2Key('opentill',Record.SOL).toBase58());
  assert.throws(()=>snsAuthoritySigned(encode(result.tx),encode(result.tx),signer.publicKey.toBase58()),{code:'SNS_AUTHORITY_SIGNATURE_INVALID'});
  await assert.rejects(buildSNSAuthorityTransfer(c,{signer,wallet:signer.publicKey.toBase58()}),{code:'SNS_PARENT_OWNER_REQUIRED'});
  await assert.rejects(buildSNSAuthorityTransfer(rpc(signer.publicKey),{signer}),{code:'SNS_PARENT_OWNER_MISMATCH'});
  c.accounts.set(getRecordV2Key('opentill',Record.SOL).toBase58(),{data:Buffer.alloc(200)});
  await assert.rejects(buildSNSAuthorityTransfer(c,{signer}));
});

test('authority verification requires unchanged parent SOL destination as well as ownership',async()=>{
  const signer=Keypair.generate(),owner=new PublicKey(SNS_AUTHORITY),c=rpc(owner);
  assert.equal(await getSNSParentPayment(c),SNS_AUTHORITY);
  c.accounts.set(parent.toBase58(),account(signer.publicKey,SNS_ROOT_DOMAIN_ACCOUNT));
  await assert.rejects(verifySNSAuthorityState(c,signer.publicKey.toBase58(),SNS_AUTHORITY),{code:'SNS_PARENT_PAYMENT_MISMATCH'});
  c.accounts.set(getRecordV2Key('opentill',Record.SOL).toBase58(),solRecord(signer.publicKey,owner));
  assert.equal((await verifySNSAuthorityState(c,signer.publicKey.toBase58(),SNS_AUTHORITY)).verified,true);
  await assert.rejects(verifySNSAuthorityState(c,owner.toBase58(),SNS_AUTHORITY),{code:'SNS_PARENT_OWNER_MISMATCH'});
  await assert.rejects(getSNSParentPayment({...c,getMultipleAccountsInfo:async()=>{throw new Error('RPC timeout');}}),{status:503,code:'SNS_PARENT_PAYMENT_UNVERIFIED'});
});

test('authority setup preserves known and custom record content and association byte-for-byte',async()=>{
  const signer=Keypair.generate(),owner=new PublicKey(SNS_AUTHORITY),c=rpc(owner),custom=Keypair.generate().publicKey;
  const known=[[Record.Url,'https://example.com',3],[Record.Twitter,'opentill',0],[Record.Telegram,'opentill',0],[Record.Pic,'https://example.com/logo.png',0]];
  for(const[type,content,association]of known)c.accounts.set(getRecordV2Key('opentill',type).toBase58(),v2Record(owner,content,association,Keypair.generate().publicKey));
  c.accounts.set(custom.toBase58(),v2Record(owner,'custom public record'));
  const setup=await buildSNSAuthorityTransfer(c,{signer}),records=setup.preserved_records;
  assert.equal(records.length,5);assert.equal(records.filter(record=>record.type===null).length,1);
  assert.equal(setup.tx.instructions.length,12);assert.ok(setup.tx.serialize({requireAllSignatures:false}).length<=1232);
  assert.equal(setup.fee_quote.rent_lamports,2000);
  assert.equal((await verifySNSParentRecords(c,records)).verified,true);
  const customInstruction=setup.tx.instructions.find(ix=>ix.keys[3]?.pubkey.equals(custom));
  assert.ok(customInstruction);assert.ok(customInstruction.programId.equals(SNS_RECORDS_ID));
  assert.throws(()=>snsAuthoritySigned(encode(setup.tx),encode(setup.tx),signer.publicKey.toBase58(),records.slice(1)),{code:'SNS_AUTHORITY_SIGNATURE_INVALID'});
  for(const record of records){const previous=c.accounts.get(record.address),after={...previous,data:Buffer.from(previous.data)};signer.publicKey.toBuffer().copy(after.data,104);c.accounts.set(record.address,after);}
  c.accounts.set(parent.toBase58(),account(signer.publicKey,SNS_ROOT_DOMAIN_ACCOUNT));
  c.accounts.set(getRecordV2Key('opentill',Record.SOL).toBase58(),solRecord(signer.publicKey,owner));
  assert.equal((await verifySNSAuthorityState(c,signer.publicKey.toBase58(),SNS_AUTHORITY,records)).verified,true);
  const modified=c.accounts.get(records[0].address);modified.data[modified.data.length-1]^=1;
  await assert.rejects(verifySNSAuthorityState(c,signer.publicKey.toBase58(),SNS_AUTHORITY,records),{code:'SNS_PARENT_RECORD_CHANGED'});
});

test('new, removed, stale or unsupported parent records fail preservation checks',async()=>{
  const signer=Keypair.generate(),owner=new PublicKey(SNS_AUTHORITY),c=rpc(owner),record=getRecordV2Key('opentill',Record.Url);
  const setup=await buildSNSAuthorityTransfer(c,{signer});
  c.accounts.set(record.toBase58(),v2Record(owner,'https://example.com'));
  await assert.rejects(verifySNSParentRecords(c,setup.preserved_records),{code:'SNS_PARENT_RECORD_CHANGED'});
  const one=await buildSNSAuthorityTransfer(c,{signer});c.accounts.delete(record.toBase58());
  await assert.rejects(verifySNSParentRecords(c,one.preserved_records),{code:'SNS_PARENT_RECORD_CHANGED'});
  c.accounts.set(record.toBase58(),v2Record(signer.publicKey,'https://example.com'));
  await assert.rejects(buildSNSAuthorityTransfer(c,{signer}),{code:'SNS_PARENT_RECORD_REVIEW_REQUIRED'});
  c.accounts.set(record.toBase58(),v2Record(owner,'https://example.com',1,owner));
  await assert.rejects(buildSNSAuthorityTransfer(c,{signer}),{code:'SNS_PARENT_RECORD_REVIEW_REQUIRED'});
});

test('private key loader preserves usable signing key and rejects unsafe/invalid files without secrets',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'opentill-sns-test-'));
  const webroot=path.join(directory,'webroot');fs.mkdirSync(webroot);
  const keyfile=path.join(directory,'authority.json'),fixture=Keypair.generate();
  fs.writeFileSync(keyfile,JSON.stringify([...fixture.secretKey]),{mode:0o600});
  try {
    const signer=loadSNSSigner({file:keyfile,appRoot:webroot});assert.ok(signer.publicKey.equals(fixture.publicKey));
    const tx=new Transaction({feePayer:signer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()}).add(SystemProgram.transfer({fromPubkey:signer.publicKey,toPubkey:Keypair.generate().publicKey,lamports:1}));
    tx.sign(signer);assert.ok(tx.verifySignatures());
    assert.throws(()=>loadSNSSigner({file:keyfile,appRoot:directory}),{code:'SNS_SIGNER_INVALID'});
    fs.writeFileSync(keyfile,'SECRET CONTENT malformed JSON');
    assert.throws(()=>loadSNSSigner({file:keyfile,appRoot:webroot}),error=>error.code==='SNS_SIGNER_INVALID'&&!error.message.includes('SECRET')&&!error.message.includes(directory));
    if(process.platform!=='win32') {
      fs.writeFileSync(keyfile,JSON.stringify([...fixture.secretKey]));fs.chmodSync(keyfile,0o644);
      assert.throws(()=>loadSNSSigner({file:keyfile,appRoot:webroot}),{code:'SNS_SIGNER_INVALID'});
    }
  } finally {
    const relative=path.relative(path.resolve(os.tmpdir()),path.resolve(directory));
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('unavailable fees cannot produce a partially signed transaction or fabricated quote',async()=>{
  const signer=Keypair.generate(),user=Keypair.generate(),c=rpc(signer.publicKey);
  await assert.rejects(buildUserPaidSNS({...c,getFeeForMessage:async()=>({value:null})},'merchant',user.publicKey.toBase58(),{signer}),{code:'SNS_FEE_UNAVAILABLE'});
  await assert.rejects(buildUserPaidSNS({...c,getMinimumBalanceForRentExemption:async()=>Number.NaN},'merchant',user.publicKey.toBase58(),{signer}),{code:'SNS_FEE_UNAVAILABLE'});
});
