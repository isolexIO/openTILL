import bs58 from 'bs58';
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getMint,getAccount,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction,createTransferCheckedWithFeeInstruction,getTransferFeeConfig,getEpochFee,calculateFee} from '@solana/spl-token';
import {signupBonusVaultContext} from './duc-dispenser-routes.js';
import {grossBonusAmount} from './signup-bonus-vault.js';
import {fail} from './workflow-store.js';
const rpc=new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com','confirmed');
const mint=new PublicKey(process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4');
export async function forumVault(){const c=await signupBonusVaultContext();if(c.mint&&c.mint!==mint.toBase58())throw fail(409,'Configured vault mint does not match DUC');return {vault:c.vault,source:c.source};}
export async function prepareForumPayment(award,signer){
 const context=await forumVault();if(!context.vault||!context.source||signer!==context.vault)throw fail(403,'Connect the configured central DUC vault wallet');
 const vault=new PublicKey(context.vault),source=new PublicKey(context.source),recipient=new PublicKey(award.wallet_address),info=await rpc.getAccountInfo(mint,'confirmed');
 if(!info||![TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(info.owner)))throw fail(503,'Unable to verify the DUC mint');
 const program=info.owner,details=await getMint(rpc,mint,'confirmed',program);if(details.decimals<2||details.decimals>9)throw fail(503,'Unsupported DUC precision');
 const account=await getAccount(rpc,source,'confirmed',program);if(!account.owner.equals(vault)||!account.mint.equals(mint))throw fail(409,'Configured vault does not own the DUC source account');
 if(recipient.equals(vault))throw fail(409,'Rewards cannot be sent back to the vault');
 const net=BigInt(award.amount_hundredths)*10n**BigInt(details.decimals-2),fees=getTransferFeeConfig(details),epoch=await rpc.getEpochInfo('confirmed'),fee=fees?getEpochFee(fees,BigInt(epoch.epoch)):null,gross=grossBonusAmount(net,fee);
 if(account.amount<gross)throw fail(409,'The configured DUC vault has insufficient inventory');
 const destination=getAssociatedTokenAddressSync(mint,recipient,false,program),latest=await rpc.getLatestBlockhash('confirmed');
 const tx=new Transaction({feePayer:vault,recentBlockhash:latest.blockhash});
 tx.add(createAssociatedTokenAccountIdempotentInstruction(vault,destination,recipient,mint,program));
 tx.add(fee?createTransferCheckedWithFeeInstruction(source,mint,destination,vault,gross,details.decimals,calculateFee(fee,gross),[],program):createTransferCheckedInstruction(source,mint,destination,vault,gross,details.decimals,[],program));
 return {transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),last_valid_block_height:latest.lastValidBlockHeight,vault:context.vault};
}
export function validateSignedForumPayment(unsigned,signed,context){
 let expected,actual;try{expected=Transaction.from(Buffer.from(unsigned,'base64'));actual=Transaction.from(Buffer.from(signed,'base64'));}catch{throw fail(400,'Invalid signed transaction');}
 if(context&&(actual.feePayer?.toBase58()!==context.vault||actual.instructions.at(-1)?.keys[0]?.pubkey.toBase58()!==context.source))throw fail(409,'Configured vault changed after preparation');
 if(!expected.serializeMessage().equals(actual.serializeMessage())||!actual.verifySignatures())throw fail(400,'The wallet changed the reward transfer or did not sign the exact transaction');
 return {bytes:actual.serialize(),signature:bs58.encode(actual.signature)};
}
export async function submitForumPayment(bytes){return rpc.sendRawTransaction(bytes,{skipPreflight:false,maxRetries:2});}
export async function forumPaymentStatus(signature,height){const status=(await rpc.getSignatureStatuses([signature],{searchTransactionHistory:true})).value[0];if(status?.err)return 'needs_review';if(status?.confirmationStatus==='finalized')return 'paid';if(status?.confirmationStatus==='confirmed')return 'submitted';if(await rpc.getBlockHeight('confirmed')>Number(height))return 'needs_review';return 'submitted';}
export async function forumPaymentExpired(height){return await rpc.getBlockHeight('confirmed')>Number(height);}
