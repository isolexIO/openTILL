import {Buffer} from 'buffer';
import {PublicKey,Transaction,TransactionInstruction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction,createTransferCheckedWithFeeInstruction,decodeTransferCheckedInstruction,decodeTransferCheckedWithFeeInstruction} from '@solana/spl-token';

export const DISPENSER_USDC_MINT='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDC=new PublicKey(DISPENSER_USDC_MINT),MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const fail=()=>{throw Error('The dispenser transaction does not match the reviewed purchase. Request a fresh quote.');};
const assert=value=>{if(!value)fail();};
const key=value=>{try{return new PublicKey(value);}catch{fail();}};
function units(value,decimals){
  assert(Number.isInteger(decimals)&&decimals>=0&&decimals<=9);
  const text=String(value??'');assert(/^(?:0|[1-9]\d{0,19})(?:\.\d{1,9})?$/.test(text));
  const [whole,fraction='']=text.split('.');assert(fraction.length<=decimals);
  const result=BigInt(whole)*10n**BigInt(decimals)+BigInt(fraction.padEnd(decimals,'0')||'0');
  assert(result<=18446744073709551615n);return result;
}
function lamports(value){assert(Number.isSafeInteger(value)&&value>=0&&value<=2_000_000_000);return value;}
function same(a,b){return Buffer.from(a).equals(Buffer.from(b));}

/** Strict local approval boundary: accepts only the atomic dispenser purchase, never arbitrary instructions. */
export function validateDispenserPurchase(quote,{buyer,requestedUsdc,config,now=Date.now()}={}){
  try{
    assert(quote&&config&&config.enabled===true);
    const buyerKey=key(buyer),vault=key(config.vault),source=key(config.source),delegate=key(config.delegate),mint=key(config.mint),program=key(config.ducProgram);
    assert(PublicKey.isOnCurve(buyerKey.toBytes())&&!buyerKey.equals(vault)&&!buyerKey.equals(delegate));
    assert(config.usdc===DISPENSER_USDC_MINT&&[TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(program)));
    const decimals=config.decimals;
    assert(Number.isInteger(decimals)&&decimals>=0&&decimals<=9);
    assert(quote.buyer===buyerKey.toBase58()&&quote.vault===vault.toBase58()&&quote.source===source.toBase58()&&quote.delegate===delegate.toBase58()&&quote.mint===mint.toBase58()&&quote.usdc_mint===DISPENSER_USDC_MINT&&quote.duc_program===program.toBase58()&&quote.decimals===decimals);
    assert(typeof quote.id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(quote.id));
    const issued=Date.parse(quote.quoted_at),expires=Date.parse(quote.expires_at);
    assert(Number.isFinite(now)&&Number.isFinite(issued)&&Number.isFinite(expires)&&expires>issued&&expires<=issued+120000&&now<expires);
    assert(Number.isSafeInteger(quote.lastValidBlockHeight)&&quote.lastValidBlockHeight>0);
    const payment=units(quote.usdc,6),requested=units(requestedUsdc,6),output=units(quote.duc,decimals),base=units(quote.base_duc,decimals),bonus=units(quote.bonus,decimals);
    assert(payment>0n&&payment===requested&&units(quote.usd_amount,6)===payment&&output>0n&&base>0n&&base+bonus===output);
    assert(typeof quote.transaction==='string'&&quote.transaction.length<=20000&&/^[A-Za-z0-9+/]+={0,2}$/.test(quote.transaction));
    const tx=Transaction.from(Buffer.from(quote.transaction,'base64'));
    assert(tx.instructions.length===5&&tx.feePayer?.equals(buyerKey)&&tx.recentBlockhash===quote.blockhash);
    key(quote.blockhash);
    const buyerAta=getAssociatedTokenAddressSync(mint,buyerKey,false,program),payerAta=getAssociatedTokenAddressSync(USDC,buyerKey),vaultAta=getAssociatedTokenAddressSync(USDC,vault,true);
    let gross,fee=0n,withFee=false;
    try{const decoded=decodeTransferCheckedInstruction(tx.instructions[3],program);gross=decoded.data.amount;}
    catch{assert(program.equals(TOKEN_2022_PROGRAM_ID));const decoded=decodeTransferCheckedWithFeeInstruction(tx.instructions[3],program);gross=decoded.data.amount;fee=decoded.data.fee;withFee=true;}
    assert(gross>0n&&fee>=0n&&gross-fee===output);
    const expected=new Transaction({feePayer:buyerKey,recentBlockhash:quote.blockhash});
    expected.add(createAssociatedTokenAccountIdempotentInstruction(buyerKey,buyerAta,buyerKey,mint,program));
    expected.add(createAssociatedTokenAccountIdempotentInstruction(buyerKey,vaultAta,vault,USDC,TOKEN_PROGRAM_ID));
    expected.add(createTransferCheckedInstruction(payerAta,USDC,vaultAta,buyerKey,payment,6));
    expected.add(withFee?createTransferCheckedWithFeeInstruction(source,mint,buyerAta,delegate,gross,decimals,fee,[],program):createTransferCheckedInstruction(source,mint,buyerAta,delegate,gross,decimals,[],program));
    expected.add(new TransactionInstruction({programId:MEMO,keys:[],data:Buffer.from(`openTILL-DUC:${quote.id}`)}));
    assert(same(tx.serializeMessage(),expected.serializeMessage()));
    assert(tx.signatures.length===2&&tx.signatures.some(s=>s.publicKey.equals(buyerKey)&&s.signature===null)&&tx.signatures.some(s=>s.publicKey.equals(delegate)&&s.signature!==null)&&tx.verifySignatures(false));
    const networkFee=lamports(quote.network_fee_lamports),rent=lamports(quote.ata_rent_lamports),maxRent=lamports(quote.max_ata_rent_lamports),maxCost=lamports(quote.max_sol_cost_lamports);
    assert(networkFee>0&&networkFee<=10_000_000&&rent<=maxRent&&maxCost===networkFee+maxRent);
    const accounts=quote.rent_accounts;
    assert(Array.isArray(accounts)&&accounts.length===2);
    const expectedAccounts=[{address:buyerAta.toBase58(),mint:mint.toBase58(),owner:buyerKey.toBase58()},{address:vaultAta.toBase58(),mint:DISPENSER_USDC_MINT,owner:vault.toBase58()}];
    accounts.forEach((account,index)=>{const expectedAccount=expectedAccounts[index];assert(account&&account.address===expectedAccount.address&&account.mint===expectedAccount.mint&&account.owner===expectedAccount.owner&&typeof account.exists==='boolean');lamports(account.rent_lamports);});
    assert(accounts.reduce((sum,account)=>sum+account.rent_lamports,0)===maxRent&&accounts.reduce((sum,account)=>sum+(account.exists?0:account.rent_lamports),0)===rent);
    return {transaction:tx,summary:{usdc:quote.usdc,duc:quote.duc,baseDuc:quote.base_duc,bonus:quote.bonus,networkFeeLamports:networkFee,ataRentLamports:rent,maxSolCostLamports:maxCost}};
  }catch(error){if(error?.message?.startsWith('The dispenser transaction'))throw error;fail();}
}

/** Preserve the existing vault signature and exact purchase message after either wallet signs. */
export function validateDispenserSignedTransaction(signed,original,{buyer}={}){
  const buyerKey=key(buyer);
  assert(signed instanceof Transaction&&original instanceof Transaction&&original.feePayer?.equals(buyerKey)&&same(signed.serializeMessage(),original.serializeMessage()));
  assert(original.signatures.length===2&&signed.signatures.length===2);
  assert(original.signatures.some(s=>s.publicKey.equals(buyerKey)&&s.signature===null)&&original.verifySignatures(false));
  for(const signature of original.signatures){if(signature.publicKey.equals(buyerKey))continue;const retained=signed.signatures.find(s=>s.publicKey.equals(signature.publicKey));assert(signature.signature&&retained?.signature&&same(signature.signature,retained.signature));}
  assert(signed.verifySignatures(true));
  return signed;
}
