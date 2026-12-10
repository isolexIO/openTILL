import test from 'node:test';import assert from 'node:assert/strict';import {Keypair,Transaction} from '@solana/web3.js';
import {merchantOwner,ownMerchantRead,chipUnits,chipTerms,chipPeriodEnd,activePurchase} from '../shared/chip-policy.js';
import {buildChipTransaction,signedChipTransaction,chipReceiptMatches} from '../server/chip-chain.js';
import {signupDetails} from '../server/wallet-signup.js';import {setupFields} from '../server/merchant-setup-routes.js';
import router,{reconcile} from '../server/chip-purchase-routes.js';import pool from '../server/db.js';import express from 'express';
import {after} from 'node:test';after(()=>pool.end());
test('merchant owner authorization rejects staff, preview and injected merchant scope',()=>{assert.equal(merchantOwner({user:{role:'merchant_owner',profile:{merchant_id:'own'}},body:{merchant_id:'other'}}),'own');for(const role of ['admin','merchant_admin','staff','ambassador'])assert.throws(()=>merchantOwner({user:{role,merchant_id:'m'}}));assert.throws(()=>merchantOwner({user:{role:'merchant_owner',merchant_id:'m'},merchantPreview:true}));assert.throws(()=>merchantOwner({user:{role:'merchant_owner',merchant_id:'m',demo_session:true}}));});
test('ordinary merchant reads resolve the trusted profile but never another merchant or customer role',()=>{const req={user:{role:'merchant_owner',profile:JSON.stringify({merchant_id:'own'})}};assert.equal(ownMerchantRead(req,{id:'own'}),true);assert.equal(ownMerchantRead(req,{id:'other'}),false);assert.equal(ownMerchantRead({user:{role:'customer',profile:{merchant_id:'own'}}},{id:'own'}),false);});
test('USD prices preserve exact terms, published feature allowlist and subscription expiry',()=>{
 assert.equal(chipUnits('100000.000001',6),100000000001n);
 for(const p of ['-1','1e4','Infinity','0.0000000011',''])assert.throws(()=>chipUnits(p,6));
 const c={is_active:true,status:'PUBLISHED',feature_flags:['pos'],billing_type:'ONE_TIME',price_usd:'0.00000001',price_duc:9000};
 assert.equal(chipTerms(c).usd_amount,'0.00000001');assert.equal(chipTerms(c).pricing_currency,'USD');
 assert.equal(chipTerms(c).price,undefined);
 for(const price_usd of [undefined,null,'','-1','Infinity','1e4','0.000000001'])assert.throws(()=>chipTerms({...c,price_usd}),/price in USD/);
 assert.equal(chipTerms({...c,billing_type:'FREE',price_usd:undefined}).usd_amount,'0');
 const recurring=chipTerms({...c,billing_type:'RECURRING',interval:'MONTHLY',recurring_price_usd:'25'});
 assert.equal(recurring.usd_amount,'25');assert.equal(recurring.recurring,true);assert.equal(recurring.interval,'MONTHLY');
 assert.throws(()=>chipTerms({...c,billing_type:'RECURRING',recurring_price_usd:'25'}),/interval/);
 assert.throws(()=>chipTerms({...c,feature_flags:['super_admin']}));assert.throws(()=>chipTerms({...c,status:'DRAFT'}));assert.throws(()=>chipTerms({...c,end_time:'invalid'}));
 assert.equal(chipPeriodEnd('2026-01-31T00:00:00Z','MONTHLY'),'2026-02-28T00:00:00.000Z');
 assert.equal(activePurchase({status:'active',ends_at:'bad'}),false);assert.equal(activePurchase({status:'active',ends_at:'2020-01-01'}),false);
});
test('wallet first merchant signup preserves referral and rejects privileged role',()=>{const d=signupDetails({role:'merchant_owner',wallet_first:true,dealer_id:'amb1'});assert.equal(d.wallet_first,true);assert.equal(d.dealer_id,'amb1');assert.throws(()=>signupDetails({role:'root_admin',wallet_first:true}));});
test('setup accepts only basic contact/payment choices, never financial or referral fields',()=>{const d=setupFields({business_name:'Shop',owner_name:'Owner',owner_email:'owner@example.com',phone:'',address:'',business_type:'shop',payment_preference:'card_and_wallet',ambassador_id:'attacker',features_enabled:['all']});assert.equal(d.ambassador_id,undefined);assert.equal(d.features_enabled,undefined);assert.throws(()=>setupFields({...d,owner_email:'x@wallet.invalid'}));});
test('standard NFT transaction signs locally; changed transaction and failed receipts cannot activate',async()=>{
 const owner=Keypair.generate(),blockhash=Keypair.generate().publicKey.toBase58();const c={rpcEndpoint:'https://api.mainnet-beta.solana.com',getGenesisHash:async()=> '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getLatestBlockhash:async()=>({blockhash,lastValidBlockHeight:100}),getFeeForMessage:async()=>({value:10000}),getBalance:async()=>100000000,simulateTransaction:async()=>({value:{err:null}})};
 const q={id:'test-only',wallet:owner.publicKey.toBase58(),name:'Kitchen Display',usd_amount:'0',status:'prepared',quote_expires_at:new Date(Date.now()+90000).toISOString()};Object.assign(q,await buildChipTransaction(q,null,c));assert.equal(q.net_units,'0');assert.equal(q.payment,null);const tx=Transaction.from(Buffer.from(q.transaction,'base64'));assert.ok(tx.instructions.some(i=>i.programId.toBase58()==='metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'));tx.partialSign(owner);assert.ok(signedChipTransaction(q,tx.serialize().toString('base64')));assert.throws(()=>signedChipTransaction({...q,message:'changed'},tx.serialize().toString('base64')));assert.equal(chipReceiptMatches(q,{meta:{err:null},transaction:{message:tx.compileMessage()}}),true);assert.equal(chipReceiptMatches(q,{meta:{err:{InstructionError:1}},transaction:{message:tx.compileMessage()}}),false);assert.equal(chipReceiptMatches({...q,payment:{recipient:'vault',mint:'duc'},net_units:'1'},{meta:{err:null,postTokenBalances:[]},transaction:{message:tx.compileMessage()}}),false);
});
test('finalized activation is idempotent; uncertain or failed transactions grant nothing',async()=>{
 const owner=Keypair.generate();const tx=new Transaction({feePayer:owner.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()});const{SystemProgram}=await import('@solana/web3.js');tx.add(SystemProgram.transfer({fromPubkey:owner.publicKey,toPubkey:Keypair.generate().publicKey,lamports:1}));tx.sign(owner);
 let writes=0,audits=0;const db={query:async(sql,args)=>{if(sql.startsWith('SELECT'))return [[]];if(sql.startsWith('INSERT INTO audit'))audits++;else writes++;return [{affectedRows:1}];}};
 const q={id:'q1',merchant_id:'m1',chip_id:'c1',status:'submitted',signature:'s1',message:tx.serializeMessage().toString('base64'),last_height:100,features:['pos'],recurring:true,interval:'MONTHLY'};
 const chain={getTransaction:async()=>({meta:{err:null},transaction:{message:tx.compileMessage()}})};
 await reconcile(db,{user:{id:'u1'}},q,chain);assert.equal(q.status,'active');assert.ok(q.ends_at);const count=writes;await reconcile(db,{user:{id:'u1'}},q,chain);assert.equal(writes,count);assert.equal(audits,1);
 const unknown={...q,status:'submitted'};await reconcile(db,{},unknown,{getTransaction:async()=>null,getBlockHeight:async()=>1000,getSignatureStatuses:async()=>({value:[null]})});assert.equal(unknown.status,'submitted');assert.equal(writes,count);
 const expired={...q,status:'submitted'};await reconcile(db,{},expired,{getTransaction:async()=>null,getBlockHeight:async()=>150,getSignatureStatuses:async()=>({value:[null]})});assert.equal(expired.status,'expired');assert.equal(audits,1);
 const failed={...q,status:'submitted'};await reconcile(db,{},failed,{getTransaction:async()=>({meta:{err:{failure:1}}})});assert.equal(failed.status,'failed');assert.equal(audits,1);
});
test('HTTP catalog order access is authenticated and merchant scoped; public NFT metadata excludes wallet and transaction',async()=>{
 const original=pool.query;const rows=[{id:'a',merchant_id:'m1',chip_id:'c',status:'active',name:'Test',description:'Test',image:'https://main.opentill.io/chips/pos.svg',wallet:'private-wallet',signed_transaction:'private-transaction',features:['pos']}];
 pool.query=async(sql,args=[])=>{if(sql.startsWith('CREATE'))return [{}];if(sql.includes('entity_records'))return [[{id:args[1],record_json:{id:args[1],status:'active'}}]];if(sql.includes('WHERE merchant_id=?'))return [rows.filter(r=>r.merchant_id===args[0]).map(record_json=>({record_json}))];if(sql.includes('WHERE id=?'))return [rows.filter(r=>r.id===args[0]).map(record_json=>({record_json}))];return [[]];};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-user'])req.user={id:'u2',role:'merchant_owner',profile:{merchant_id:'m2'}};next();});app.use(router);const server=app.listen(0);await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port;
 try{assert.equal((await fetch(url+'/api/merchant/chip-purchases')).status,401);const response=await fetch(url+'/api/merchant/chip-purchases?merchant_id=m1',{headers:{'x-test-user':'u2'}});assert.deepEqual((await response.json()).items,[]);const metadata=await fetch(url+'/api/public/chip-nft/a').then(r=>r.text());assert(!metadata.includes('private-wallet'));assert(!metadata.includes('private-transaction'));}finally{pool.query=original;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('paid Chip transaction includes the exact DUC transfer and fits Solana packet limits',async()=>{
 const {TOKEN_PROGRAM_ID,MintLayout,AccountLayout}=await import('@solana/spl-token');const owner=Keypair.generate(),vault=Keypair.generate(),duc=new (await import('@solana/web3.js')).PublicKey(process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4');
 const mintData=Buffer.alloc(MintLayout.span);MintLayout.encode({mintAuthorityOption:0,mintAuthority:owner.publicKey,supply:1000000000000n,decimals:6,isInitialized:true,freezeAuthorityOption:0,freezeAuthority:owner.publicKey},mintData);
 const tokenData=Buffer.alloc(AccountLayout.span);AccountLayout.encode({mint:duc,owner:owner.publicKey,amount:1000000000000n,delegateOption:0,delegate:owner.publicKey,state:1,isNativeOption:0,isNative:0n,delegatedAmount:0n,closeAuthorityOption:0,closeAuthority:owner.publicKey},tokenData);
 const c={rpcEndpoint:'https://api.mainnet-beta.solana.com',getGenesisHash:async()=> '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getLatestBlockhash:async()=>({blockhash:Keypair.generate().publicKey.toBase58(),lastValidBlockHeight:100}),getFeeForMessage:async()=>({value:10000}),getBalance:async()=>100000000,getAccountInfo:async key=>({owner:TOKEN_PROGRAM_ID,data:key.equals(duc)?mintData:tokenData}),simulateTransaction:async()=>({value:{err:null}})};
 const market={available:true,mint:duc.toBase58(),source:'coingecko_onchain',usd_per_duc:'0.01',expires_at:new Date(Date.now()+90000).toISOString()};
 const quote={id:'12345678-1234-1234-1234-123456789012',wallet:owner.publicKey.toBase58(),name:'Non-Integrated Terminal Feature',usd_amount:'5',price:'1',market,status:'prepared',quote_expires_at:market.expires_at};
 const q=await buildChipTransaction(quote,{central_vault_wallet:vault.publicKey.toBase58(),network:'mainnet-beta'},c);
 assert.equal(q.price,'500');assert.equal(q.net_units,'500000000');assert.equal(q.gross_units,'500000000');
 assert.deepEqual(q.payment,{recipient:vault.publicKey.toBase58(),mint:duc.toBase58()});
 assert.ok(Buffer.from(q.transaction,'base64').length<=1232);const tx=Transaction.from(Buffer.from(q.transaction,'base64'));
 const transfers=tx.instructions.filter(i=>i.programId.equals(TOKEN_PROGRAM_ID)&&i.data[0]===12);assert.equal(transfers.length,1);
 assert.equal(transfers[0].data.readBigUInt64LE(1),500000000n);assert.equal(transfers[0].data[9],6);
 await assert.rejects(buildChipTransaction({...quote,market:{...market,expires_at:new Date(Date.now()-1).toISOString()}},{central_vault_wallet:vault.publicKey.toBase58(),network:'mainnet-beta'},c),{code:'DUC_QUOTE_EXPIRED'});
});
