import crypto from 'node:crypto';
import bs58 from 'bs58';
import {Connection,Keypair,PublicKey,SystemProgram,Transaction,TransactionInstruction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,getAccount,getAssociatedTokenAddressSync,createApproveCheckedInstruction,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction} from '@solana/spl-token';
import {USDC_MINT,usdcVault} from './ambassador-usdc-chain.js';
import {verifyVaultBudgetTransaction,verifyLighthouseImmutability} from './signup-bonus-vault.js';
import {fail} from './workflow-store.js';
import {centsToDollars} from './referral-autopay-policy.js';

export const MAINNET_GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const referralRPC=()=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{
  commitment:'finalized',disableRetryOnRateLimit:true,
  fetch:async(url,options)=>{try{return await fetch(url,{...options,signal:AbortSignal.timeout(10000)});}catch{throw fail(503,'Solana RPC is not responding; referral payments remain pending');}}
});
function master() {
  const secret=process.env.DUC_DISPENSER_SECRET||process.env.SESSION_SECRET||process.env.JWT_SECRET;
  if(String(secret||'').length<32)throw fail(503,'A stable server encryption key is required for referral autopay');
  return Buffer.from(crypto.hkdfSync('sha256',secret,'opentill-referral-autopay','usdc-delegate-v1',32));
}
export function encryptReferralSigner(secretKey) {
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',master(),iv);
  return Buffer.concat([iv,cipher.update(secretKey),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
export function referralSigner(config) {
  try {
    const bytes=Buffer.from(config.delegate_cipher,'base64'),decipher=crypto.createDecipheriv('aes-256-gcm',master(),bytes.subarray(0,12));
    decipher.setAuthTag(bytes.subarray(-16));const signer=Keypair.fromSecretKey(Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]));
    if(signer.publicKey.toBase58()!==config.delegate_address)throw Error('Wrong delegate');return signer;
  }catch{throw fail(503,'Referral payout signer is unavailable; retain the original server encryption key');}
}
export async function referralChainContext(rpc=referralRPC(),vaultProvider=usdcVault) {
  if(await rpc.getGenesisHash()!==MAINNET_GENESIS)throw fail(503,'Referral autopay requires Solana mainnet');
  const context=await vaultProvider();return {...context,rpc};
}
export function budgetTransaction({id,vault,source,delegate,budgetCents,feeAllocation,blockhash}) {
  const owner=new PublicKey(vault),authority=new PublicKey(delegate),amount=BigInt(budgetCents)*10000n;
  if(owner.equals(authority)||amount<=0n||amount>1000000000000n)throw fail(400,'Invalid referral budget authority or amount');
  const policy=`openTILL referral autopay authorization\nID: ${id}\nNetwork: Solana mainnet\nVault: ${vault}\nUSDC mint: ${USDC_MINT.toBase58()}\nUSDC source: ${source}\nDedicated delegate and fee payer: ${delegate}\nMaximum USDC budget: ${centsToDollars(budgetCents)}\nSOL fee allocation (lamports): ${feeAllocation}\nOnly verified sub-ambassador commission and referral-bonus payables; daily cap and per-ambassador opt-in also apply. This replaces the USDC delegate allowance, does not change DUC authority, and remains disabled until Super Admin enables it.`;
  const tx=new Transaction({feePayer:owner,recentBlockhash:blockhash});
  tx.add(createApproveCheckedInstruction(new PublicKey(source),USDC_MINT,authority,owner,amount,6));
  if(feeAllocation>0)tx.add(SystemProgram.transfer({fromPubkey:owner,toPubkey:authority,lamports:feeAllocation}));
  tx.add(new TransactionInstruction({programId:MEMO,keys:[{pubkey:owner,isSigner:true,isWritable:false}],data:Buffer.from(policy)}));
  return {tx,policy};
}
export async function validateBudgetSignature(encoded,proposal,rpc) {
  const tx=verifyVaultBudgetTransaction(encoded,proposal.transaction_data,proposal.vault_address);
  await verifyLighthouseImmutability(rpc,tx);
  // Keeping the prepared blockhash gives a precise expiry and prevents a stale
  // authorization from being refreshed and replayed after a new budget.
  if(tx.recentBlockhash!==Transaction.from(Buffer.from(proposal.transaction_data,'base64')).recentBlockhash)throw fail(409,'The authorization blockhash changed; prepare and sign a fresh budget');
  return {signature:bs58.encode(tx.signature),signed_transaction:tx.serialize().toString('base64')};
}
export async function sourceAccount(context) {
  let token;try{token=await getAccount(context.rpc,new PublicKey(context.source),'finalized',TOKEN_PROGRAM_ID);}catch{throw fail(409,'Fund the configured central vault with native Solana USDC');}
  if(!token.owner.equals(new PublicKey(context.vault))||!token.mint.equals(USDC_MINT)||token.isFrozen)throw fail(409,'The central vault USDC account is unavailable or does not match');
  return token;
}
export async function verifyAutopayInventory(config,context) {
  if(context.vault!==config.vault_binding||context.source!==config.source_binding||!config.delegate_address)throw fail(409,'Vault configuration changed; authorize a new referral budget');
  const token=await sourceAccount(context),remaining=BigInt(config.authorized_remaining_cents||0)*10000n;
  if(!token.delegate?.equals(new PublicKey(config.delegate_address))||token.delegatedAmount<remaining||remaining<=0n)throw fail(409,'The signed referral USDC allowance is exhausted or changed');
  return token;
}
export function referralPaymentTransaction({payoutId,source,wallet,delegate,amountUnits,blockhash}) {
  if(typeof payoutId!=='string'||!payoutId||payoutId.length>100)throw fail(400,'A unique referral payable ID is required');
  const authority=new PublicKey(delegate),recipient=new PublicKey(wallet),destination=getAssociatedTokenAddressSync(USDC_MINT,recipient);
  const tx=new Transaction({feePayer:authority,recentBlockhash:blockhash});
  tx.add(createAssociatedTokenAccountIdempotentInstruction(authority,destination,recipient,USDC_MINT),createTransferCheckedInstruction(new PublicKey(source),USDC_MINT,destination,authority,BigInt(amountUnits),6));
  // Distinct payables for the same wallet/amount in one block must have distinct
  // messages/signatures; retries of one payable retain the stored exact bytes.
  tx.add(new TransactionInstruction({programId:MEMO,keys:[{pubkey:authority,isSigner:true,isWritable:false}],data:Buffer.from('openTILL referral payable '+payoutId)}));
  return tx;
}
export async function buildReferralPayment({payout,wallet,config,context,reserved=0n}) {
  const key=referralSigner(config),recipient=new PublicKey(wallet),amount=BigInt(payout.amount_cents)*10000n;
  if(!PublicKey.isOnCurve(recipient.toBytes())||recipient.equals(new PublicKey(context.vault))||recipient.equals(key.publicKey))throw fail(409,'Verify an independent ambassador payout wallet');
  const token=await verifyAutopayInventory(config,context);
  if(amount<=0n||token.amount<amount+BigInt(reserved)||token.delegatedAmount<amount)throw fail(409,'Insufficient unreserved USDC for referral payout');
  const block=await context.rpc.getLatestBlockhash('finalized');
  const tx=referralPaymentTransaction({payoutId:payout.id,source:context.source,wallet,delegate:key.publicKey,amountUnits:amount,blockhash:block.blockhash});
  const fee=(await context.rpc.getFeeForMessage(tx.compileMessage(),'finalized')).value;
  if(fee===null||fee>1000000)throw fail(503,'Unable to establish a bounded referral network fee');
  const rent=await context.rpc.getMinimumBalanceForRentExemption(165);
  if(await context.rpc.getBalance(key.publicKey,'finalized')<fee+rent)throw fail(409,'Allocate SOL to the referral fee account before enabling payments');
  const unsigned=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');tx.sign(key);
  return {signature:bs58.encode(tx.signature),signed_transaction:tx.serialize().toString('base64'),unsigned_tx:unsigned,last_height:block.lastValidBlockHeight,amount_units:String(amount)};
}
