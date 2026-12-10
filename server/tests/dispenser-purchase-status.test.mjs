import test from 'node:test';
import assert from 'node:assert/strict';
import bs58 from 'bs58';
import {Keypair,PublicKey,Transaction,TransactionInstruction,SystemProgram} from '@solana/web3.js';
import {dispenserPurchaseStatus,signedDispenserPurchase} from '../dispenser-purchase-status.js';

const buyer=Keypair.generate(),delegate=Keypair.generate(),recipient=Keypair.generate();
function fixture(){
  const unsigned=new Transaction({feePayer:buyer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()});
  unsigned.add(SystemProgram.transfer({fromPubkey:buyer.publicKey,toPubkey:recipient.publicKey,lamports:1}));
  unsigned.add(new TransactionInstruction({programId:new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),keys:[{pubkey:delegate.publicKey,isSigner:true,isWritable:false}],data:Buffer.from('fixture')}));
  unsigned.partialSign(delegate);
  const signed=Transaction.from(unsigned.serialize({requireAllSignatures:false}));signed.partialSign(buyer);
  const signature=bs58.encode(signed.signature),transaction=signed.serialize().toString('base64');
  const order={id:'quote-a',buyer:buyer.publicKey.toBase58(),status:'pending',signature,transaction_data:unsigned.serialize({requireAllSignatures:false}).toString('base64'),price_quote:JSON.stringify({dispenser:{last_valid_block_height:100,blockhash:unsigned.recentBlockhash}})};
  return {order,signature,transaction,signed};
}
function fakeRpc({statuses=[null,null],height=101,transaction=null,fail}={}){
  const calls={statuses:0,height:0,transaction:0,broadcast:0};
  return {calls,
    getSignatureStatuses:async(signatures,options)=>{calls.statuses++;assert.equal(options.searchTransactionHistory,true);if(fail==='status')throw Error('RPC unavailable');return{value:[statuses[Math.min(calls.statuses-1,statuses.length-1)]]};},
    getBlockHeight:async commitment=>{calls.height++;assert.equal(commitment,'finalized');if(fail==='height')throw Error('RPC unavailable');return height;},
    getTransaction:async(signature,options)=>{calls.transaction++;assert.equal(options.commitment,'finalized');assert.equal(options.maxSupportedTransactionVersion,0);if(fail==='transaction')throw Error('RPC unavailable');return transaction;},
    sendRawTransaction:async()=>{calls.broadcast++;throw Error('Status must never broadcast');},
  };
}
const state=async(f,rpc,extra={})=>dispenserPurchaseStatus({...f,rpc,...extra});

test('confirmed and paid purchases never allow retry',async()=>{
  const f=fixture(),rpc=fakeRpc({statuses:[{confirmationStatus:'confirmed',err:null}]});
  assert.deepEqual(await state(f,rpc),{success:true,state:'confirmed',retryAllowed:false,message:'The transaction is confirmed on Solana. Confirm this purchase to update its receipt.'});
  const paidRpc=fakeRpc();assert.equal((await state({...f,order:{...f.order,status:'paid'}},paidRpc)).state,'paid');
  assert.equal(paidRpc.calls.statuses,0);assert.equal(paidRpc.calls.broadcast,0);
});
test('only finalized chain failure permits retry; unfinalized errors stay pending',async()=>{
  const f=fixture();
  for(const confirmationStatus of ['processed','confirmed']){
    const result=await state(f,fakeRpc({statuses:[{confirmationStatus,err:{InstructionError:[2,'Custom']}}]}));
    assert.equal(result.state,'pending');assert.equal(result.retryAllowed,false);
  }
  const result=await state(f,fakeRpc({statuses:[{confirmationStatus:'finalized',err:{InstructionError:[2,'Custom']}}]}));
  assert.equal(result.state,'failed');assert.equal(result.retryAllowed,true);
});
test('absent history permits retry only beyond recorded finalized block height',async()=>{
  const f=fixture();
  for(const height of [99,100])assert.equal((await state(f,fakeRpc({height}))).retryAllowed,false);
  const rpc=fakeRpc({height:101}),result=await state(f,rpc);
  assert.equal(result.state,'expired');assert.equal(result.retryAllowed,true);
  assert.equal(rpc.calls.statuses,2);assert.equal(rpc.calls.transaction,1);assert.equal(rpc.calls.broadcast,0);
});
test('missing historical height and malformed RPC results remain unknown',async()=>{
  const f=fixture();
  for(const price_quote of [null,'{}','bad json',JSON.stringify({dispenser:{last_valid_block_height:'100'}})]){
    const result=await state({...f,order:{...f.order,price_quote}},fakeRpc());assert.equal(result.state,'unknown');assert.equal(result.retryAllowed,false);
  }
  const result=await state(f,{getSignatureStatuses:async()=>({})});assert.equal(result.retryAllowed,false);
  for(const malformed of [undefined,{},false]){
    const malformedRpc=fakeRpc({statuses:[malformed]});assert.equal((await state(f,malformedRpc)).state,'unknown');
  }
  const malformedHistory=fakeRpc();malformedHistory.getTransaction=async()=>undefined;
  assert.equal((await state(f,malformedHistory)).retryAllowed,false);
});
test('RPC failures cannot authorize another payment',async()=>{
  const f=fixture();
  for(const fail of ['status','height','transaction']){const result=await state(f,fakeRpc({fail}));assert.equal(result.state,'unknown');assert.equal(result.retryAllowed,false);}
});
test('history found after expiration blocks retry unless its finalized result failed',async()=>{
  const f=fixture();
  const raced=await state(f,fakeRpc({statuses:[null,{confirmationStatus:'confirmed',err:null}]}));assert.equal(raced.state,'confirmed');assert.equal(raced.retryAllowed,false);
  const found=await state(f,fakeRpc({transaction:{meta:{err:null}}}));assert.equal(found.state,'confirmed');assert.equal(found.retryAllowed,false);
  const failed=await state(f,fakeRpc({transaction:{meta:{err:{InstructionError:[2,'Custom']}}}}));assert.equal(failed.state,'failed');assert.equal(failed.retryAllowed,true);
  assert.equal((await state(f,fakeRpc({transaction:{}}))).retryAllowed,false);
});
test('wrong recorded signature is rejected without inspecting chain or binding',async()=>{
  const f=fixture(),rpc=fakeRpc();
  await assert.rejects(()=>state({...f,signature:bs58.encode(Buffer.alloc(64,1))},rpc),/Signature does not match/);
  assert.equal(rpc.calls.statuses,0);assert.equal(rpc.calls.broadcast,0);
});
test('unbound signature without full approved transaction remains unknown',async()=>{
  const f=fixture(),rpc=fakeRpc();let binds=0;
  const result=await state({...f,order:{...f.order,signature:null},transaction:undefined},rpc,{bindSignature:async()=>{binds++;}});
  assert.equal(result.state,'unknown');assert.equal(result.retryAllowed,false);assert.equal(binds,0);assert.equal(rpc.calls.statuses,0);
});
test('valid approved transaction can bind an unreceived submission without broadcasting',async()=>{
  const f=fixture(),rpc=fakeRpc();let bound=null;
  const result=await state({...f,order:{...f.order,signature:null}},rpc,{bindSignature:async signature=>{bound=signature;return {...f.order,signature};}});
  assert.equal(bound,f.signature);assert.equal(result.state,'expired');assert.equal(result.retryAllowed,true);assert.equal(rpc.calls.broadcast,0);
});
test('tampered transaction, buyer, signature or message cannot bind a purchase',async()=>{
  const f=fixture();
  for(const patch of [{transaction:'bad'},{signature:bs58.encode(Buffer.alloc(64,2))},{order:{...f.order,buyer:recipient.publicKey.toBase58()}}]){
    let binds=0;await assert.rejects(()=>state({...f,...patch,order:{...(patch.order||f.order),signature:null}},fakeRpc(),{bindSignature:async()=>{binds++;}}));assert.equal(binds,0);
  }
  const changed=Transaction.from(f.signed.serialize());changed.instructions[0]=SystemProgram.transfer({fromPubkey:buyer.publicKey,toPubkey:recipient.publicKey,lamports:2});changed.signatures=[];changed.partialSign(delegate,buyer);
  assert.throws(()=>signedDispenserPurchase(f.order,bs58.encode(changed.signature),changed.serialize().toString('base64')),/does not match/);
});
test('concurrent signature binding changes are rejected',async()=>{
  const f=fixture();
  await assert.rejects(()=>state({...f,order:{...f.order,signature:null}},fakeRpc(),{bindSignature:async()=>({...f.order,signature:bs58.encode(Buffer.alloc(64,1))})}),/Purchase changed/);
});
