import bs58 from 'bs58';
import {Transaction} from '@solana/web3.js';

const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const result=(state,retryAllowed,message)=>({success:true,state,retryAllowed,message});
const unknown=()=>result('unknown',false,'The transaction status could not be verified. Keep this purchase and check again before paying.');
const pending=()=>result('pending',false,'The transaction may still settle. Check again before starting another purchase.');
const confirmed=()=>result('confirmed',false,'The transaction is confirmed on Solana. Confirm this purchase to update its receipt.');
const failed=()=>result('failed',true,'Solana finalized this transaction as failed. Its token transfers did not settle; network fees may have been charged. Request a fresh quote.');

export function signedDispenserPurchase(order,signature,encoded) {
  if(typeof signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(signature))fail(400,'Invalid purchase signature');
  if(typeof encoded!=='string'||encoded.length>30000||!encoded||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))fail(400,'Signed purchase transaction required');
  try{
    const wire=Buffer.from(encoded,'base64');if(wire.length>1232)throw Error('size');
    const signed=Transaction.from(wire),quoted=Transaction.from(Buffer.from(order.transaction_data,'base64'));
    if(!signed.feePayer||signed.feePayer.toBase58()!==order.buyer||!signed.verifySignatures()||!Buffer.from(signed.serializeMessage()).equals(quoted.serializeMessage())||!signed.signature||bs58.encode(signed.signature)!==signature)throw Error('mismatch');
    return signed;
  }catch{fail(400,'Signed transaction does not match this purchase and signature');}
}

function expiry(order) {
  let price;
  try{price=typeof order.price_quote==='string'?JSON.parse(order.price_quote):order.price_quote;}catch{return null;}
  const height=price?.dispenser?.last_valid_block_height;
  return Number.isSafeInteger(height)&&height>0?height:null;
}

/** Read-only chain checks. Signature binding stores evidence, and never broadcasts. */
export async function dispenserPurchaseStatus({order,signature,transaction,rpc,bindSignature}) {
  if(!order)fail(404,'Purchase not found');
  if(typeof signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(signature))fail(400,'Invalid purchase signature');
  if(order.signature&&order.signature!==signature)fail(409,'Signature does not match the recorded purchase');
  if(transaction)signedDispenserPurchase(order,signature,transaction);
  if(order.status==='paid')return result('paid',false,'This purchase is already complete.');
  if(order.status!=='pending')return unknown();
  if(!order.signature){
    // id + arbitrary signature is insufficient evidence for an unbound purchase.
    if(!transaction||typeof bindSignature!=='function')return unknown();
    order=await bindSignature(signature);
    if(!order||order.signature!==signature)fail(409,'Purchase changed while checking its signature');
    if(order.status==='paid')return result('paid',false,'This purchase is already complete.');
    if(order.status!=='pending')return unknown();
  }
  try{
    const readStatus=async()=>{
      const response=await rpc.getSignatureStatuses([signature],{searchTransactionHistory:true});
      if(!response||!Array.isArray(response.value)||response.value.length!==1)throw Error('Incomplete signature lookup');
      const value=response.value[0];
      if(value!==null&&(!value||typeof value!=='object'||!Object.prototype.hasOwnProperty.call(value,'err')))throw Error('Incomplete signature status');
      return value;
    };
    const status=await readStatus();
    if(status){
      if(status.err)return status.confirmationStatus==='finalized'?failed():pending();
      return ['confirmed','finalized'].includes(status.confirmationStatus)?confirmed():pending();
    }
    const height=expiry(order);
    if(height===null)return unknown(); // Legacy quotes cannot prove expiration.
    const finalizedHeight=await rpc.getBlockHeight('finalized');
    if(!Number.isSafeInteger(finalizedHeight)||finalizedHeight<=height)return pending();
    // Recheck history after the finality boundary, including the full transaction
    // history. A transient lookup/RPC error must never allow a second payment.
    const [history,transactionHistory]=await Promise.all([readStatus(),rpc.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0})]);
    if(history){
      if(history.err)return history.confirmationStatus==='finalized'?failed():pending();
      return ['confirmed','finalized'].includes(history.confirmationStatus)?confirmed():pending();
    }
    if(transactionHistory){
      if(!transactionHistory.meta)return unknown();
      return transactionHistory.meta.err?failed():confirmed();
    }
    if(transactionHistory!==null)return unknown();
    return result('expired',true,'The blockhash expired on the finalized chain and this signature is absent from transaction history. Request a fresh quote.');
  }catch{return unknown();}
}
