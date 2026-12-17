import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,PublicKey,Transaction,SystemProgram,SystemInstruction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getAssociatedTokenAddressSync} from '@solana/spl-token';
import {quoteFee,feeSettings,adminFeeConfig,saveFeeConfig} from '../solana-pay-fees.js';
import {buildFeeTransaction,splitReceived,requestUrl} from '../solana-pay-request.js';

const key=()=>Keypair.generate().publicKey.toBase58();
const settings={version:1,enabled:true,fee_bps:125,wallet:key()};
test('cent rounding and settings use strict types, a positive rate, distinct destinations and an on-curve wallet',()=>{
  assert.equal(quoteFee(100,settings,key()).usd_cents,125);
  assert.equal(quoteFee(0.40,settings,key()).usd_cents,1);
  assert.equal(quoteFee(0.39,settings,key()),null);
  assert.equal(quoteFee(100,{...settings,enabled:false},key()),null);
  assert.throws(()=>quoteFee(100,settings,settings.wallet),{status:409});
  for(const patch of [{fee_bps:1001},{fee_bps:1.3},{fee_bps:0},{wallet:'bad'},{enabled:1},{version:-1},{wallet:SystemProgram.programId.toBase58()}]){
    assert.throws(()=>feeSettings({...settings,...patch}),{status:400});
  }
});
test('admin settings reject impersonation, ordinary admins, demo, stale versions and unsafe recipient accounts',async()=>{
  const queryLog=[];
  const actor={id:'admin-test',role:'super_admin',status:'active'};
  const req={user:actor,body:settings};
  const db={async query(sql){
    queryLog.push(sql);
    if(sql.includes('FROM users'))return [[actor]];
    if(sql.includes('FROM solana_pay_fee_config'))return [[{...settings,enabled:0}]];
    if(sql.startsWith('UPDATE')||sql.startsWith('INSERT INTO audit_logs'))return [{}];
    throw Error(sql);
  },getConnection:async()=>db,beginTransaction(){},commit(){},rollback(){},release(){}};
  const rpc=()=>({getAccountInfo:async()=>({owner:SystemProgram.programId,data:Buffer.alloc(0)})});
  for(const patch of [{actor:{}},{merchantPreview:true},{demoSession:{}},{user:{...actor,role:'admin'}},{user:{...actor,is_impersonating:true}},{user:{...actor,demo_session:true}}]){
    await assert.rejects(adminFeeConfig(db,{...req,...patch}),{status:403});
    await assert.rejects(saveFeeConfig(db,{...req,...patch},rpc),{status:403});
  }
  await assert.rejects(saveFeeConfig(db,req,()=>({getAccountInfo:async()=>({owner:TOKEN_PROGRAM_ID})})),{status:400});
  await assert.rejects(saveFeeConfig(db,{...req,body:{...settings,version:0}},rpc),{status:409});
  assert.ok(!queryLog.some(q=>q.startsWith('UPDATE')));
  const saved=await saveFeeConfig(db,req,rpc);
  assert.equal(saved.config.version,2);
  assert.ok(queryLog.some(q=>q.startsWith('INSERT INTO audit_logs')));
  assert.equal((await saveFeeConfig(db,{...req,body:{...settings,enabled:false}})).config.enabled,false);
});
test('unsigned SOL request sends the quoted amounts once and requires both credits',()=>{
  const payer=key(),reference=key(),recipient=key(),wallet=key();
  const intent={recipient,reference,gross_raw:'1000000',raw_amount:'1000000',platform_fee:{recipient:wallet,gross_raw:'12500',raw_amount:'12500'}};
  const tx=Transaction.from(Buffer.from(buildFeeTransaction(intent,payer,key()),'base64'));
  assert.equal(tx.instructions.length,2);assert.equal(tx.signatures.length,1);assert.equal(tx.signature,null);
  const legs=tx.instructions.map(ix=>SystemInstruction.decodeTransfer(ix));
  assert.deepEqual(legs.map(l=>[l.toPubkey.toBase58(),l.lamports]),[[recipient,1000000n],[wallet,12500n]]);
  assert.equal(tx.instructions[0].keys.at(-1).pubkey.toBase58(),reference);
  assert.equal(requestUrl(reference),'solana:https://main.opentill.io/api/solana-pay/request/'+reference);
  const balances={preBalances:[0,200,0],postBalances:[1000000,12700,0]};
  assert.equal(splitReceived(intent,balances,[recipient,wallet,reference]),true);
  assert.equal(splitReceived(intent,balances,[recipient,key(),reference]),false);
  balances.postBalances[0]--;assert.equal(splitReceived(intent,balances,[recipient,wallet,reference]),false);
  assert.throws(()=>buildFeeTransaction(intent,wallet,key()),{status:400});
});
test('both SPL programs derive separate token accounts and preserve the sole wallet signer',()=>{
  for(const program of [TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID]){
    const payer=key(),reference=key(),mint=key(),recipient=key(),wallet=key();
    const checked_fee=program.equals(TOKEN_2022_PROGRAM_ID);
    const intent={recipient,reference,mint,decimals:6,gross_raw:checked_fee?'102':'100',raw_amount:'100',platform_fee:{program:program.toBase58(),recipient:wallet,gross_raw:checked_fee?'3':'2',raw_amount:'2',checked_fee}};
    const tx=Transaction.from(Buffer.from(buildFeeTransaction(intent,payer,key()),'base64'));
    assert.equal(tx.signatures.length,1);assert.equal(tx.signature,null);assert.equal(tx.feePayer.toBase58(),payer);
    assert.equal(tx.instructions.length,4);
    const ata=owner=>getAssociatedTokenAddressSync(new PublicKey(mint),new PublicKey(owner),false,program).toBase58();
    for(const [index,owner] of [[1,recipient],[3,wallet]]){
      const ix=tx.instructions[index];
      assert.equal(ix.programId.toBase58(),program.toBase58());
      assert.equal(ix.keys[0].pubkey.toBase58(),ata(payer));
      assert.equal(ix.keys[2].pubkey.toBase58(),ata(owner));
      assert.equal(ix.data.readBigUInt64LE(checked_fee?2:1),BigInt(index===1?intent.gross_raw:intent.platform_fee.gross_raw));
    }
  }
});
