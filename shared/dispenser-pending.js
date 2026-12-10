import {Buffer} from 'buffer';
import bs58 from 'bs58';
import {PublicKey,Transaction} from '@solana/web3.js';

export function dispenserPendingKey(mode,context,buyer){
  if(!buyer)return null;
  try{new PublicKey(buyer);}catch{return null;}
  if(mode==='smpf'&&(!context?.kind||!context?.identityId))return null;
  const identity=mode==='smpf'?`${context.kind}:${context.identityId}:${context.ownerId}`:'external';
  return `opentill:dispenser-pending:${encodeURIComponent(identity)}:${buyer}`;
}
export function validPendingPurchase(value,buyer){
  try{
    if(!value||value.buyer!==buyer||!/^[a-f0-9-]{36}$/i.test(value.id)||typeof value.transaction!=='string'||value.transaction.length>20000)return null;
    for(const field of ['duc','bonus'])if(typeof value[field]!=='string'||!/^\d+(\.\d{1,9})?$/.test(value[field]))return null;
    const transaction=Transaction.from(Buffer.from(value.transaction,'base64'));
    if(transaction.feePayer?.toBase58()!==buyer||!transaction.verifySignatures(true)||bs58.encode(transaction.signature)!==value.signature)return null;
    return {id:value.id,buyer,signature:value.signature,transaction:value.transaction,duc:value.duc,bonus:value.bonus};
  }catch{return null;}
}
export function readPendingPurchase(storage,key,buyer){
  if(!key)return null;
  const saved=storage.getItem(key);
  if(!saved)return null;
  const purchase=validPendingPurchase(JSON.parse(saved),buyer);
  if(!purchase)throw Error('Saved purchase details could not be verified. Check your wallet transactions before buying again.');
  return purchase;
}
export function savePendingPurchase(storage,key,purchase){
  if(!key||!validPendingPurchase(purchase,purchase.buyer))throw Error('Purchase tracking could not be prepared. Nothing was submitted.');
  storage.setItem(key,JSON.stringify(purchase));
}
