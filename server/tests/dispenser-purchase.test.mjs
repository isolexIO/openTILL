import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,PublicKey,Transaction,TransactionInstruction,SystemProgram} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,ExtensionType,getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction,createTransferCheckedWithFeeInstruction,createApproveCheckedInstruction} from '@solana/spl-token';
import {validateDispenserPurchase,validateDispenserSignedTransaction,DISPENSER_USDC_MINT} from '../../shared/dispenser-purchase.js';
import {dispenserAtaLength} from '../duc-dispenser-routes.js';

const id='f8b5f6f2-39ea-4dca-b4db-849f4c88faca',now=Date.UTC(2026,10,26,4,0);
const buyer=Keypair.generate(),vault=Keypair.generate(),delegate=Keypair.generate(),mint=Keypair.generate().publicKey,source=Keypair.generate().publicKey;
const USDC=new PublicKey(DISPENSER_USDC_MINT),MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
function fixture({withFee=false}={}){
  const program=withFee?TOKEN_2022_PROGRAM_ID:TOKEN_PROGRAM_ID;
  const blockhash=Keypair.generate().publicKey.toBase58(),buyerAta=getAssociatedTokenAddressSync(mint,buyer.publicKey,false,program),vaultAta=getAssociatedTokenAddressSync(USDC,vault.publicKey,true),payerAta=getAssociatedTokenAddressSync(USDC,buyer.publicKey);
  const config={enabled:true,vault:vault.publicKey.toBase58(),source:source.toBase58(),delegate:delegate.publicKey.toBase58(),mint:mint.toBase58(),usdc:DISPENSER_USDC_MINT,ducProgram:program.toBase58(),decimals:6};
  const tx=new Transaction({feePayer:buyer.publicKey,recentBlockhash:blockhash});
  tx.add(createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey,buyerAta,buyer.publicKey,mint,program));
  tx.add(createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey,vaultAta,vault.publicKey,USDC));
  tx.add(createTransferCheckedInstruction(payerAta,USDC,vaultAta,buyer.publicKey,1_000_000n,6));
  tx.add(withFee?createTransferCheckedWithFeeInstruction(source,mint,buyerAta,delegate.publicKey,101_000_000n,6,1_000_000n,[],program):createTransferCheckedInstruction(source,mint,buyerAta,delegate.publicKey,100_000_000n,6,[],program));
  tx.add(new TransactionInstruction({programId:MEMO,keys:[],data:Buffer.from(`openTILL-DUC:${id}`)}));
  tx.partialSign(delegate);
  const quote={id,buyer:buyer.publicKey.toBase58(),vault:config.vault,source:config.source,delegate:config.delegate,mint:config.mint,usdc_mint:config.usdc,duc_program:config.ducProgram,decimals:6,usdc:'1',usd_amount:'1',duc:'100',base_duc:'90',bonus:'10',quoted_at:new Date(now).toISOString(),expires_at:new Date(now+120000).toISOString(),blockhash,lastValidBlockHeight:500,transaction:tx.serialize({requireAllSignatures:false}).toString('base64'),network_fee_lamports:10000,ata_rent_lamports:2100000,max_ata_rent_lamports:4100000,max_sol_cost_lamports:4110000,rent_accounts:[{address:buyerAta.toBase58(),mint:mint.toBase58(),owner:config.buyer||buyer.publicKey.toBase58(),exists:false,rent_lamports:2100000},{address:vaultAta.toBase58(),mint:DISPENSER_USDC_MINT,owner:config.vault,exists:true,rent_lamports:2000000}]};
  return {quote,config,tx,buyerAta,vaultAta,payerAta,program};
}
const options=f=>({buyer:buyer.publicKey.toBase58(),requestedUsdc:'1',config:f.config,now});
function changeTransaction(f,edit,{resign=true}={}){
  const tx=Transaction.from(Buffer.from(f.quote.transaction,'base64'));edit(tx);
  if(resign){tx.signatures=[];if(tx.instructions.some(ix=>ix.keys.some(k=>k.pubkey.equals(delegate.publicKey)&&k.isSigner)))tx.partialSign(delegate);}
  return {...f.quote,transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64')};
}

test('normal SPL purchase and Token-2022 fee purchase both validate with exact net delivery',()=>{
  for(const withFee of [false,true]){
    const f=fixture({withFee}),verified=validateDispenserPurchase(f.quote,options(f));
    assert.equal(verified.transaction.instructions.length,5);
    assert.deepEqual(verified.summary,{usdc:'1',duc:'100',baseDuc:'90',bonus:'10',networkFeeLamports:10000,ataRentLamports:2100000,maxSolCostLamports:4110000});
  }
});
test('local partialSign retains vault signature and signs the same reviewed message',()=>{
  const f=fixture({withFee:true}),{transaction:original}=validateDispenserPurchase(f.quote,options(f));
  const signed=Transaction.from(original.serialize({requireAllSignatures:false}));signed.partialSign(buyer);
  assert.equal(validateDispenserSignedTransaction(signed,original,{buyer:buyer.publicKey.toBase58()}),signed);
  assert.equal(original.signatures.find(s=>s.publicKey.equals(buyer.publicKey)).signature,null);
});
test('quote expires at the actual server deadline and cannot exceed two minutes',()=>{
  const f=fixture();
  assert.throws(()=>validateDispenserPurchase(f.quote,{...options(f),now:now+120000}));
  assert.throws(()=>validateDispenserPurchase({...f.quote,expires_at:new Date(now+120001).toISOString()},options(f)));
  assert.throws(()=>validateDispenserPurchase({...f.quote,expires_at:'invalid'},options(f)));
});
test('different buyer, entered amount, base, bonus or native USDC identity is rejected',()=>{
  const f=fixture();
  for(const patch of [{buyer:vault.publicKey.toBase58()},{usdc:'2'},{usd_amount:'2'},{duc:'101'},{base_duc:'100'},{bonus:'11'},{usdc_mint:mint.toBase58()},{decimals:9}])assert.throws(()=>validateDispenserPurchase({...f.quote,...patch},options(f)));
  assert.throws(()=>validateDispenserPurchase(f.quote,{...options(f),requestedUsdc:'0.5'}));
});
test('configuration changes require a fresh quote',()=>{
  const f=fixture();
  for(const field of ['vault','source','delegate','mint','usdc'])assert.throws(()=>validateDispenserPurchase(f.quote,{...options(f),config:{...f.config,[field]:Keypair.generate().publicKey.toBase58()}}));
  assert.throws(()=>validateDispenserPurchase(f.quote,{...options(f),config:{...f.config,enabled:false}}));
});
test('wrong token recipients, payment amount and authority are rejected even when delegate resigns',()=>{
  const f=fixture();
  for(const [instruction,keyIndex] of [[0,1],[0,2],[1,1],[1,2],[2,0],[2,2],[2,3],[3,0],[3,2],[3,3]]){
    const q=changeTransaction(f,tx=>{tx.instructions[instruction].keys[keyIndex].pubkey=Keypair.generate().publicKey;});
    assert.throws(()=>validateDispenserPurchase(q,options(f)));
  }
  const q=changeTransaction(f,tx=>{tx.instructions[2]=createTransferCheckedInstruction(f.payerAta,USDC,f.vaultAta,buyer.publicKey,2_000_000n,6);});
  assert.throws(()=>validateDispenserPurchase(q,options(f)));
});
test('approval, extra SOL transfers, extra accounts and wrong memo are rejected',()=>{
  const f=fixture();
  const changes=[
    tx=>{tx.instructions[2]=createApproveCheckedInstruction(f.payerAta,USDC,delegate.publicKey,buyer.publicKey,1_000_000n,6);},
    tx=>tx.add(SystemProgram.transfer({fromPubkey:buyer.publicKey,toPubkey:vault.publicKey,lamports:1})),
    tx=>tx.instructions[4].keys.push({pubkey:buyer.publicKey,isSigner:true,isWritable:true}),
    tx=>{tx.instructions[4].data=Buffer.from('different memo');},
  ];
  for(const edit of changes)assert.throws(()=>validateDispenserPurchase(changeTransaction(f,edit),options(f)));
});
test('wrong Token-2022 transfer fee net amount is rejected',()=>{
  const f=fixture({withFee:true});
  const q=changeTransaction(f,tx=>{tx.instructions[3]=createTransferCheckedWithFeeInstruction(source,mint,f.buyerAta,delegate.publicKey,101_000_000n,6,2_000_000n,[],f.program);});
  assert.throws(()=>validateDispenserPurchase(q,options(f)));
});
test('missing, invalid and extra signatures are rejected before signing',()=>{
  const f=fixture();
  for(const edit of [tx=>{tx.signatures.find(s=>s.publicKey.equals(delegate.publicKey)).signature=null;},tx=>{tx.signatures.find(s=>s.publicKey.equals(delegate.publicKey)).signature=Buffer.alloc(64,1);},tx=>{tx.partialSign(buyer);}])assert.throws(()=>validateDispenserPurchase(changeTransaction(f,edit,{resign:false}),options(f)));
  assert.throws(()=>validateDispenserPurchase(changeTransaction(f,tx=>{tx.feePayer=vault.publicKey;}),options(f)));
});
test('wallet cannot replace the message or lose the vault signature after signing',()=>{
  const f=fixture(),{transaction:original}=validateDispenserPurchase(f.quote,options(f));
  const signed=Transaction.from(original.serialize({requireAllSignatures:false}));signed.partialSign(buyer);
  const changed=Transaction.from(signed.serialize());changed.instructions[4].data=Buffer.from('modified');
  assert.throws(()=>validateDispenserSignedTransaction(changed,original,{buyer:buyer.publicKey.toBase58()}));
  signed.signatures.find(s=>s.publicKey.equals(delegate.publicKey)).signature=null;
  assert.throws(()=>validateDispenserSignedTransaction(signed,original,{buyer:buyer.publicKey.toBase58()}));
});
test('SOL costs and rent targets must match the two approved ATA creations',()=>{
  const f=fixture();
  for(const patch of [{network_fee_lamports:NaN},{max_sol_cost_lamports:1},{ata_rent_lamports:0},{max_ata_rent_lamports:1}])assert.throws(()=>validateDispenserPurchase({...f.quote,...patch},options(f)));
  const rent_accounts=structuredClone(f.quote.rent_accounts);rent_accounts[0].address=vault.publicKey.toBase58();
  assert.throws(()=>validateDispenserPurchase({...f.quote,rent_accounts},options(f)));
});
test('ATA rent sizing includes Token-2022 immutable-owner and transfer-fee extensions',()=>{
  assert.equal(dispenserAtaLength({tlvData:Buffer.alloc(0)},TOKEN_PROGRAM_ID),165);
  assert.equal(dispenserAtaLength({tlvData:Buffer.alloc(0)},TOKEN_2022_PROGRAM_ID),170);
  const extension=type=>{const data=Buffer.alloc(4);data.writeUInt16LE(type,0);return data;};
  assert.equal(dispenserAtaLength({tlvData:extension(ExtensionType.TransferFeeConfig)},TOKEN_2022_PROGRAM_ID),182);
  assert.equal(dispenserAtaLength({tlvData:Buffer.concat([extension(ExtensionType.TransferFeeConfig),extension(ExtensionType.MetadataPointer),extension(ExtensionType.TokenMetadata)])},TOKEN_2022_PROGRAM_ID),182);
});
