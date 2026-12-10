import {Buffer} from 'buffer';
import {PublicKey,Transaction,TransactionInstruction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction,createTransferCheckedWithFeeInstruction} from '@solana/spl-token';
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const fail=()=>{throw Error('The ad payment does not match the reviewed quote. Request a fresh quote.');};
const assert=value=>{if(!value)fail();};
const same=(a,b)=>Buffer.from(a).equals(Buffer.from(b));
export function displayAdUnits(raw,decimals){const n=BigInt(raw),scale=10n**BigInt(decimals),fraction=(n%scale).toString().padStart(decimals,'0').replace(/0+$/,'');return `${n/scale}${fraction?'.'+fraction:''}`;}
export function adPaymentTransaction(quote){
 const buyer=new PublicKey(quote.buyer),vault=new PublicKey(quote.vault),mint=new PublicKey(quote.mint),program=new PublicKey(quote.token_program);
 const from=getAssociatedTokenAddressSync(mint,buyer,false,program),to=getAssociatedTokenAddressSync(mint,vault,true,program);
 const tx=new Transaction({feePayer:buyer,recentBlockhash:quote.blockhash});
 tx.add(createAssociatedTokenAccountIdempotentInstruction(buyer,to,vault,mint,program));
 const payment=quote.with_transfer_fee?createTransferCheckedWithFeeInstruction(from,mint,to,buyer,BigInt(quote.gross_raw),quote.decimals,BigInt(quote.transfer_fee_raw),[],program):createTransferCheckedInstruction(from,mint,to,buyer,BigInt(quote.gross_raw),quote.decimals,[],program);
 // Solana Pay references belong on the transfer, never as non-signers on Memo.
 // https://docs.solanapay.com/spec
 payment.keys.push({pubkey:new PublicKey(quote.reference),isWritable:false,isSigner:false});tx.add(payment);
 tx.add(new TransactionInstruction({programId:MEMO,keys:[],data:Buffer.from('openTILL Ad '+quote.id)}));
 return tx;
}
export function validateAdPurchaseQuote(quote,{buyer,config,now=Date.now()}={}){
 try{
  assert(quote&&config&&config.enabled===true&&buyer===quote.buyer);
  const payer=new PublicKey(buyer);assert(PublicKey.isOnCurve(payer.toBytes())&&quote.vault!==buyer);
  for(const key of ['vault','mint','token_program','decimals'])assert(quote[key]===config[key]);
  assert([TOKEN_PROGRAM_ID.toBase58(),TOKEN_2022_PROGRAM_ID.toBase58()].includes(quote.token_program)&&Number.isInteger(quote.decimals)&&quote.decimals>=0&&quote.decimals<=9);
  assert(/^[a-f0-9-]{36}$/i.test(quote.id)&&/^[a-f0-9-]{36}$/i.test(quote.campaign_id));
  assert(typeof quote.with_transfer_fee==='boolean'&&(!quote.with_transfer_fee||quote.token_program===TOKEN_2022_PROGRAM_ID.toBase58()));
  for(const k of ['gross_raw','net_raw','transfer_fee_raw'])assert(typeof quote[k]==='string'&&/^\d{1,20}$/.test(quote[k])&&BigInt(quote[k])<=18446744073709551615n);
  assert(BigInt(quote.gross_raw)>0n&&BigInt(quote.net_raw)>0n&&BigInt(quote.gross_raw)-BigInt(quote.transfer_fee_raw)===BigInt(quote.net_raw)&&(!quote.with_transfer_fee?quote.transfer_fee_raw==='0':true));
  assert(quote.amount_duc===displayAdUnits(quote.gross_raw,quote.decimals));
  assert(/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(quote.usd_amount)&&Number(quote.usd_amount)>0);
  const issued=Date.parse(quote.created_at),expires=Date.parse(quote.expires_at);assert(Number.isFinite(issued)&&Number.isFinite(expires)&&expires>issued&&expires<=issued+120000&&now<expires);
  assert(Number.isSafeInteger(quote.lastValidBlockHeight)&&quote.lastValidBlockHeight>0);
  const reference=new PublicKey(quote.reference);assert(![quote.buyer,quote.vault,quote.mint,quote.token_program].includes(reference.toBase58()));
  for(const k of ['network_fee_lamports','ata_rent_lamports','max_sol_cost_lamports'])assert(Number.isSafeInteger(quote[k])&&quote[k]>=0&&quote[k]<=2_000_000_000);
  assert(quote.network_fee_lamports>0&&quote.network_fee_lamports<=10_000_000&&quote.max_sol_cost_lamports>=quote.network_fee_lamports+quote.ata_rent_lamports);
  assert(typeof quote.transaction==='string'&&quote.transaction.length<=20000);
  const transaction=Transaction.from(Buffer.from(quote.transaction,'base64')),expected=adPaymentTransaction(quote);
  assert(transaction.instructions.length===3&&same(transaction.serializeMessage(),expected.serializeMessage())&&transaction.signatures.length===1&&transaction.signatures[0].publicKey.equals(payer)&&transaction.signatures[0].signature===null);
  return {transaction,summary:{amount_duc:quote.amount_duc,usd_amount:quote.usd_amount,transfer_fee_raw:quote.transfer_fee_raw,max_sol_cost_lamports:quote.max_sol_cost_lamports}};
 }catch{fail();}
}
export function validateSignedAdPurchase(signed,quote){
 try{assert(signed instanceof Transaction&&signed.signatures.length===1&&signed.feePayer?.toBase58()===quote.buyer&&same(signed.serializeMessage(),adPaymentTransaction(quote).serializeMessage())&&signed.verifySignatures(true));return signed;}catch{fail();}
}
