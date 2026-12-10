import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bs58 from 'bs58';
import {Keypair,PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {AccountLayout,TOKEN_PROGRAM_ID,decodeApproveCheckedInstruction} from '@solana/spl-token';
import pool from '../db.js';
import router,{processReferralAutopay} from '../referral-autopay.js';
import {dollarsToCents,centsToDollars,feeLamports,reserveReferralBudget,transferResult,validateAutopaySettings} from '../referral-autopay-policy.js';
import {budgetTransaction,validateBudgetSignature,encryptReferralSigner,referralSigner,referralChainContext,referralPaymentTransaction,MAINNET_GENESIS} from '../referral-autopay-chain.js';
import {USDC_MINT} from '../ambassador-usdc-chain.js';
after(()=>pool.end());

test('USD and SOL caps use exact decimal units and reject ambiguous or excessive amounts',()=>{
  assert.equal(dollarsToCents('0.01'),1);assert.equal(dollarsToCents('1000000'),100000000);assert.equal(centsToDollars(12345),'123.45');assert.equal(feeLamports('0.010000001'),10000001);
  for(const value of ['-1','1e3','00.01','1.001','1000000.01','NaN','Infinity','0'])assert.throws(()=>dollarsToCents(value));
  for(const value of ['1.000000001','0.0000000001','-1','1e-9'])assert.throws(()=>feeLamports(value));
  assert.equal(dollarsToCents('0',{allowZero:true}),0);
  assert.throws(()=>validateAutopaySettings({enabled:true,daily_cap_usdc:'0',batch_limit:10}));
  assert.throws(()=>validateAutopaySettings({enabled:true,daily_cap_usdc:'1',batch_limit:26}));
  assert.equal(reserveReferralBudget({enabled:1,authorized_remaining_cents:1000,daily_cap_cents:500},100,400),'900');
  assert.throws(()=>reserveReferralBudget({enabled:1,authorized_remaining_cents:1000,daily_cap_cents:500},101,400));
  assert.throws(()=>reserveReferralBudget({enabled:1,authorized_remaining_cents:99,daily_cap_cents:500},100,0));
  assert.throws(()=>reserveReferralBudget({enabled:0,authorized_remaining_cents:1000,daily_cap_cents:500},100,0));
});

test('budget signatures bind native USDC allowance, vault, delegate, SOL allocation and expiry',async()=>{
  const owner=Keypair.generate(),delegate=Keypair.generate(),source=Keypair.generate(),block=Keypair.generate().publicKey.toBase58();
  const {tx}=budgetTransaction({id:'authorization-fixture',vault:owner.publicKey.toBase58(),source:source.publicKey.toBase58(),delegate:delegate.publicKey.toBase58(),budgetCents:12345,feeAllocation:10000000,blockhash:block});
  const approve=decodeApproveCheckedInstruction(tx.instructions[0]);assert.ok(approve.keys.mint.pubkey.equals(USDC_MINT));assert.ok(approve.keys.owner.pubkey.equals(owner.publicKey));assert.ok(approve.keys.delegate.pubkey.equals(delegate.publicKey));assert.equal(approve.data.amount,123450000n);assert.equal(approve.data.decimals,6);
  const unsigned=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),proposal={transaction_data:unsigned,vault_address:owner.publicKey.toBase58()};
  tx.sign(owner);const signed=tx.serialize().toString('base64');assert.ok((await validateBudgetSignature(signed,proposal,{})).signature);
  const mutate=async change=>{const next=Transaction.from(Buffer.from(unsigned,'base64'));change(next);next.sign(owner);await assert.rejects(validateBudgetSignature(next.serialize().toString('base64'),proposal,{}));};
  await mutate(next=>next.add(SystemProgram.transfer({fromPubkey:owner.publicKey,toPubkey:delegate.publicKey,lamports:1})));
  await mutate(next=>next.instructions[0].data.writeBigUInt64LE(123450001n,1));
  await mutate(next=>{next.recentBlockhash=Keypair.generate().publicKey.toBase58();});
  await assert.rejects(referralChainContext({getGenesisHash:async()=> 'devnet'},async()=>({})),/mainnet/);
  assert.equal((await referralChainContext({getGenesisHash:async()=>MAINNET_GENESIS},async()=>({vault:'expected'}))).vault,'expected');
});

test('encrypted worker signer cannot be substituted or decrypted with a changed server key',()=>{
  const old=process.env.DUC_DISPENSER_SECRET;process.env.DUC_DISPENSER_SECRET='referral-autopay-test-encryption-key-only-123456';
  try{
    const key=Keypair.generate(),config={delegate_address:key.publicKey.toBase58(),delegate_cipher:encryptReferralSigner(key.secretKey)};
    assert.ok(referralSigner(config).publicKey.equals(key.publicKey));
    assert.throws(()=>referralSigner({...config,delegate_address:Keypair.generate().publicKey.toBase58()}));
    process.env.DUC_DISPENSER_SECRET='changed-referral-autopay-test-key-only-123456';assert.throws(()=>referralSigner(config));
  }finally{if(old===undefined)delete process.env.DUC_DISPENSER_SECRET;else process.env.DUC_DISPENSER_SECRET=old;}
});

test('equal-value payables in the same block have distinct signatures while one payable retries identically',()=>{
  const delegate=Keypair.generate(),params={source:Keypair.generate().publicKey,wallet:Keypair.generate().publicKey,delegate:delegate.publicKey,amountUnits:1000000n,blockhash:Keypair.generate().publicKey.toBase58()};
  const sign=payoutId=>{const tx=referralPaymentTransaction({...params,payoutId});tx.sign(delegate);return tx.serialize().toString('base64');};
  assert.equal(sign('award-a'),sign('award-a'));assert.notEqual(sign('award-a'),sign('award-b'));
});

function fixture() {
  let state={config:{enabled:1,daily_cap_cents:10000,batch_limit:10,authorized_remaining_cents:10000,authorization_id:'auth',pending_authorization_id:null,delegate_address:'delegate'},
    award:{id:'award',parent_id:'parent',child_id:'child',source_payout_id:'source',source_amount_cents:10000,kind:'sub_ambassador_commission',amount_cents:1000,payout_id:'pay',status:'queued'},
    payout:{id:'pay',ambassador_id:'parent',kind:'sub_ambassador_commission',amount_cents:1000,currency:'usd',status:'reviewed',destination:null,transfer_id:null},
    source:{id:'source',ambassador_id:'child',kind:'platform_commission',amount_cents:10000,currency:'usd',status:'usdc_paid',funding_reference:'funded',reviewed_by:'root'},
    terms:{enabled:1,autopay_enabled:1},attempt:null,transfer:null};
  let saved,persistedSignature=null,signatures=[],builds=0,identity=true,status=null,height=100,sendError=false,sharedWallet=false,asserts=0,memberStatus='active',blockedFirst=false,checks=[];
  async function query(sql,values=[]) {
    const q=sql.replace(/\s+/g,' ').trim();
    if(q.includes('GET_LOCK'))return [[{acquired:1}]];if(q.includes('RELEASE_LOCK'))return [[{released:1}]];
    if(q==='SELECT id FROM ambassador_usdc_config WHERE id=1 FOR UPDATE')return [[{id:1}]];
    if(q.startsWith('SELECT * FROM referral_autopay_config'))return [[{...state.config}]];
    if(q.startsWith('SELECT id FROM referral_autopay_authorizations'))return [[]];
    if(q.startsWith("SELECT * FROM referral_autopay_attempts WHERE status='submitted'"))return [[...(state.attempt?.status==='submitted'?[{...state.attempt}]:[])]];
    if(q.startsWith('SELECT a.id,a.parent_id'))return [[...(blockedFirst?[{id:'blocked-award',parent_id:'blocked-parent'}]:[]),...(state.award.status==='queued'&&state.payout.status==='reviewed'?[{id:'award',parent_id:'parent'}]:[])]];
    if(q.startsWith('INSERT INTO referral_autopay_checks')){checks.push(values[0]);return [{}];}
    if(q.startsWith('UPDATE referral_autopay_checks SET reason='))return [{}];
    if(q.startsWith('SELECT * FROM ambassador_network_awards'))return [[{...state.award}]];
    if(q.startsWith('SELECT parent_id,child_id FROM ambassador_network_awards'))return [[{parent_id:'parent',child_id:'child'}]];
    if(q.startsWith('SELECT * FROM ambassador_usd_payouts'))return [[{...(values[0]==='source'?state.source:state.payout)}]];
    if(q.startsWith('SELECT * FROM ambassador_network_terms'))return [[{...state.terms}]];
    if(q.startsWith('SELECT wallet FROM ambassador_usdc_wallets'))return [[{wallet:values[0]==='parent'?'parent-wallet':sharedWallet?'parent-wallet':'child-wallet'}]];
    if(q.startsWith('SELECT record_json FROM entity_records'))return [[{record_json:{status:memberStatus,user_id:values[0]+'-user'}}]];
    if(q.startsWith('SELECT id,status,role,profile FROM users'))return [[{id:values[0],status:'active',role:'ambassador',profile:{}}]];
    if(q.startsWith('SELECT user_id FROM signup_referrals'))return [[{user_id:'child-user'}]];
    if(q.startsWith('SELECT a.wallet_address FROM user_wallets')||q.startsWith('SELECT wallet_address FROM user_wallets'))return [[]];
    if(q.startsWith('SELECT payout_id FROM referral_autopay_attempts'))return [[...(state.attempt?[{payout_id:state.attempt.payout_id}]:[])]];
    if(q.startsWith('SELECT COALESCE(SUM(amount_cents)'))return [[{cents:state.attempt?.amount_cents||0}]];
    if(q.startsWith('SELECT amount_units FROM ambassador_usdc_transfers'))return [[...(state.transfer&&state.transfer.status!=='paid'?[{amount_units:state.transfer.amount_units}]:[])]];
    if(q.startsWith('INSERT INTO referral_autopay_attempts')){assert.equal(state.attempt,null,'no duplicate reservation');const fields=['payout_id','award_id','authorization_id','wallet','vault','source','delegate','amount_cents','reserved_day','signature','signed_transaction','last_height'];state.attempt=Object.fromEntries(fields.map((f,i)=>[f,values[i]]));state.attempt.status='submitted';return [{}];}
    if(q.startsWith('INSERT INTO ambassador_usdc_transfers')){state.transfer={payout_id:values[0],amount_units:values[4],signature:values[7],status:'submitted'};return [{}];}
    if(q.startsWith("UPDATE ambassador_usd_payouts SET status='usdc_submitted'")){Object.assign(state.payout,{status:'usdc_submitted',destination:values[0],transfer_id:values[1]});return [{}];}
    if(q.startsWith("UPDATE ambassador_network_awards SET status='submitted'")){state.award.status='submitted';return [{}];}
    if(q.startsWith('UPDATE referral_autopay_config SET authorized_remaining_cents')){state.config.authorized_remaining_cents=values[0];return [{}];}
    if(q.startsWith('UPDATE referral_autopay_config SET enabled=FALSE')){state.config.enabled=0;state.config.last_error=values[0];return [{}];}
    if(q.startsWith('UPDATE referral_autopay_attempts SET status=')){state.attempt.status=values[0];state.attempt.error=values[1];if(['paid','needs_review'].includes(values[0]))state.attempt.signed_transaction=null;return [{}];}
    if(q.startsWith('UPDATE ambassador_usdc_transfers SET status=')){state.transfer.status=values[0];return [{}];}
    if(q.startsWith('UPDATE ambassador_usd_payouts SET status=')){state.payout.status=values[0];return [{}];}
    if(q.startsWith('UPDATE ambassador_network_awards SET status=')){state.award.status=values[0];return [{}];}
    if(q.startsWith('INSERT INTO audit_logs'))return [{}];
    throw Error('Unhandled fixture SQL: '+q);
  }
  const db={query,beginTransaction:async()=>{saved=structuredClone(state);},commit:async()=>{persistedSignature=state.attempt?.signature||null;saved=null;},rollback:async()=>{if(saved)state=saved;saved=null;},release(){}};
  const context={vault:'vault',source:'source-address',rpc:{getSignatureStatuses:async()=>({value:[status]}),getBlockHeight:async()=>height,sendRawTransaction:async bytes=>{assert.ok(persistedSignature,'signed bytes must be committed before any broadcast');assert.equal(persistedSignature,state.attempt?.signature,'signature must be stored before send');assert.equal(state.payout.status,'usdc_submitted');signatures.push(bytes.toString('base64'));if(sendError)throw Error('fixture ambiguous timeout');}}};
  const deps={database:{getConnection:async()=>db},chainContext:async()=>context,verification:async id=>({identity_verified:id==='blocked-parent'?false:identity}),assertPayable:async()=>{asserts++;},buildPayment:async()=>{builds++;return {signature:'signature-one',signed_transaction:Buffer.from('same-signed-transaction').toString('base64'),unsigned_tx:'unsigned',amount_units:'10000000',last_height:150};},reconcileAuthorization:async()=>{}};
  return {deps,get state(){return state;},get builds(){return builds;},get sends(){return signatures;},get asserts(){return asserts;},get checks(){return checks;},setIdentity(v){identity=v;},setStatus(v){status=v;},setHeight(v){height=v;},setSendError(v){sendError=v;},setSharedWallet(v){sharedWallet=v;},setMemberStatus(v){memberStatus=v;},setBlockedFirst(v){blockedFirst=v;}};
}

test('worker persists debit/signature before sending and ambiguous retries reuse bytes without paying twice',async()=>{
  const f=fixture();f.setSendError(true);assert.equal((await processReferralAutopay(f.deps)).processed,1);
  assert.equal(f.builds,1);assert.equal(f.state.config.authorized_remaining_cents,'9000');assert.equal(f.sends.length,1);
  await processReferralAutopay(f.deps);assert.equal(f.builds,1);assert.equal(f.state.config.authorized_remaining_cents,'9000');assert.equal(f.sends.length,2);assert.equal(f.sends[0],f.sends[1]);
  f.setStatus({confirmationStatus:'finalized',err:null});await processReferralAutopay(f.deps);
  assert.equal(f.state.payout.status,'usdc_paid');assert.equal(f.state.award.status,'paid');assert.equal(f.state.attempt.signed_transaction,null);
  await processReferralAutopay(f.deps);assert.equal(f.builds,1);assert.equal(f.sends.length,2);assert.ok(f.asserts>=2);
});

test('uncertain expiry reserves budget permanently and does not produce a replacement transaction',async()=>{
  const f=fixture();await processReferralAutopay(f.deps);f.setHeight(151);await processReferralAutopay(f.deps);
  assert.equal(f.state.attempt.status,'needs_review');assert.equal(f.state.payout.status,'usdc_needs_review');assert.equal(f.state.config.authorized_remaining_cents,'9000');
  await processReferralAutopay(f.deps);assert.equal(f.builds,1);assert.equal(f.sends.length,1);
  assert.equal(transferResult({confirmationStatus:'confirmed',err:null},200,150),'submitted','confirmed but not finalized must not be classified expired');
});

test('disabled settings, changed source, identity failure, shared wallets and caps prevent payment',async()=>{
  for(const mutate of [f=>{f.state.config.enabled=0;},f=>{f.state.terms.autopay_enabled=0;},f=>f.setIdentity(false),f=>f.setSharedWallet(true),f=>{f.state.source.amount_cents=9999;},f=>{f.state.payout.status='usdc_prepared';},f=>{f.state.source.status='reviewed';},f=>{f.state.source.status='usdc_needs_review';},f=>f.setMemberStatus('trial')]){
    const f=fixture();mutate(f);await processReferralAutopay(f.deps);assert.equal(f.builds,0);assert.equal(f.sends.length,0);assert.equal(f.state.attempt,null);
  }
  const capped=fixture();capped.state.config.daily_cap_cents=999;await processReferralAutopay(capped.deps);assert.equal(capped.builds,0);assert.equal(capped.state.config.enabled,1,'daily caps hold awards without disabling tomorrow’s scheduled run');assert.equal(capped.state.config.authorized_remaining_cents,10000);
});

test('approved members and finalized historical source payments can be paid',async()=>{
  const f=fixture();f.setMemberStatus('approved');f.state.source.status='transferred';await processReferralAutopay(f.deps);assert.equal(f.sends.length,1);
});

test('an older identity-blocked award does not consume the successful batch limit or starve a later eligible one',async()=>{
  const f=fixture();f.setBlockedFirst(true);f.state.config.batch_limit=1;
  const result=await processReferralAutopay(f.deps);assert.equal(result.processed,1);assert.equal(result.skipped,1);assert.deepEqual(f.checks,['blocked-award','award']);assert.equal(f.sends.length,1);
});

test('paused or newly ineligible submitted transfers are observed but not rebroadcast',async()=>{
  const f=fixture();await processReferralAutopay(f.deps);f.setIdentity(false);await processReferralAutopay(f.deps);
  assert.equal(f.sends.length,1);assert.equal(f.state.config.enabled,0);assert.equal(f.state.attempt.status,'submitted');
  f.setStatus({confirmationStatus:'finalized',err:null});await processReferralAutopay(f.deps);assert.equal(f.state.payout.status,'usdc_paid','reconciliation continues while paused');
});

test('autopay endpoints reject non-admins, previews and revoked admin roles before any financial work',async()=>{
  const original=pool.query;pool.query=async(_sql,v)=>[[{id:v[0],role:v[0]==='revoked'?'ambassador':'super_admin',status:'active',profile:{}}]];
  const app=express();app.use(express.json());app.use((req,res,next)=>{const role=req.headers['x-role'];if(role)req.user={id:req.headers['x-user']||'root',role,profile:{}};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(router);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const run=async(headers={})=>(await fetch(`http://127.0.0.1:${server.address().port}/api/referral-autopay/authorize`,{method:'POST',headers:{'content-type':'application/json',...headers},body:'{}'})).status;
  try{
    assert.equal(await run(),401);for(const role of ['admin','ambassador','dealer_admin','merchant_owner','builder'])assert.equal(await run({'x-role':role}),403);
    assert.equal(await run({'x-role':'super_admin','x-preview':'1'}),403);assert.equal(await run({'x-role':'super_admin','x-user':'revoked'}),403);
  }finally{pool.query=original;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('budget API requires exact vault signature and finality, stays disabled until explicit enable, and never exposes the delegate secret',async()=>{
  const original={query:pool.query,getConnection:pool.getConnection,rpc:process.env.SOLANA_RPC_URL,secret:process.env.DUC_DISPENSER_SECRET};
  const owner=Keypair.generate(),blockhash=Keypair.generate().publicKey.toBase58();
  let state={config:{enabled:0,daily_cap_cents:0,batch_limit:10,authorized_remaining_cents:0,delegate_address:null,delegate_cipher:null,authorization_id:null,pending_authorization_id:null},authorizations:new Map()},saved;
  let onchainDelegate=null,onchainAllowance=0n,signature=null,finalized=false,sends=0,height=100;
  async function query(sql,v=[]) {
    const q=sql.replace(/\s+/g,' ').trim();
    if(q.startsWith('SELECT id,role,status,profile FROM users'))return [[{id:'root',role:'super_admin',status:'active',profile:{}}]];
    if(q==='SELECT * FROM duc_dispenser_config WHERE id=1')return [[{}]];
    if(q.startsWith("SELECT record_json FROM entity_records WHERE entity_name='DUCVaultSettings'"))return [[{record_json:{central_vault_wallet:owner.publicKey.toBase58()}}]];
    if(q.startsWith('SELECT id FROM ambassador_usdc_config'))return [[{id:1}]];
    if(q.startsWith('SELECT * FROM referral_autopay_config'))return [[{...state.config}]];
    if(q.startsWith('SELECT payout_id FROM ambassador_usdc_transfers'))return [[]];
    if(q.startsWith('UPDATE referral_autopay_config SET delegate_address=')){state.config.delegate_address=v[0];state.config.delegate_cipher=v[1];return [{}];}
    if(q.startsWith('INSERT INTO referral_autopay_authorizations')){const names=['id','vault_address','source_address','delegate_address','budget_cents','fee_lamports','transaction_data','last_height','created_by'];state.authorizations.set(v[0],{...Object.fromEntries(names.map((name,i)=>[name,v[i]])),status:'prepared',signature:null});return [{}];}
    if(q.startsWith('UPDATE referral_autopay_config SET enabled=FALSE,pending_authorization_id=?')){state.config.enabled=0;state.config.pending_authorization_id=v[0];return [{}];}
    if(q.startsWith('SELECT * FROM referral_autopay_authorizations WHERE id='))return [[state.authorizations.get(v[0])].filter(Boolean)];
    if(q.startsWith("UPDATE referral_autopay_authorizations SET status='submitted'")){Object.assign(state.authorizations.get(v[2]),{status:'submitted',signature:v[0],signed_transaction:v[1]});return [{}];}
    if(q.startsWith('UPDATE referral_autopay_config SET enabled=FALSE,vault_binding=')){Object.assign(state.config,{enabled:0,vault_binding:v[0],source_binding:v[1],authorized_remaining_cents:v[2],authorization_id:v[3],pending_authorization_id:null,last_error:null});return [{}];}
    if(q.startsWith('UPDATE referral_autopay_authorizations SET status=')){Object.assign(state.authorizations.get(v[1]),{status:v[0],signed_transaction:null});return [{}];}
    if(q.startsWith('UPDATE referral_autopay_config SET enabled=FALSE,pending_authorization_id=NULL')){state.config.enabled=0;state.config.pending_authorization_id=null;return [{}];}
    if(q.startsWith('UPDATE referral_autopay_config SET enabled=?')){Object.assign(state.config,{enabled:v[0],daily_cap_cents:v[1],batch_limit:v[2],last_error:null});return [{}];}
    if(q.startsWith('SELECT id,budget_cents,fee_lamports,status,signature,created_at FROM referral_autopay_authorizations'))return [[...state.authorizations.values()]];
    if(q.startsWith('SELECT payout_id,award_id,wallet')||q.startsWith('SELECT c.award_id,a.payout_id'))return [[]];
    if(q.startsWith('INSERT INTO audit_logs'))return [{}];
    throw Error('Unexpected budget fixture SQL: '+q);
  }
  const db={query,beginTransaction:async()=>{saved=structuredClone(state);},commit:async()=>{saved=null;},rollback:async()=>{if(saved)state=saved;saved=null;},release(){}};
  pool.query=query;pool.getConnection=async()=>db;process.env.DUC_DISPENSER_SECRET='referral-budget-api-only-fixture-key-123456789';
  const app=express();app.use(express.json());
  app.post('/rpc',(req,res)=>{
    let result;const {method,params,id}=req.body;
    if(method==='getGenesisHash')result=MAINNET_GENESIS;
    else if(method==='getBlockHeight')result=height;
    else if(method==='getLatestBlockhash')result={context:{slot:1},value:{blockhash,lastValidBlockHeight:150}};
    else if(method==='getBalance')result={context:{slot:1},value:20000000};
    else if(method==='getAccountInfo'){
      const data=Buffer.alloc(165);AccountLayout.encode({mint:USDC_MINT,owner:owner.publicKey,amount:1000000000n,delegateOption:onchainDelegate?1:0,delegate:onchainDelegate||PublicKey.default,state:1,isNativeOption:0,isNative:0n,delegatedAmount:onchainAllowance,closeAuthorityOption:0,closeAuthority:PublicKey.default},data);
      result={context:{slot:1},value:{data:[data.toString('base64'),'base64'],executable:false,lamports:2039280,owner:TOKEN_PROGRAM_ID.toBase58(),rentEpoch:0}};
    }else if(method==='sendTransaction'){
      const tx=Transaction.from(Buffer.from(params[0],'base64'));assert.ok(tx.verifySignatures());const approve=decodeApproveCheckedInstruction(tx.instructions[0]);
      assert.equal(state.authorizations.get(state.config.pending_authorization_id).signature,bs58.encode(tx.signature),'authorization must be committed before broadcast');
      onchainDelegate=approve.keys.delegate.pubkey;onchainAllowance=approve.data.amount;signature=bs58.encode(tx.signature);sends++;result=signature;
    }else if(method==='getSignatureStatuses')result={context:{slot:1},value:[signature?{slot:1,confirmations:finalized?null:1,err:null,confirmationStatus:finalized?'finalized':'confirmed'}:null]};
    else return res.status(500).json({error:'Unexpected fixture RPC method '+method});
    res.json({jsonrpc:'2.0',id,result});
  });
  app.use((req,res,next)=>{req.user={id:'root',role:'super_admin',profile:{}};next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;process.env.SOLANA_RPC_URL=base+'/rpc';
  const call=async(path,body,method=body?'POST':'GET')=>{const response=await fetch(base+'/api/referral-autopay'+path,{method,headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()};};
  try{
    assert.equal((await call('/admin',{enabled:true,daily_cap_usdc:'100',batch_limit:10},'PUT')).status,409);
    assert.equal((await call('/authorize',{wallet:Keypair.generate().publicKey.toBase58(),budget_usdc:'100',fee_sol:'0.01'})).status,403);
    const prepared=await call('/authorize',{wallet:owner.publicKey.toBase58(),budget_usdc:'100',fee_sol:'0.01'});assert.equal(prepared.status,200);assert.equal(state.config.enabled,0);assert.equal(state.config.authorized_remaining_cents,0);
    const tx=Transaction.from(Buffer.from(prepared.data.transaction,'base64'));tx.sign(owner);
    const tampered=Transaction.from(Buffer.from(prepared.data.transaction,'base64'));tampered.instructions[0].data.writeBigUInt64LE(100000001n,1);tampered.sign(owner);
    assert.equal((await call('/authorize/submit',{id:prepared.data.id,signed_transaction:tampered.serialize().toString('base64')})).status,400);assert.equal(sends,0);
    const submitted=await call('/authorize/submit',{id:prepared.data.id,signed_transaction:tx.serialize().toString('base64')});assert.equal(submitted.status,200);assert.equal(submitted.data.status,'submitted');assert.equal(state.config.authorized_remaining_cents,0);assert.equal(state.config.enabled,0);
    assert.equal((await call('/admin',{enabled:true,daily_cap_usdc:'100',batch_limit:10},'PUT')).status,409);
    finalized=true;const reconciled=await call('/authorize/'+prepared.data.id);assert.equal(reconciled.data.status,'applied');assert.equal(state.config.authorized_remaining_cents,10000);assert.equal(state.config.enabled,0);
    assert.equal((await call('/admin',{enabled:true,daily_cap_usdc:'25',batch_limit:5},'PUT')).status,200);assert.equal(state.config.enabled,1);assert.equal(state.config.daily_cap_cents,2500);
    const admin=await call('/admin');assert.equal(admin.status,200);assert.equal(admin.data.config.authorized_remaining_usdc,'100.00');assert.equal(JSON.stringify(admin.data).includes(state.config.delegate_cipher),false);
    const sentBefore=sends;assert.equal((await call('/authorize/submit',{id:prepared.data.id,signed_transaction:tx.serialize().toString('base64')})).status,409);assert.equal(sends,sentBefore);
    const next=await call('/authorize',{wallet:owner.publicKey.toBase58(),budget_usdc:'50',fee_sol:'0'});assert.equal(next.status,200);assert.equal(state.config.enabled,0);
    signature=null;height=151;const expired=await call('/authorize/'+next.data.id);assert.equal(expired.data.status,'expired');assert.equal(state.config.pending_authorization_id,null);assert.equal(state.config.enabled,0);
  }finally{
    pool.query=original.query;pool.getConnection=original.getConnection;
    if(original.rpc===undefined)delete process.env.SOLANA_RPC_URL;else process.env.SOLANA_RPC_URL=original.rpc;
    if(original.secret===undefined)delete process.env.DUC_DISPENSER_SECRET;else process.env.DUC_DISPENSER_SECRET=original.secret;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
});
