import {ensureBilling,reserveBilling,checkBillingFree,attachBilling,expireBilling} from './support-renewals.js';
import {Router} from 'express';
import crypto from 'node:crypto';
import {Connection,PublicKey,Keypair} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getMint,getTransferFeeConfig,getEpochFee,calculateFee} from '@solana/spl-token';
import pool from './db.js';
import {getDUCMarketPrice,usdToDUCRaw,ducPerUSD} from './duc-market-price.js';
import {assertFreshDUCQuote} from './duc-quote-policy.js';
import {get,list,put,transaction,audit,text,fail,route,throttle} from './workflow-store.js';
const router=Router();
const MINT=process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
const rpc=()=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{commitment:'finalized',fetch:async(url,options)=>{try{return await fetch(url,{...options,signal:AbortSignal.timeout(12000)});}catch{throw fail(503,'DUC chain verification is unavailable. Check your wallet before sending again.');}}});
export function ducQuoteAmount(usd,market,decimals){
 if(!Number.isFinite(usd)||usd<0.5||usd>999999.99||Math.abs(usd*100-Math.round(usd*100))>1e-5)throw fail(409,'A valid USD subscription amount is required');
 return usdToDUCRaw(usd.toFixed(2),decimals,market);
}
export function subscriptionMonthEnd(start){const d=new Date(start),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return d;}
export function grossDUCForNet(net,fee){if(!fee)return net;let low=net,high=net+fee.maximumFee+1n;while(low<high){const middle=(low+high)/2n;if(middle-calculateFee(fee,middle)<net)low=middle+1n;else high=middle;}return low;}
const display=(raw,d)=>{const scale=10n**BigInt(d),fraction=(raw%scale).toString().padStart(d,'0').replace(/0+$/,'');return (raw/scale).toString()+(fraction?'.'+fraction:'');};
export function ducReceiptMatches(q,tx){
 if(!tx?.meta||tx.meta.err||!Number.isFinite(tx.blockTime)||tx.blockTime<Math.floor(Date.parse(q.created_date)/1000)||tx.blockTime>Math.floor(Date.parse(q.expires_at)/1000))return false;
 const keys=tx.transaction?.message?.accountKeys||[];
 if(!keys.some(k=>(typeof k==='string'?k:k.pubkey?.toBase58?.()||String(k.pubkey))===q.reference))return false;
 const pre=tx.meta.preTokenBalances||[],post=tx.meta.postTokenBalances||[];
 let received=0n;
 for(const p of post.filter(p=>p.owner===q.recipient&&p.mint===q.mint&&p.programId===q.program)){
  if(p.uiTokenAmount?.decimals!==q.decimals)return false;
  const old=pre.find(b=>b.accountIndex===p.accountIndex&&b.mint===q.mint);
  received+=BigInt(p.uiTokenAmount.amount)-BigInt(old?.uiTokenAmount?.amount||'0');
 }
 return received>=BigInt(q.raw_amount);
}
async function subscriptionInvoice(db,body,lock=false){
 const i=await get(db,'Invoice',text(body?.invoice_id,100),lock),t=text(body?.token,128);
 if(!i||typeof i.pay_token!=='string'||Buffer.byteLength(t)<32||Buffer.byteLength(t)!==Buffer.byteLength(i.pay_token)||!crypto.timingSafeEqual(Buffer.from(t),Buffer.from(i.pay_token)))throw fail(404,'Invoice not found');
 if(i.invoice_type!=='subscription_plan_change')throw fail(409,'This checkout is only for openTILL platform subscriptions');
 return i;
}
function payable(i){if(String(i.currency||'USD').toUpperCase()!=='USD')throw fail(409,'Subscription invoice pricing reference must be USD');if(['paid','cancelled','void','refunded'].includes(i.status)||!i.to_plan||i.valid_until&&Date.parse(i.valid_until)<Date.now())throw fail(409,'Subscription invoice is no longer payable');}
async function liveMerchant(db,i,lock=false){const m=await get(db,'Merchant',i.merchant_id,lock);if(!m||m.is_demo===true||m.status!=='active')throw fail(409,'An active live merchant is required');return m;}

export const sitePlan={
 ensure:ensureBilling,
 async locate(db,req){
   const i=await subscriptionInvoice(db,req.body,true);
   return {id:i.id,owner:i.merchant_id,i,attempt:i.site_attempt_id};
 },
 async reserve(db,req,{i},a){
   payable(i);const merchant=await liveMerchant(db,i,true);
   if(i.duc_quote_reference||i.stripe_checkout_session_id||i.payment_status==='paid')throw fail(409,'Check the existing invoice payment first.');
   const [[prior]]=await db.query('SELECT id FROM north_payment_attempts WHERE target_key=? LIMIT 1',['invoice:'+i.id]);
   if(prior)throw fail(409,'Resolve the previous card attempt first.');
   if(i.valid_until&&!(Date.parse(i.valid_until)>a.expires_at_ms))throw fail(409,'Request a fresh support invoice with at least 33 minutes remaining.');
   await reserveBilling(db,req,merchant,i,a);
   await put(db,'Invoice',{...i,site_attempt_id:a.id},true);
   return {amount:i.amount,plan:i.to_plan};
 },
 async finish(db,req,a,r){
   const i=await get(db,'Invoice',a.target_id,true);
   if(i?.site_attempt_id!==a.id||i.merchant_id!==a.owner||i.invoice_type!=='subscription_plan_change'||
     i.to_plan!==a.terms.plan||i.amount!==a.terms.amount||i.duc_quote_reference)throw fail(409,'Support invoice changed.');
   if(r.status==='expired'){if(a.recurring)await expireBilling(db,a);await put(db,'Invoice',{...i,site_attempt_id:null},true);return;}
   payable({...i,valid_until:null});
   const m=await liveMerchant(db,i,true),now=new Date();
   if(a.recurring)await attachBilling(db,a,r);
   const start=a.recurring?new Date(r.cycle.start*1000):m.subscription_plan===i.to_plan&&Date.parse(m.subscription_next_due)>now.getTime()?new Date(m.subscription_next_due):now;
   const ends=a.recurring?new Date(r.cycle.end*1000).toISOString():subscriptionMonthEnd(start).toISOString();
   await put(db,'Invoice',{...i,status:'paid',payment_status:'paid',paid_at:now.toISOString(),payment_provider:a.provider||'moonpay_site',auto_renew:a.recurring===true,transaction_id:r.signature},true);
   await put(db,'Merchant',{...m,subscription_plan:i.to_plan,subscription_status:'active',subscription_next_due:ends},true);
   const old=(await list(db,'Subscription')).find(s=>s.merchant_id===m.id);
   await put(db,'Subscription',{...old,merchant_id:m.id,plan_name:i.to_plan,price:i.amount,billing_cycle:'monthly',status:'active',
     payment_gateway:a.provider||'moonpay_site',auto_renew:!!a.recurring&&!r.cycle.cancel,support_attempt:a.recurring?a.id:null,current_period_start:start.toISOString(),current_period_end:ends,next_billing_date:ends,
     last_payment_date:now.toISOString(),last_payment_amount:i.amount,last_payment_duc:null,last_payment_signature:r.signature},!!old);
 }
};

export async function vaultQuote(db,i,oneTime=false){
 const vault=(await list(db,'DUCVaultSettings')).filter(v=>v.merchant_id==null).sort((a,b)=>String(b.created_date||'').localeCompare(String(a.created_date||'')))[0];
 if(!vault?.central_vault_wallet||vault.network!=='mainnet-beta'||(process.env.SOLANA_NETWORK||'mainnet-beta').replace(/^mainnet$/,'mainnet-beta')!=='mainnet-beta')throw fail(503,'Configure the existing DUC vault on Solana mainnet before accepting subscriptions');
 const recipient=new PublicKey(vault.central_vault_wallet).toBase58(),mint=new PublicKey(MINT);
 if(vault.duc_mint_address&&vault.duc_mint_address!==MINT)throw fail(503,'DUC mint configuration needs administrator review');
 const chain=rpc(),account=await chain.getAccountInfo(mint,'finalized');
 if(!account||![TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(account.owner)))throw fail(503,'DUC mint is unavailable');
 const market=await getDUCMarketPrice();
 const info=await getMint(chain,mint,'finalized',account.owner),net=ducQuoteAmount(Number(i.amount),market,info.decimals);
 let gross=net;const config=getTransferFeeConfig(info);
 if(config){const epoch=await chain.getEpochInfo('finalized');gross=grossDUCForNet(net,getEpochFee(config,BigInt(epoch.epoch)));}
 if(gross>(1n<<64n)-1n)throw fail(409,'DUC transfer amount exceeds token limits');
 assertFreshDUCQuote(market);
 const reference=Keypair.generate().publicKey.toBase58(),q={id:reference,reference,invoice_id:i.id,invoice_number:i.invoice_number,merchant_id:i.merchant_id,recipient,mint:MINT,program:account.owner.toBase58(),network:'mainnet-beta',decimals:info.decimals,raw_amount:net.toString(),amount:display(net,info.decimals),transfer_amount:display(gross,info.decimals),usd_amount:Number(i.amount),duc_per_usd:ducPerUSD(market),usd_per_duc:market.usd_per_duc,quoted_at:market.quote_issued_at||new Date().toISOString(),rate_observed_at:market.observed_at,rate_last_trade_at:market.last_trade_at||null,rate_status:market.price_status||null,rate_source:market.source,expires_at:new Date(Math.min(Date.now()+5*60000,Date.parse(i.valid_until)||Infinity)).toISOString(),status:'pending'};

 if(oneTime)return {...q,site_invoice:true,created_date:new Date().toISOString()};
 return put(db,'DUCSubscriptionQuote',q);
}
export async function findVaultReceipt(q,chain=rpc()){
 if(q.network!=='mainnet-beta'||q.mint!==MINT||!q.site_invoice||!Number.isFinite(Date.parse(q.created_date))||!Number.isFinite(Date.parse(q.expires_at)))throw fail(409,'Invoice quote needs review.');
 if(await chain.getGenesisHash()!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')throw fail(503,'Mainnet verification is unavailable.');
 const signatures=await chain.getSignaturesForAddress(new PublicKey(q.reference),{limit:50},'finalized');
 for(const s of signatures.filter(s=>!s.err)){
   const tx=await chain.getParsedTransaction(s.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
   if(!tx||!tx.transaction?.signatures?.includes(s.signature))throw fail(503,'Waiting for a finalized receipt.');
   if(ducReceiptMatches(q,tx)){
     const total=rows=>(rows||[]).filter(t=>t.owner===q.recipient&&t.mint===q.mint).reduce((sum,t)=>sum+BigInt(t.uiTokenAmount.amount),0n);
     if(total(tx.meta.postTokenBalances)-total(tx.meta.preTokenBalances)>=BigInt(q.raw_amount))return s.signature;
   }
 }
 if(signatures.length>=50)throw fail(409,'This payment reference needs review.');
 if(Date.now()>Date.parse(q.expires_at)){
   const time=await chain.getBlockTime(await chain.getSlot('finalized'));
   if(!time||time*1000<=Date.parse(q.expires_at))throw fail(503,'Waiting for the quote window to finalize.');
 }
 return null;
}
export function publicQuote(q){const params=new URLSearchParams({amount:q.transfer_amount,'spl-token':q.mint,reference:q.reference,label:q.site_invoice?'openTILL invoice':'openTILL subscription',message:(q.site_invoice?'Invoice ':'Subscription invoice ')+q.invoice_number});return {reference:q.reference,amount:q.amount,transfer_amount:q.transfer_amount,recipient:q.recipient,mint:q.mint,network:q.network,expires_at:q.expires_at,usd_amount:q.usd_amount,duc_per_usd:q.duc_per_usd,rate_source:q.rate_source,usd_per_duc:q.usd_per_duc,quoted_at:q.quoted_at,rate_observed_at:q.rate_observed_at,rate_last_trade_at:q.rate_last_trade_at,rate_status:q.rate_status,payment_url:'solana:'+q.recipient+'?'+params};}
router.post('/api/functions/createDUCSubscriptionCheckout',throttle(10),route(async req=>{await ensureBilling();return transaction(pool,async db=>{
 if(req.merchantPreview)throw fail(403,'Subscription payments are unavailable in merchant sessions');
 const i=await subscriptionInvoice(db,req.body,true);payable(i);await liveMerchant(db,i,true);await checkBillingFree(db,i.merchant_id);
 if(i.site_attempt_id)throw fail(409,'Check your card payment before requesting a DUC quote.');
 // Never overlap a prior card attempt or reinterpret an existing card payment.
 if(i.stripe_checkout_session_id)throw fail(409,'Reconcile the historical card checkout before paying in DUC');
 const [[attempt]]=await db.query('SELECT id FROM north_payment_attempts WHERE target_key=? LIMIT 1',['invoice:'+i.id]);if(attempt)throw fail(409,'Reconcile the historical North checkout before paying in DUC');
 if(i.duc_quote_reference){const q=await get(db,'DUCSubscriptionQuote',i.duc_quote_reference);if(q&&Date.parse(q.expires_at)>Date.now())return {success:true,quote:publicQuote(q)};}
 const q=await vaultQuote(db,i),reference=q.reference;
 await put(db,'Invoice',{...i,payment_provider:'duc',duc_quote_reference:reference},true);await audit(db,req,'subscription.duc.quote.created','Invoice',i.id,{reference,amount:q.amount});return {success:true,quote:publicQuote(q)};
});}));
export async function applyDUCSubscriptionReceipt(db,req,i,q,signature){
 const current=await get(db,'Invoice',i.id,true);
 if(current.status==='paid')return {success:true,status:'paid',signature:current.duc_signature};
 if(current.site_attempt_id)throw fail(409,'Resolve the existing card checkout first.');
 payable(current);
 if(current.merchant_id!==q.merchant_id||current.id!==q.invoice_id||Number(current.amount)!==Number(q.usd_amount))throw fail(409,'Subscription invoice changed; reconcile the DUC transfer');
 const used=await get(db,'SolanaPaymentReceipt',signature,true);if(used)throw fail(409,'This transfer has already been used for a payment');
 const m=await liveMerchant(db,current,true),now=new Date(),start=m.subscription_plan===current.to_plan&&Date.parse(m.subscription_next_due)>now.getTime()?new Date(m.subscription_next_due):now,ends=subscriptionMonthEnd(start);
 await put(db,'SolanaPaymentReceipt',{id:signature,reference:q.reference,invoice_id:i.id,merchant_id:m.id,provider:'duc_subscription'});
 await put(db,'Invoice',{...current,status:'paid',paid_at:now.toISOString(),payment_provider:'duc',duc_signature:signature,duc_amount:q.amount,duc_reference:q.reference},true);
 await put(db,'Merchant',{...m,subscription_plan:current.to_plan,subscription_status:'active',subscription_next_due:ends.toISOString()},true);
 const old=(await list(db,'Subscription')).find(s=>s.merchant_id===m.id);
 await put(db,'Subscription',{...old,merchant_id:m.id,plan_name:current.to_plan,price:current.amount,billing_cycle:'monthly',status:'active',payment_gateway:'duc',current_period_start:now.toISOString(),current_period_end:ends.toISOString(),next_billing_date:ends.toISOString(),last_payment_date:now.toISOString(),last_payment_amount:current.amount,last_payment_duc:q.amount,last_payment_signature:signature},!!old);
 await put(db,'DUCSubscriptionQuote',{...q,status:'confirmed',signature},true);await audit(db,req,'subscription.duc.payment.verified','Invoice',i.id,{signature,reference:q.reference});return {success:true,status:'paid',signature};
}
router.post('/api/functions/confirmDUCSubscriptionPayment',throttle(30),route(async req=>{
 const i=await subscriptionInvoice(pool,req.body);if(i.status==='paid')return {success:true,status:'paid',signature:i.duc_signature};
 const reference=text(req.body?.reference,100),q=await get(pool,'DUCSubscriptionQuote',reference);
 if(!q||q.invoice_id!==i.id||q.merchant_id!==i.merchant_id||q.network!=='mainnet-beta'||q.mint!==MINT)throw fail(404,'DUC payment quote not found');
 const chain=rpc(),signatures=await chain.getSignaturesForAddress(new PublicKey(q.reference),{limit:20},'finalized');
 for(const s of signatures.filter(s=>!s.err)){const tx=await chain.getParsedTransaction(s.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});if(ducReceiptMatches(q,tx))return transaction(pool,db=>applyDUCSubscriptionReceipt(db,req,i,q,s.signature));}
 return {success:true,status:Date.parse(q.expires_at)<Date.now()?'expired':'pending'};
}));
export default router;
