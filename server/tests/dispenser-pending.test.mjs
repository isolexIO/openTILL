import test from 'node:test';
import assert from 'node:assert/strict';
import bs58 from 'bs58';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import {dispenserPendingKey,readPendingPurchase,savePendingPurchase,validPendingPurchase} from '../../shared/dispenser-pending.js';

function fixture(){const buyer=Keypair.generate(),destination=Keypair.generate().publicKey;const transaction=new Transaction({feePayer:buyer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()}).add(SystemProgram.transfer({fromPubkey:buyer.publicKey,toPubkey:destination,lamports:1}));transaction.sign(buyer);return {id:'62aeb1d9-3860-48c3-bc15-9ee4704ccab7',buyer:buyer.publicKey.toBase58(),signature:bs58.encode(transaction.signature),transaction:transaction.serialize().toString('base64'),duc:'10',bonus:'1'};}
test('pending purchase survives a new component using the same session storage',()=>{
 const purchase=fixture(),data=new Map(),storage={getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)};
 const key=dispenserPendingKey('smpf',{kind:'platform',identityId:'owner',ownerId:'owner'},purchase.buyer);
 savePendingPurchase(storage,key,purchase);assert.deepEqual(readPendingPurchase(storage,key,purchase.buyer),purchase);
});
test('pending records cannot cross wallet or account contexts',()=>{
 const purchase=fixture(),other=Keypair.generate().publicKey.toBase58();
 assert.equal(validPendingPurchase(purchase,other),null);
 assert.notEqual(dispenserPendingKey('smpf',{kind:'platform',identityId:'A',ownerId:'A'},purchase.buyer),dispenserPendingKey('smpf',{kind:'platform',identityId:'B',ownerId:'B'},purchase.buyer));
 assert.equal(dispenserPendingKey('smpf',null,purchase.buyer),null);
});
test('tampered or unsigned pending transactions cannot be restored',()=>{
 const purchase=fixture();assert.equal(validPendingPurchase({...purchase,signature:bs58.encode(new Uint8Array(64))},purchase.buyer),null);
 const tx=Transaction.from(Buffer.from(purchase.transaction,'base64'));tx.instructions[0].data[4]^=1;
 assert.equal(validPendingPurchase({...purchase,transaction:tx.serialize({verifySignatures:false}).toString('base64')},purchase.buyer),null);
});
test('failed persistence stops before any caller can submit and malformed saved state fails closed',()=>{
 const purchase=fixture();assert.throws(()=>savePendingPurchase({setItem(){throw Error('storage unavailable');}},'key',purchase),/storage unavailable/);
 assert.throws(()=>readPendingPurchase({getItem:()=>JSON.stringify({...purchase,transaction:'bad'})},'key',purchase.buyer),/could not be verified/);
});
