import { calculateFee } from '@solana/spl-token';
import { PublicKey,SystemProgram,Transaction,TransactionInstruction,ComputeBudgetProgram,ComputeBudgetInstruction } from '@solana/web3.js';
import { bonusAmount,bonusDisplay,fail } from './signup-bonus-core.js';
export const LIGHTHOUSE_ID=new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
let lighthouseImmutableVerified=false;
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export function vaultBindingMatches(config,context){return Boolean(context?.vault&&context?.source&&context?.delegate&&config.vault_binding===context.vault&&config.source_binding===context.source&&config.delegate_binding===context.delegate);}
export function vaultBudgetTransaction({id,vault,source,delegate,feeAccount,budget,feeSol,mint,blockhash}){
 const owner=new PublicKey(vault),lamports=bonusAmount(feeSol,9);
 if(lamports>1_000_000_000n)throw fail(400,'Allocate no more than 1 SOL at a time for bonus transaction fees.');
 if(bonusAmount(budget)<=0n)throw fail(400,'Authorize a positive bonus budget.');
 const policy=`openTILL DUC Vault signup bonus authorization\nID: ${id}\nVault: ${vault}\nDUC mint: ${mint}\nDUC source: ${source}\nExisting token delegate: ${delegate}\nGross DUC spending cap: ${budget}\nBonus fee account: ${feeAccount}\nSOL fee allocation: ${feeSol}\nValid until exhausted or paused. No sales allowance change.`;
 const tx=new Transaction({feePayer:owner,recentBlockhash:blockhash});
 if(lamports>0n)tx.add(SystemProgram.transfer({fromPubkey:owner,toPubkey:new PublicKey(feeAccount),lamports:Number(lamports)}));
 tx.add(new TransactionInstruction({programId:MEMO,keys:[{pubkey:owner,isSigner:true,isWritable:false}],data:Buffer.from(policy,'utf8')}));
 return {tx,policy};
}
export function verifyVaultBudgetTransaction(encoded,expected,vault){
 if(typeof encoded!=='string'||encoded.length>20000)throw fail(400,'Invalid vault authorization transaction.');
 let tx,original;try{tx=Transaction.from(Buffer.from(encoded,'base64'));original=Transaction.from(Buffer.from(expected,'base64'));}catch{throw fail(400,'Invalid vault authorization transaction.');}
 if(!tx.feePayer?.equals(new PublicKey(vault)))throw fail(400,'Sign this authorization with the configured DUC vault wallet.');
 let signed=false;try{signed=tx.verifySignatures();}catch{}
 if(!signed)throw fail(400,'The wallet did not return a valid vault signature. Reconnect the vault wallet and try again.');
 const writable=new Set(original.instructions.flatMap(instruction=>instruction.keys.filter(key=>key.isWritable).map(key=>key.pubkey.toBase58())));
 const instructions=[];let guards=0;let limit=1_400_000,price=0n,hasLimit=false,hasPrice=false;
 for(const instruction of tx.instructions){
  if(instruction.programId.equals(LIGHTHOUSE_ID)){
   // Official immutable Lighthouse read-only account/token assertion variants.
   // MemoryWrite/MemoryClose and all unknown variants remain forbidden.
   if(++guards>4||instruction.data.length<2||instruction.data.length>512||![5,6,9,10].includes(instruction.data[0])||instruction.keys.length!==1||instruction.keys.some(key=>(key.isSigner&&!key.pubkey.equals(new PublicKey(vault)))||(key.isWritable&&!writable.has(key.pubkey.toBase58()))))throw fail(400,'The wallet added an unsupported Lighthouse instruction. Only read-only safety assertions are allowed.');
   continue;
  }
  if(!instruction.programId.equals(ComputeBudgetProgram.programId)){instructions.push(instruction);continue;}
  if(instruction.keys.length)throw fail(400,'Unexpected accounts in a wallet network-fee instruction.');
  let kind;try{kind=ComputeBudgetInstruction.decodeInstructionType(instruction);}catch{throw fail(400,'Invalid wallet network-fee instruction.');}
  if(kind==='SetComputeUnitLimit'&&!hasLimit&&instruction.data.length===5){limit=ComputeBudgetInstruction.decodeSetComputeUnitLimit(instruction).units;hasLimit=true;if(!Number.isInteger(limit)||limit<=0||limit>1_400_000)throw fail(400,'Wallet compute limit exceeds the supported maximum.');}
  else if(kind==='SetComputeUnitPrice'&&!hasPrice&&instruction.data.length===9){price=BigInt(ComputeBudgetInstruction.decodeSetComputeUnitPrice(instruction).microLamports);hasPrice=true;}
  else throw fail(400,'The wallet added an unsupported or repeated network-fee instruction.');
 }
 // Priority fees may vary by wallet, but never exceed 0.001 SOL for this authorization.
 if((BigInt(limit)*price+999_999n)/1_000_000n>1_000_000n)throw fail(400,'The wallet priority fee exceeds 0.001 SOL. Lower its priority fee and retry.');
 const same=(left,right)=>left.programId.equals(right.programId)&&left.data.equals(right.data)&&left.keys.length===right.keys.length&&left.keys.every((key,i)=>key.pubkey.equals(right.keys[i].pubkey)&&key.isSigner===right.keys[i].isSigner&&key.isWritable===right.keys[i].isWritable);
 const expectedPrograms=new Set(original.instructions.map(instruction=>instruction.programId.toBase58()));
 const extra=instructions.find(instruction=>!expectedPrograms.has(instruction.programId.toBase58()));
 if(extra)throw fail(400,'The wallet added an unsupported instruction from program '+extra.programId.toBase58()+'. No additional spending instructions are allowed.');
 if(instructions.length!==original.instructions.length)throw fail(400,'The wallet added or removed a transfer or authorization instruction. Prepare a fresh authorization.');
 if(!instructions.every((instruction,i)=>same(instruction,original.instructions[i])))throw fail(400,'The wallet changed the bonus budget, SOL allocation or authorization account permissions. Prepare a fresh authorization.');
 return tx;
}
export async function reserveVaultBudget(db,config,gross,decimals){
 const debit=bonusAmount(bonusDisplay(gross,decimals)),remaining=bonusAmount(config.authorized_remaining||'0');
 if(!config.enabled||debit>remaining)throw fail(409,'The vault-authorized bonus budget is exhausted or paused.');
 const next=bonusDisplay(remaining-debit);await db.query('UPDATE signup_bonus_config SET authorized_remaining=? WHERE id=1',[next]);return next;
}

export function grossBonusAmount(net,fee){if(!fee)return net;let low=net,high=net+fee.maximumFee+1n;while(low<high){const mid=(low+high)/2n;if(mid-calculateFee(fee,mid)<net)low=mid+1n;else high=mid;}return low;}

export async function verifyLighthouseImmutability(rpc,tx){
 if(!tx.instructions.some(instruction=>instruction.programId.equals(LIGHTHOUSE_ID))||lighthouseImmutableVerified)return;
 const loader='BPFLoaderUpgradeab1e11111111111111111111111';
 const program=await rpc.getAccountInfo(LIGHTHOUSE_ID,'confirmed');
 if(!program?.executable||program.owner.toBase58()!==loader||program.data.length<36||program.data.readUInt32LE(0)!==2)throw fail(503,'Unable to verify the wallet safety program.');
 const state=await rpc.getAccountInfo(new PublicKey(program.data.subarray(4,36)),'confirmed');
 if(!state||state.owner.toBase58()!==loader||state.data.length<13||state.data.readUInt32LE(0)!==3||state.data[12]!==0)throw fail(503,'The wallet safety program must be immutable.');
 lighthouseImmutableVerified=true;
}
