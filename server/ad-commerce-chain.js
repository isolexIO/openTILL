import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getMint,getAccount,getAssociatedTokenAddressSync,getTransferFeeConfig,getEpochFee,calculateFee,getAccountLen,getExtensionTypes,getAccountTypeOfMintType,ExtensionType} from '@solana/spl-token';
import bs58 from 'bs58';
import {usdToDUCRaw} from './duc-market-price.js';
import {assertFreshDUCQuote} from './duc-quote-policy.js';
import {adPaymentTransaction,displayAdUnits,validateSignedAdPurchase} from '../shared/ad-commerce-transaction.js';
import {fail} from './workflow-store.js';
export const AD_DUC_MINT=process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
export const adRPC=()=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{commitment:'finalized',fetch:async(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(15000)})});
export async function adMintContext(rpc){
 const mint=new PublicKey(AD_DUC_MINT),account=await rpc.getAccountInfo(mint,'finalized');
 if(!account||![TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(account.owner)))throw fail(503,'DUC mint is unavailable');
 const info=await getMint(rpc,mint,'finalized',account.owner);if(info.decimals>9)throw fail(503,'DUC mint precision is unsupported');
 const length=account.owner.equals(TOKEN_PROGRAM_ID)?165:getAccountLen([...getExtensionTypes(info.tlvData).map(getAccountTypeOfMintType).filter(x=>x!==ExtensionType.Uninitialized),ExtensionType.ImmutableOwner]);
 return {mint:mint.toBase58(),token_program:account.owner.toBase58(),decimals:info.decimals,info,accountLength:length};
}
export function grossAdPayment(net,fee){if(!fee)return net;let low=net,high=net+fee.maximumFee+1n;while(low<high){const middle=(low+high)/2n;if(middle-calculateFee(fee,middle)<net)low=middle+1n;else high=middle;}return low;}
export async function prepareAdPayment(order,vault,market,rpc=adRPC(),now=Date.now()){
 if(await rpc.getGenesisHash()!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')throw fail(503,'Ad purchases require Solana mainnet');
 if(!vault?.central_vault_wallet||vault.network!=='mainnet-beta'||vault.duc_mint_address&&vault.duc_mint_address!==AD_DUC_MINT)throw fail(503,'Configure the mainnet DUC vault before opening ad purchases');
 let owner,recipient;try{owner=new PublicKey(order.buyer);recipient=new PublicKey(vault.central_vault_wallet);if(!PublicKey.isOnCurve(owner.toBytes())||owner.equals(recipient))throw Error();}catch{throw fail(400,'Choose a valid payment wallet distinct from the DUC vault');}
 const context=await adMintContext(rpc),mint=new PublicKey(context.mint),program=new PublicKey(context.token_program),net=usdToDUCRaw(order.usd_amount,context.decimals,market,'ceil'),feeConfig=getTransferFeeConfig(context.info),fee=feeConfig?getEpochFee(feeConfig,BigInt((await rpc.getEpochInfo('finalized')).epoch)):null,gross=grossAdPayment(net,fee),transferFee=fee?calculateFee(fee,gross):0n;
 if(net<=0n||gross>18446744073709551615n)throw fail(409,'The ad price cannot be represented as a DUC payment');
 const from=getAssociatedTokenAddressSync(mint,owner,false,program),to=getAssociatedTokenAddressSync(mint,recipient,true,program);
 let source;try{source=await getAccount(rpc,from,'finalized',program);}catch{throw fail(409,'This wallet needs DUC before purchasing ad space');}
 if(source.amount<gross||source.isFrozen||!source.owner.equals(owner)||!source.mint.equals(mint))throw fail(409,'Insufficient available DUC in this wallet');
 const block=await rpc.getLatestBlockhash('finalized'),q={...order,vault:recipient.toBase58(),mint:context.mint,token_program:context.token_program,decimals:context.decimals,with_transfer_fee:!!feeConfig,gross_raw:gross.toString(),net_raw:net.toString(),transfer_fee_raw:transferFee.toString(),amount_duc:displayAdUnits(gross,context.decimals),net_duc:displayAdUnits(net,context.decimals),blockhash:block.blockhash,lastValidBlockHeight:block.lastValidBlockHeight};
 const tx=adPaymentTransaction(q),[feeResult,existing,rent,balance]=await Promise.all([rpc.getFeeForMessage(tx.compileMessage(),'finalized'),rpc.getAccountInfo(to,'finalized'),rpc.getMinimumBalanceForRentExemption(context.accountLength),rpc.getBalance(owner,'finalized')]);
 if(!Number.isSafeInteger(feeResult.value)||feeResult.value<=0||!Number.isSafeInteger(rent)||rent<=0)throw fail(503,'Unable to verify SOL costs');
 const actualRent=existing?0:rent;if(balance<feeResult.value+actualRent)throw fail(409,'Add SOL to this wallet for network fees and token-account rent');
 assertFreshDUCQuote(market);const created=Date.now(),expires=Math.min(created+90000,Date.parse(market.expires_at));
 if(expires<=created)throw fail(409,'Price quote expired. Try again');
 return {...q,created_at:new Date(created).toISOString(),expires_at:new Date(expires).toISOString(),network_fee_lamports:feeResult.value,ata_rent_lamports:actualRent,max_sol_cost_lamports:feeResult.value+rent,transaction:tx.serialize({requireAllSignatures:false}).toString('base64'),message:tx.serializeMessage().toString('base64'),market,status:'prepared'};
}
export function decodeSignedAdPayment(q,encoded){
 try{if(typeof encoded!=='string'||encoded.length>18000)throw Error();const tx=Transaction.from(Buffer.from(encoded,'base64'));validateSignedAdPurchase(tx,q);return {transaction:tx,signature:bs58.encode(tx.signature),encoded:tx.serialize().toString('base64')};}catch{throw fail(400,'Signed transaction does not match this exact ad purchase');}
}
export function adReceiptMatches(q,receipt){
 try{
  if(!receipt?.meta||receipt.meta.err||receipt.transaction?.message?.serialize().toString('base64')!==q.message)return false;
  let received=0n;for(const after of receipt.meta.postTokenBalances||[])if(after.owner===q.vault&&after.mint===q.mint){const before=(receipt.meta.preTokenBalances||[]).find(item=>item.accountIndex===after.accountIndex&&item.mint===q.mint);received+=BigInt(after.uiTokenAmount.amount)-BigInt(before?.uiTokenAmount.amount||'0');}
  return received>=BigInt(q.net_raw);
 }catch{return false;}
}
/** This lookup never broadcasts. Incomplete RPC evidence always remains unknown. */
export async function inspectAdPayment(q,rpc=adRPC()){
 try{
  if(!Number.isSafeInteger(q.lastValidBlockHeight)||q.lastValidBlockHeight<=0)return {state:'unknown'};
  if(await rpc.getGenesisHash()!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')return {state:'unknown'};
  const classify=(receipt,signature)=>{
   if(!receipt||typeof receipt!=='object'||!receipt.meta||!Object.hasOwn(receipt.meta,'err')||receipt.transaction?.message?.serialize().toString('base64')!==q.message)return {state:'unknown'};
   return receipt.meta.err?{state:'failed',signature}:adReceiptMatches(q,receipt)?{state:'paid',signature}:{state:'unknown'};
  };
  if(!q.signature){
   // Unique read-only transfer reference avoids scanning an unrelated wallet's history.
   // Read the finality boundary before querying history, so no valid payment can
   // land between the history read and the height used to declare expiration.
   const height=await rpc.getBlockHeight('finalized');
   if(!Number.isSafeInteger(height)||height<=0)return {state:'unknown'};
   const reference=new PublicKey(q.reference),entries=await rpc.getSignaturesForAddress(reference,{limit:9},'finalized');
   if(!Array.isArray(entries)||entries.length>8||entries.some(x=>!x||typeof x.signature!=='string'))return {state:'unknown'};
   const receipts=await Promise.all(entries.map(entry=>rpc.getTransaction(entry.signature,{commitment:'finalized',maxSupportedTransactionVersion:0})));
   if(receipts.some(receipt=>!receipt||!receipt.meta||!Object.hasOwn(receipt.meta,'err')))return {state:'unknown'};
   for(let i=0;i<receipts.length;i++)if(receipts[i].transaction?.message?.serialize().toString('base64')===q.message)return classify(receipts[i],entries[i].signature);
   if(height<=q.lastValidBlockHeight)return {state:'pending'};
   const again=await rpc.getSignaturesForAddress(reference,{limit:9},'finalized');
   if(!Array.isArray(again)||again.length!==entries.length||again.some((entry,index)=>entry?.signature!==entries[index].signature))return {state:'unknown'};
   return {state:'expired'};
  }
  const signature=q.signature,receipt=await rpc.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  if(receipt!==null)return classify(receipt,signature);
  const read=async()=>{
   const response=await rpc.getSignatureStatuses([signature],{searchTransactionHistory:true});
   if(!response||!Array.isArray(response.value)||response.value.length!==1)throw Error();const status=response.value[0];
   if(status!==null&&(!status||typeof status!=='object'||!Object.hasOwn(status,'err')||!['processed','confirmed','finalized'].includes(status.confirmationStatus)))throw Error();return status;
  };
  const status=await read();if(status!==null)return status.err&&status.confirmationStatus==='finalized'?{state:'failed',signature}:{state:'pending'};
  const height=await rpc.getBlockHeight('finalized');if(!Number.isSafeInteger(height)||height<=0)return {state:'unknown'};if(height<=q.lastValidBlockHeight)return {state:'pending'};
  const [again,history]=await Promise.all([read(),rpc.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0})]);
  if(history!==null)return classify(history,signature);
  if(again!==null)return again.err&&again.confirmationStatus==='finalized'?{state:'failed',signature}:{state:'pending'};
  return {state:'expired',signature};
 }catch{return {state:'unknown'};}
}
