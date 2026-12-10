import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import {adPendingKey,createAdPending,saveAdPending,readAdPending,checkedAdPending,canEditAdCampaign,hasAdPlacementPrice,assertAdCampaignTerms} from '../../src/lib/adCampaignState.js';

function fixture(){
 const payer=Keypair.generate(),recipient=Keypair.generate();
 const tx=new Transaction({feePayer:payer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()});
 tx.add(SystemProgram.transfer({fromPubkey:payer.publicKey,toPubkey:recipient.publicKey,lamports:1}));
 const quote={id:'11111111-1111-4111-8111-111111111111',campaign_id:'22222222-2222-4222-8222-222222222222',buyer:payer.publicKey.toBase58(),transaction:tx.serialize({requireAllSignatures:false}).toString('base64'),expires_at:'2026-01-01T00:00:00Z',pin:'must-not-be-persisted'};
 tx.partialSign(payer);
 return {quote,tx,payer,pending:createAdPending(quote,tx,'platform:user-one')};
}
const storage=()=>{const data=new Map();return {getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key),data};};

test('already-approved ad payment survives a reload and expiration for recovery without wallet secrets',()=>{
 const {pending}=fixture(),store=storage();saveAdPending(store,pending);
 const recovered=readAdPending(store,'platform:user-one');
 assert.equal(recovered.signature,pending.signature);assert.equal(recovered.quote.expires_at,'2026-01-01T00:00:00Z');
 assert.equal(recovered.quote.pin,undefined);assert.equal(store.getItem(adPendingKey('platform:user-one')).includes('must-not-be-persisted'),false);
});
test('pending ad payments cannot leak across account namespaces',()=>{
 const {pending}=fixture(),store=storage();saveAdPending(store,pending);
 assert.equal(readAdPending(store,'customer:user-one'),null);assert.equal(readAdPending(store,'platform:user-two'),null);
 assert.equal(checkedAdPending(pending,'platform:user-two'),null);
});
test('tampered message, signature, campaign or buyer is rejected during recovery',()=>{
 const {pending}=fixture();
 for(const changed of [{signature:'invalid'},{buyer:Keypair.generate().publicKey.toBase58()},{campaignId:'another-campaign'},{quoteId:'another-quote'}])assert.equal(checkedAdPending({...pending,...changed},pending.ownerKey),null);
 const unsigned=Transaction.from(Buffer.from(pending.transaction,'base64'));unsigned.signatures[0].signature=null;
 assert.equal(checkedAdPending({...pending,transaction:unsigned.serialize({requireAllSignatures:false}).toString('base64')},pending.ownerKey),null);
});
test('a storage failure prevents the caller from submitting and malformed state stays blocked',()=>{
 const {pending}=fixture();assert.throws(()=>saveAdPending({setItem(){throw Error('storage unavailable');}},pending),/storage unavailable/);
 const store=storage();store.setItem(adPendingKey(pending.ownerKey),'{broken');assert.throws(()=>readAdPending(store,pending.ownerKey),/could not be verified/);
});
test('campaign editing is limited to unpaid drafts or admin-requested revisions',()=>{
 assert.equal(canEditAdCampaign({status:'draft'}),true);assert.equal(canEditAdCampaign({status:'changes_requested'}),true);
 for(const status of ['prepared','submitted','pending_review','approved','paused'])assert.equal(canEditAdCampaign({status}),false);
});
test('unset or zero ad rates are never displayed as a free purchase',()=>{
 for(const usd_price of [undefined,null,'',0,'0','-1','no price',Infinity])assert.equal(hasAdPlacementPrice({usd_price}),false);
 assert.equal(hasAdPlacementPrice({usd_price:'25.00'}),true);
});
test('resumed payment must match the campaign, revision, placement, duration and reviewed amounts',()=>{
 const campaign={id:'campaign',active_quote_id:'quote',status:'prepared',payment_status:'unpaid',placement:'wallet',duration_days:30,revision:2,usd_amount:'25.00',amount_duc:'123.000001'};
 const quote={campaign_id:campaign.id,id:campaign.active_quote_id,placement:campaign.placement,duration_days:campaign.duration_days,revision:campaign.revision,usd_amount:campaign.usd_amount,amount_duc:campaign.amount_duc};
 assert.doesNotThrow(()=>assertAdCampaignTerms(quote,campaign));
 for(const change of [{campaign_id:'other'},{id:'other'},{placement:'home'},{duration_days:7},{revision:1},{usd_amount:'20.00'},{amount_duc:'122'}])assert.throws(()=>assertAdCampaignTerms({...quote,...change},campaign),/does not match/);
 for(const change of [{status:'submitted'},{payment_status:'paid'}])assert.throws(()=>assertAdCampaignTerms(quote,{...campaign,...change}),/does not match/);
});
