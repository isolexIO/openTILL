import {randomBytes} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import nacl from 'tweetnacl';
import {customerRampMessage} from '../shared/moonpay-ramp-proof.js';

const fail=(status,message)=>Object.assign(new Error(message),{status});
function liveCustomer(customer) {
  if(!customer?.id || typeof customer.id!=='string' || customer.id.length>100 || customer.is_demo || customer.demo_session || customer.demo_session_id || (customer.status && customer.status!=='active')) {
    throw fail(403,'An active customer account outside demo mode is required.');
  }
}
function exactKeys(body,allowed) {
  if(!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(key=>!allowed.includes(key))) throw fail(400,'Unexpected MoonPay wallet verification details.');
}
export function createCustomerRampProofs({now=Date.now,limit=5000,provider="MoonPay"}={}) {
  // Ephemeral, single-use proofs. A restart invalidates every outstanding proof.
  // This grants no user token, merchant access, persistent wallet link or bonus.
  const pending=new Map();
  function clean() {for(const [id,value] of pending)if(value.expires<=now())pending.delete(id);}
  return {
    issue(customer,body) {
      liveCustomer(customer);
      exactKeys(body,['action','customer_id','pin','wallet_address','direction','asset']);
      const {direction,asset,wallet_address:walletAddress}=body;
      if((provider==='Stripe'&&direction!=='buy')||!['buy','sell'].includes(direction)||!['SOL','USDC'].includes(asset))throw fail(400,'Choose Buy or Sell and a supported Solana asset.');
      try {const key=new PublicKey(walletAddress);if(typeof walletAddress!=='string'||key.toBase58()!==walletAddress||!PublicKey.isOnCurve(key.toBytes()))throw new Error();}
      catch {throw fail(400,'A valid Solana wallet is required.');}
      clean();
      for(const [id,value] of pending)if(value.customerId===customer.id)pending.delete(id);
      if(pending.size>=limit)throw fail(429,'Wallet verification is busy. Try again shortly.');
      const nonce=randomBytes(32).toString('hex'),expires=now()+300000,expiresAt=new Date(expires).toISOString();
      const value={customerId:customer.id,walletAddress,direction,asset,nonce,expires,expiresAt};
      const message=customerRampMessage({...value,provider});
      pending.set(nonce,{...value,message});
      return {success:true,nonce,message,wallet_address:walletAddress,direction,asset,expires_at:expiresAt};
    },
    consume(customer,body) {
      liveCustomer(customer);
      exactKeys(body,['action','customer_id','pin','nonce','signature']);
      clean();
      const {nonce,signature}=body,value=typeof nonce==='string'&&pending.get(nonce);
      if(!value||value.customerId!==customer.id)throw fail(401,'Wallet verification expired or does not belong to this customer. Prepare a new quote.');
      pending.delete(nonce);
      if(!Array.isArray(signature)||signature.length!==64||signature.some(v=>!Number.isInteger(v)||v<0||v>255)||!nacl.sign.detached.verify(new TextEncoder().encode(value.message),Uint8Array.from(signature),new PublicKey(value.walletAddress).toBytes())) {
        throw fail(401,'Wallet ownership verification failed. Unlock the selected wallet and try again.');
      }
      return {walletAddress:value.walletAddress,direction:value.direction,asset:value.asset};
    },
  };
}
