import {Connection,PublicKey,Keypair,Transaction,TransactionInstruction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getMint,getAccount,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction,getTransferFeeConfig,getEpochFee} from '@solana/spl-token';
import {createRequire} from 'node:module';
import {grossDUCForNet} from './duc-subscription-routes.js';
import {usdToDUCRaw} from './duc-market-price.js';
import {assertFreshDUCQuote,assertDUCQuoteSubmission} from './duc-quote-policy.js';
import {assertChipPurchaseAllowed} from '../shared/chip-policy.js';
const require=createRequire(new URL('../runtime/chip-mint/package.json',import.meta.url));
export const chipRPC=()=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{commitment:'finalized',fetch:async(url,opts)=>{try{return await fetch(url,{...opts,signal:AbortSignal.timeout(15000)});}catch{throw Error('Solana is unavailable. Keep the pending purchase and check again.');}}});
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export async function buildChipTransaction(q,vault,c=chipRPC()){
 assertChipPurchaseAllowed(q);
 if(!/^(0|[1-9]\d{0,8})(\.\d{1,8})?$/.test(String(q.usd_amount??'')))throw Error('A validated USD Chip price is required');
 if(await c.getGenesisHash()!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')throw Error('Chip purchases require Solana mainnet');
 const owner=new PublicKey(q.wallet),mint=q.renewal?null:Keypair.generate(),block=await c.getLatestBlockhash('finalized');
 const tx=new Transaction({feePayer:owner,recentBlockhash:block.blockhash});let gross='0',net='0',decimals=0,payment=null;
 if(Number(q.usd_amount)>0){
  if(!vault?.central_vault_wallet||vault.network!=='mainnet-beta')throw Error('Configure the mainnet DUC vault before accepting paid Chips');
  const recipient=new PublicKey(vault.central_vault_wallet);if(owner.equals(recipient))throw Error('The payment wallet cannot be the receiving vault');
  const duc=new PublicKey(process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4');
  if(vault.duc_mint_address&&vault.duc_mint_address!==duc.toBase58())throw Error('DUC mint configuration mismatch');
  const a=await c.getAccountInfo(duc,'finalized');if(!a||![TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(a.owner)))throw Error('DUC mint unavailable');
  const info=await getMint(c,duc,'finalized',a.owner);decimals=info.decimals;const amount=usdToDUCRaw(q.usd_amount,decimals,q.market),config=getTransferFeeConfig(info),fee=config?getEpochFee(config,BigInt((await c.getEpochInfo('finalized')).epoch)):null,total=grossDUCForNet(amount,fee);
  if(total>2n**64n-1n)throw Error('Payment exceeds token limits');
  const from=getAssociatedTokenAddressSync(duc,owner,false,a.owner),to=getAssociatedTokenAddressSync(duc,recipient,false,a.owner),balance=await getAccount(c,from,'finalized',a.owner);
  if(balance.amount<total||balance.isFrozen)throw Error('Insufficient available DUC in this SMPF wallet');
  tx.add(createAssociatedTokenAccountIdempotentInstruction(owner,to,recipient,duc,a.owner),createTransferCheckedInstruction(from,duc,to,owner,total,decimals,[],a.owner));gross=total.toString();net=amount.toString();payment={recipient:recipient.toBase58(),mint:duc.toBase58()};
 }
 if(mint){
  const {createUmi}=require('@metaplex-foundation/umi-bundle-defaults');
  const {createNoopSigner,signerIdentity,publicKey,percentAmount}=require('@metaplex-foundation/umi');
  const {createNft,mplTokenMetadata}=require('@metaplex-foundation/mpl-token-metadata');
  const {toWeb3JsInstruction}=require('@metaplex-foundation/umi-web3js-adapters');
  const umi=createUmi(c.rpcEndpoint).use(mplTokenMetadata()).use(signerIdentity(createNoopSigner(publicKey(q.wallet))));
  const builder=createNft(umi,{mint:createNoopSigner(publicKey(mint.publicKey.toBase58())),name:q.name.slice(0,32),symbol:'OTCHIP',uri:'https://main.opentill.io/api/public/chip-nft/'+q.id,sellerFeeBasisPoints:percentAmount(0),isMutable:false,tokenOwner:publicKey(q.wallet)});
  for(const i of builder.getInstructions())tx.add(toWeb3JsInstruction(i));
 }else{
  const owned=await getAccount(c,getAssociatedTokenAddressSync(new PublicKey(q.mint),owner),'finalized');if(owned.amount!==1n)throw Error('The Chip NFT must remain in this SMPF wallet to renew');
 }
 tx.add(new TransactionInstruction({programId:MEMO,keys:[{pubkey:owner,isSigner:true,isWritable:false}],data:Buffer.from('openTILL Chip '+q.id)}));
 if(mint)tx.partialSign(mint);
 const fee=(await c.getFeeForMessage(tx.compileMessage(),'finalized')).value;if(fee===null)throw Error('Unable to estimate network fees');
 // Metaplex account allocation and protocol fees vary. Simulation catches the exact requirement.
 const balance=await c.getBalance(owner,'finalized');if(balance<fee+(mint?15_000_000:0))throw Error('Add SOL to the SMPF wallet for NFT account rent and network fees (allow at least 0.015 SOL for a new NFT)');
 const simulation=await c.simulateTransaction(tx);if(simulation.value.err)throw Error('Chip transaction simulation failed; no payment was sent. Check SOL/DUC balances and provider availability.');
 if(Number(q.usd_amount)>0)assertFreshDUCQuote(q.market);
 assertDUCQuoteSubmission(q);
 const encoded=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');mint?.secretKey.fill(0);
 const scale=10n**BigInt(decimals),units=BigInt(net),fraction=(units%scale).toString().padStart(decimals,'0').replace(/0+$/,'');
 return {price:(units/scale).toString()+(fraction?'.'+fraction:''),transaction:encoded,message:tx.serializeMessage().toString('base64'),mint:mint?.publicKey.toBase58()||q.mint,last_height:block.lastValidBlockHeight,gross_units:gross,net_units:net,decimals,payment,network_fee_lamports:fee};
}
export function signedChipTransaction(q,encoded){
 if(typeof encoded!=='string'||encoded.length>18000)throw Error('Invalid signed transaction');
 const tx=Transaction.from(Buffer.from(encoded,'base64'));
 if(tx.serializeMessage().toString('base64')!==q.message||!tx.verifySignatures())throw Error('The wallet changed the purchase or did not sign it. Prepare the exact quoted transaction again.');return tx;
}
export function chipReceiptMatches(q,tx){
 if(!tx?.meta||tx.meta.err||tx.transaction?.message?.serialize().toString('base64')!==q.message)return false;
 if(q.payment){let received=0n;for(const p of tx.meta.postTokenBalances||[])if(p.owner===q.payment.recipient&&p.mint===q.payment.mint){const before=(tx.meta.preTokenBalances||[]).find(b=>b.accountIndex===p.accountIndex&&b.mint===p.mint);received+=BigInt(p.uiTokenAmount.amount)-BigInt(before?.uiTokenAmount.amount||'0');}if(received<BigInt(q.net_units))return false;}
 return true;
}
