import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import {preparedSNSTransaction,verifiedSNSSignedTransaction} from './snsTransaction.js';

function fixture(){
 const payer=Keypair.generate(),authority=Keypair.generate();
 const tx=new Transaction({feePayer:payer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()}).add(
  SystemProgram.transfer({fromPubkey:authority.publicKey,toPubkey:payer.publicKey,lamports:0})
 );
 tx.partialSign(authority);
 return {payer,authority,prepared:{transaction:tx.serialize({requireAllSignatures:false}).toString('base64'),quote:{network_fee_lamports:10000,rent_lamports:100,total_lamports:10100,platform_fee_lamports:0}}};
}
test('user signature preserves prepared authority signature and exact message',()=>{
 const {payer,prepared}=fixture(),address=payer.publicKey.toBase58();
 const original=preparedSNSTransaction(prepared,address),signed=preparedSNSTransaction(prepared,address);
 signed.partialSign(payer);
 const submitted=verifiedSNSSignedTransaction(original,signed,address);
 assert.ok(Transaction.from(Buffer.from(submitted,'base64')).verifySignatures());
});
test('incorrect wallet and tampered authority signature fail before wallet prompt',()=>{
 const {payer,prepared}=fixture();
 assert.throws(()=>preparedSNSTransaction(prepared,Keypair.generate().publicKey.toBase58()),/selected wallet/);
 const tx=Transaction.from(Buffer.from(prepared.transaction,'base64'));tx.signatures[1].signature[0]^=1;
 assert.throws(()=>preparedSNSTransaction({...prepared,transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64')},payer.publicKey.toBase58()),/signature is invalid/);
});
test('changed messages and absent payer signatures cannot be submitted',()=>{
 const {payer,prepared}=fixture(),address=payer.publicKey.toBase58(),original=preparedSNSTransaction(prepared,address);
 assert.throws(()=>verifiedSNSSignedTransaction(original,preparedSNSTransaction(prepared,address),address),/changed/);
 const changed=preparedSNSTransaction(prepared,address);changed.recentBlockhash=Keypair.generate().publicKey.toBase58();changed.partialSign(payer);
 assert.throws(()=>verifiedSNSSignedTransaction(original,changed,address),/changed/);
});
test('invalid or unexpected fees cannot be offered for signing',()=>{
 const {payer,prepared}=fixture(),address=payer.publicKey.toBase58();
 for(const quote of [{...prepared.quote,total_lamports:10101},{...prepared.quote,platform_fee_lamports:1},{...prepared.quote,rent_lamports:-1},{...prepared.quote,network_fee_lamports:NaN},{...prepared.quote,rent_lamports:0.5}]){
  assert.throws(()=>preparedSNSTransaction({...prepared,quote},address),/quote/);
 }
});
