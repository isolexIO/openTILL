import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';
import bs58 from 'bs58';
import {authorizeAdActor,authorizeAdAdmin,issueAdCustomerSession} from '../ad-commerce-auth.js';
import {AD_PLACEMENTS,adRates,validateAdRates,adCreative,assertAdOwner,adPublicProjection} from '../../shared/ad-commerce-policy.js';
import {adPaymentTransaction,validateAdPurchaseQuote,validateSignedAdPurchase} from '../../shared/ad-commerce-transaction.js';
import {adReceiptMatches,decodeSignedAdPayment,inspectAdPayment as inspectRawAdPayment,grossAdPayment} from '../ad-commerce-chain.js';
const inspectAdPayment=(q,rpc)=>inspectRawAdPayment(q,{getGenesisHash:async()=>'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getBlockHeight:async()=>501,...rpc});
process.env.JWT_SECRET='advertising-isolated-test-secret-abcdefghijklmnopqrstuvwxyz';
const now=Date.UTC(2026,10,26),buyer=Keypair.generate(),vault=Keypair.generate(),mint=Keypair.generate();
function fixture(fee=false){
 const q={id:'11111111-1111-4111-8111-111111111111',campaign_id:'22222222-2222-4222-8222-222222222222',buyer:buyer.publicKey.toBase58(),vault:vault.publicKey.toBase58(),mint:mint.publicKey.toBase58(),token_program:(fee?TOKEN_2022_PROGRAM_ID:TOKEN_PROGRAM_ID).toBase58(),decimals:6,with_transfer_fee:fee,gross_raw:fee?'101000000':'100000000',net_raw:'100000000',transfer_fee_raw:fee?'1000000':'0',amount_duc:fee?'101':'100',usd_amount:'10',created_at:new Date(now).toISOString(),expires_at:new Date(now+90000).toISOString(),blockhash:Keypair.generate().publicKey.toBase58(),lastValidBlockHeight:500,network_fee_lamports:5000,ata_rent_lamports:2000000,max_sol_cost_lamports:2005000,status:'prepared'};
 q.reference=Keypair.generate().publicKey.toBase58();
 const tx=adPaymentTransaction(q);q.transaction=tx.serialize({requireAllSignatures:false}).toString('base64');q.message=tx.serializeMessage().toString('base64');
 const config={enabled:true,vault:q.vault,mint:q.mint,token_program:q.token_program,decimals:q.decimals};return {q,tx,config};
}
const platform={user:{id:'user-1',role:'merchant_owner',status:'active'}};
test('advertising sessions preserve all-role isolation and reject demos and forbidden admins',()=>{
 for(const role of ['merchant_owner','ambassador','builder','customer','user'])assert.equal(authorizeAdActor({user:{...platform.user,role}}).ownerKey,'user:user-1');
 for(const patch of [{merchantPreview:{}},{demoSession:{}},{user:{...platform.user,is_impersonating:true}},{user:{...platform.user,status:'disabled'}}])assert.throws(()=>authorizeAdActor({...platform,...patch}));
 assert.throws(()=>authorizeAdAdmin(platform),e=>e.status===403);assert.equal(authorizeAdAdmin({user:{...platform.user,role:'super_admin'}}).isAdmin,true);
});
test('PIN ad session is short lived and cannot become platform or admin authority',()=>{
 const issued=issueAdCustomerSession({id:'customer-1'},{now});const req={headers:{'x-ads-customer-session':issued.ad_session}};
 assert.equal(authorizeAdActor(req,{now}).ownerKey,'customer:customer-1');assert.throws(()=>authorizeAdAdmin(req));
 assert.throws(()=>authorizeAdActor(req,{now:now+601000}),e=>e.status===401);
 const forged=jwt.sign({sub:'customer-1',scope:'different'},process.env.JWT_SECRET,{issuer:'opentill-advertising',audience:'opentill-advertising'});assert.throws(()=>authorizeAdActor({headers:{'x-ads-customer-session':forged}}));
 assert.throws(()=>authorizeAdActor({...req,merchantPreview:{}}),e=>e.status===403);
});
test('rates are disabled until admin sets positive USD terms and each placement remains distinct',()=>{
 assert.equal(adRates().length,AD_PLACEMENTS.length);assert.ok(adRates().every(x=>!x.enabled&&x.usd_price===''));
 const rates=AD_PLACEMENTS.map(p=>({...p,enabled:true,usd_price:'12.50',duration_days:30}));assert.equal(validateAdRates(rates)[0].usd_price,'12.50');
 for(const patch of [{usd_price:'0'},{usd_price:'1.001'},{duration_days:0},{duration_days:366}])assert.throws(()=>validateAdRates(rates.map((x,i)=>i?x:{...x,...patch})));
 assert.throws(()=>validateAdRates([rates[0],rates[0],rates[2],rates[3]]));
});
test('buyer creative is bounded and cannot supply HTML, invalid placement or javascript destination',()=>{
 const valid={title:'A real offer',placement:'wallet',media_id:'33333333-3333-4333-8333-333333333333',link_url:'https://example.com/offer'};
 assert.equal(adCreative({...valid,status:'approved',price:'0'}).status,undefined);
 for(const patch of [{title:''},{placement:'all'},{media_id:'https://example.com/a.jpg'},{link_url:'javascript:alert(1)'}])assert.throws(()=>adCreative({...valid,...patch}));
 assert.throws(()=>assertAdOwner({owner_key:'user:other'},authorizeAdActor(platform)),e=>e.status===404);
});

test('multi-placement creative rejects duplicate, unknown, empty and missing-media entries',()=>{
 const valid={title:'Multiple locations',placements:[{placement:'home',media_id:'33333333-3333-4333-8333-333333333333'},{placement:'wallet',media_id:'44444444-4444-4444-8444-444444444444'}]};
 const normalized=adCreative(valid);assert.equal(normalized.placement,'multiple');assert.deepEqual(normalized.placements.map(p=>p.placement),['wallet','home']);
 for(const placements of [[],null,[valid.placements[0],valid.placements[0]],[{placement:'unknown',media_id:valid.placements[0].media_id}],[{placement:'home'}],[null]])assert.throws(()=>adCreative({...valid,placements}));
 assert.throws(()=>adCreative({...valid,placements:[...valid.placements,...valid.placements,...valid.placements]}));
 assert.deepEqual(adCreative({...valid,placements:[{...valid.placements[0],content_url:'https://unowned.example/image.png',usd_amount:'0',duration_days:999}]}).placements,[valid.placements[0]]);
});
test('only paid, current-revision final-approved campaigns within their dates reach the public feed',()=>{
 const c={id:'1',title:'Ad',type:'image',placement:'home',content_url:'/api/uploads/abc',link_url:'https://example.com',status:'approved',payment_status:'paid',approval_status:'approved',revision:2,approved_revision:2,schedule_start:new Date(now-1000).toISOString(),schedule_end:new Date(now+1000).toISOString(),owner_id:'private-owner',payment_signature:'private-payment'};
 const safe=adPublicProjection(c,now);assert.equal(safe.target_location,'home');assert.equal(safe.owner_id,undefined);assert.equal(safe.payment_signature,undefined);
 for(const patch of [{status:'pending_review'},{status:'paused'},{payment_status:'unpaid'},{approval_status:'pending'},{approved_revision:1},{type:'html'},{schedule_end:new Date(now).toISOString()}])assert.equal(adPublicProjection({...c,...patch},now),null);
});
test('normal and fee-bearing DUC quotes allow only their exact three reviewed instructions',()=>{
 for(const fee of [false,true]){const{q,tx,config}=fixture(fee);assert.equal(validateAdPurchaseQuote(q,{buyer:q.buyer,config,now}).transaction.instructions.length,3);tx.sign(buyer);assert.equal(validateSignedAdPurchase(tx,q),tx);assert.equal(decodeSignedAdPayment(q,tx.serialize().toString('base64')).signature,bs58.encode(tx.signature));}
});
test('quote validation rejects changed vault, mint, amount, extra instruction, expiry and foreign signer',()=>{
 const{q,config}=fixture();for(const patch of [{vault:Keypair.generate().publicKey.toBase58()},{mint:Keypair.generate().publicKey.toBase58()},{gross_raw:'99000000'},{amount_duc:'0'},{expires_at:new Date(now).toISOString()}])assert.throws(()=>validateAdPurchaseQuote({...q,...patch},{buyer:q.buyer,config,now}));
 const altered=Transaction.from(Buffer.from(q.transaction,'base64'));altered.add(SystemProgram.transfer({fromPubkey:buyer.publicKey,toPubkey:vault.publicKey,lamports:1}));assert.throws(()=>validateAdPurchaseQuote({...q,transaction:altered.serialize({requireAllSignatures:false}).toString('base64')},{buyer:q.buyer,config,now}));altered.sign(buyer);assert.throws(()=>validateSignedAdPurchase(altered,q));
 const other=fixture();other.q.id='44444444-4444-4444-8444-444444444444';other.tx.sign(buyer);assert.throws(()=>decodeSignedAdPayment(other.q,other.tx.serialize().toString('base64')));
});
function receipt(q,{mint=q.mint,owner=q.vault,units=q.net_raw,err=null,message=q.message}={}){return {meta:{err,preTokenBalances:[],postTokenBalances:[{accountIndex:1,mint,owner,uiTokenAmount:{amount:units}}]},transaction:{message:{serialize:()=>Buffer.from(message,'base64')}}};}
test('on-chain confirmation rejects underpayment, wrong mint/recipient/message and failed execution',()=>{
 const{q}=fixture(true);assert.equal(adReceiptMatches(q,receipt(q)),true);
 for(const change of [{units:'1'},{mint:'other'},{owner:buyer.publicKey.toBase58()},{err:{failed:true}},{message:Buffer.from('other').toString('base64')}])assert.equal(adReceiptMatches(q,receipt(q,change)),false);
});
test('signed-payment status needs finality and never broadcasts or clears uncertain history',async()=>{
 const{q}=fixture();q.signature='signature';let broadcasts=0;
 const rpc={getTransaction:async()=>receipt(q),sendRawTransaction:async()=>broadcasts++};assert.equal((await inspectAdPayment(q,rpc)).state,'paid');assert.equal(broadcasts,0);
 assert.equal((await inspectAdPayment(q,{getTransaction:async()=>{throw Error('network');}})).state,'unknown');
 const absent={getTransaction:async()=>null,getSignatureStatuses:async()=>({value:[null]}),getBlockHeight:async()=>501};assert.equal((await inspectAdPayment(q,absent)).state,'expired');
 assert.equal((await inspectAdPayment(q,{...absent,getBlockHeight:async()=>500})).state,'pending');
 assert.equal((await inspectAdPayment(q,{...absent,getSignatureStatuses:async()=>({value:[{err:{fail:true},confirmationStatus:'confirmed'}]})})).state,'pending');
 assert.equal((await inspectAdPayment(q,{...absent,getSignatureStatuses:async()=>({value:[{err:{fail:true},confirmationStatus:'finalized'}]})})).state,'failed');
});
test('lost submit recovers by exact memo/message in buyer history; incomplete history fails closed',async()=>{
 const{q}=fixture();const entry={signature:'found',blockTime:now/1000};
 assert.deepEqual(await inspectAdPayment(q,{getSignaturesForAddress:async()=>[entry],getTransaction:async()=>receipt(q)}),{state:'paid',signature:'found'});
 assert.equal((await inspectAdPayment(q,{getSignaturesForAddress:async()=>[entry],getTransaction:async()=>null,getBlockHeight:async()=>900})).state,'unknown');
 assert.equal((await inspectAdPayment(q,{getSignaturesForAddress:async()=>[],getBlockHeight:async()=>501})).state,'expired');
});
test('token transfer-fee gross amount covers the configured net budget',()=>{assert.equal(grossAdPayment(100n,null),100n);assert.equal(grossAdPayment(100n,{transferFeeBasisPoints:100,maximumFee:1000n}),102n);});
test('missing validity, wrong network, undefined receipts and malformed status cannot expire payments',async()=>{
 const{q}=fixture();q.signature='signature';const absent={getTransaction:async()=>null,getSignatureStatuses:async()=>({value:[null]})};
 for(const patch of [{lastValidBlockHeight:undefined},{lastValidBlockHeight:NaN},{lastValidBlockHeight:0}])assert.equal((await inspectAdPayment({...q,...patch},absent)).state,'unknown');
 for(const rpc of [{...absent,getGenesisHash:async()=>'devnet'},{...absent,getTransaction:async()=>undefined},{...absent,getSignatureStatuses:async()=>({value:[undefined]})},{...absent,getSignatureStatuses:async()=>({value:[{}]})}])assert.equal((await inspectAdPayment(q,rpc)).state,'unknown');
});
test('unique reference scan is bounded and reads finality before history',async()=>{
 const{q}=fixture();const calls=[];const rpc={getBlockHeight:async()=>{calls.push('height');return 501;},getSignaturesForAddress:async key=>{assert.equal(key.toBase58(),q.reference);calls.push('history');return [];}};
 assert.equal((await inspectAdPayment(q,rpc)).state,'expired');assert.deepEqual(calls,['height','history','history']);
 assert.equal((await inspectAdPayment(q,{getSignaturesForAddress:async()=>Array.from({length:9},(_,i)=>({signature:String(i)})),getTransaction:()=>{throw Error('Must not start unbounded lookups');}})).state,'unknown');
 const{tx}=fixture();assert.equal(tx.instructions[2].keys.length,0,'Memo has no unsigned reference account');assert.equal(tx.instructions[1].keys.at(-1).isSigner,false);assert.equal(tx.instructions[1].keys.at(-1).isWritable,false);
});


test('Dispenser is a distinct unpriced placement and never extends existing paid placement terms',()=>{
 const legacyRates=AD_PLACEMENTS.filter(p=>p.id!=='duc_dispenser').map(p=>({...p,enabled:true,usd_price:'12.50',duration_days:14}));
 const rates=adRates(legacyRates),dispenser=rates.find(p=>p.id==='duc_dispenser');
 assert.equal(dispenser.enabled,false);assert.equal(dispenser.usd_price,'');assert.equal(dispenser.duration_days,30);
 assert.ok(rates.filter(p=>p.id!=='duc_dispenser').every(p=>p.enabled&&p.usd_price==='12.50'&&p.duration_days===14));
 assert.doesNotThrow(()=>validateAdRates(rates));
 assert.throws(()=>validateAdRates(rates.map(p=>p.id==='duc_dispenser'?{...p,enabled:true}:p)),/positive USD price/);
 const creative=adCreative({title:'Dispenser offer',placement:'duc_dispenser',media_id:'33333333-3333-4333-8333-333333333333'});
 assert.deepEqual(creative.placements,[{placement:'duc_dispenser',media_id:'33333333-3333-4333-8333-333333333333'}]);
 const paid={id:'existing',title:'Paid ad',placement:'home',type:'image',content_url:'/api/uploads/media',status:'approved',payment_status:'paid',approval_status:'approved',revision:2,approved_revision:2,schedule_start:new Date(now-1000).toISOString(),schedule_end:new Date(now+1000).toISOString()};
 assert.equal(adPublicProjection(paid,now,'duc_dispenser'),null);
 const placed={...paid,placement:'duc_dispenser'};
 assert.equal(adPublicProjection(placed,now,'duc_dispenser').target_location,'duc_dispenser');
 for(const patch of [{payment_status:'unpaid'},{approval_status:'pending'},{approved_revision:1}])assert.equal(adPublicProjection({...placed,...patch},now,'duc_dispenser'),null);
});
