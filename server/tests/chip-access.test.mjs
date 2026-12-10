import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey} from '@solana/web3.js';
import {AccountLayout,TOKEN_PROGRAM_ID} from '@solana/spl-token';
import pool from '../db.js';
import {chipLicenseState,projectChipLicenses,merchantFeatureScope,ownedChipMints,merchantChipAccess} from '../chip-access.js';
import {activePurchase} from '../../shared/chip-policy.js';
after(()=>pool.end());
const now=Date.parse('2026-12-02T12:00:00Z');
const merchant={id:'m1',status:'active',features_enabled:['pos']};
const purchase={id:'p1',merchant_id:'m1',chip_id:'display-chip',status:'active',wallet:'11111111111111111111111111111111',mint:'So11111111111111111111111111111111111111112',signature:'verified',features:['kitchen_display'],created_at:'2026-12-01',name:'Kitchen Display'};
const install={id:'install',merchant_id:'m1',chip_id:'display-chip',purchase_id:'p1',source:'verified_chip_nft',is_active:true};
const owned=async()=>new Set([purchase.mint]);
test('issued and currently owned Chip activates only its merchant features',async()=>{
 const r=await projectChipLicenses(merchant,[purchase],[install],[],{ownership:owned,now});assert.deepEqual(r.features,['pos','kitchen_display']);assert.equal(r.items[0].activation_status,'active');assert.equal(r.items[0].ownership_verified,true);
 const cross=await projectChipLicenses({...merchant,id:'m2'},[purchase],[install],[],{ownership:owned,now});assert.deepEqual(cross.features,['pos']);assert.equal(cross.items.length,0);
});
test('unrecorded NFT, forged install, unsigned purchase, pending payment and revoked license do not activate',async()=>{
 for(const [q,installs,revoked] of [[{...purchase,signature:null},[install],[]],[{...purchase,status:'submitted'},[install],[]],[purchase,[{...install,source:'browser'}],[]],[purchase,[{...install,merchant_id:'m2'}],[]],[purchase,[install,install],[]],[purchase,[install],[{chip_id:'display-chip',status:'revoked'}]]]){
  const r=await projectChipLicenses(merchant,[q],installs,revoked,{ownership:owned,now});assert.deepEqual(r.features,['pos']);assert.notEqual(r.items[0].activation_status,'active');
 }
 assert.deepEqual((await projectChipLicenses(merchant,[],[install],[],{ownership:owned,now})).features,['pos']);
});
test('expired, malformed or missing recurring end dates fail closed even while NFT remains',()=>{
 for(const ends_at of ['2020-01-01','invalid',null]){const q={...purchase,recurring:true,ends_at};assert.equal(activePurchase(q,now),false);assert.equal(chipLicenseState(q,[install],[],now),'expired');}
 assert.equal(chipLicenseState({...purchase,recurring:true,ends_at:'2027-01-01'},[install],[],now),'verify_ownership');
});
test('transferred or burned NFT and RPC outage never retain an active feature',async()=>{
 const lost=await projectChipLicenses(merchant,[purchase],[install],[],{ownership:async()=>new Set(),now});assert.equal(lost.items[0].activation_status,'not_owned');assert.deepEqual(lost.features,['pos']);
 const offline=await projectChipLicenses(merchant,[purchase],[install],[],{ownership:async()=>{throw Error('RPC offline');},now});assert.equal(offline.items[0].activation_status,'ownership_unavailable');assert.deepEqual(offline.features,['pos']);
});
test('disabled owned license grants no features; renewal supersedes old installation',async()=>{
 const r=await projectChipLicenses(merchant,[purchase],[{...install,is_active:false}],[],{ownership:owned,now});assert.equal(r.items[0].activation_status,'disabled');assert.equal(r.items[0].ownership_verified,true);assert.deepEqual(r.features,['pos']);
 assert.equal(chipLicenseState(purchase,[{...install,purchase_id:'new-renewal'}],[],now),'superseded');
});
test('merchant scope comes from authenticated context, never query or body',()=>{
 assert.equal(merchantFeatureScope({user:{role:'staff',profile:JSON.stringify({merchant_id:'m1'})},query:{merchant_id:'m2'},body:{merchant_id:'m2'}}),'m1');
 for(const role of ['customer','builder','ambassador','super_admin'])assert.throws(()=>merchantFeatureScope({user:{role,merchant_id:'m1'}}),{status:403});
 assert.throws(()=>merchantFeatureScope({user:{role:'merchant_owner',merchant_id:'../bad'}}),{status:403});
});
test('owner holdings use finalized mainnet and exact token mint, including non-ATA accounts',async()=>{
 const owner=new PublicKey(purchase.wallet),mint=new PublicKey(purchase.mint),data=Buffer.alloc(AccountLayout.span);
 AccountLayout.encode({mint,owner,amount:1n,delegateOption:0,delegate:PublicKey.default,state:1,isNativeOption:0,isNative:0n,delegatedAmount:0n,closeAuthorityOption:0,closeAuthority:PublicKey.default},data);
 const c={getGenesisHash:async()=> '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getTokenAccountsByOwner:async(o,filter,commitment)=>{assert.equal(o.toBase58(),purchase.wallet);assert.equal(filter.programId.toBase58(),TOKEN_PROGRAM_ID.toBase58());assert.equal(commitment,'finalized');return {value:[{pubkey:mint,account:{data,owner:TOKEN_PROGRAM_ID,lamports:1,executable:false}}]};}};
 assert.equal((await ownedChipMints(purchase.wallet,{rpcClient:c})).has(purchase.mint),true);
 await assert.rejects(ownedChipMints(purchase.wallet,{rpcClient:{...c,getGenesisHash:async()=> 'devnet'}}),/mainnet/);
});
test('dedicated feature reader scopes its queries and preserves explicit administrator base grants',async()=>{
 const db={query:async(sql,args)=>{if(sql.includes("entity_name='Chip'")){assert.deepEqual(args,[]);return [[]];}assert.equal(args[0],'m1');if(sql.includes("entity_name='Merchant'"))return [[{record_json:{...merchant,features_enabled:['pos','reports']}}]];return [[]];}};
 assert.deepEqual((await merchantChipAccess('m1',{db,ownership:owned,now})).features,['pos','reports']);
 await assert.rejects(merchantChipAccess('m1',{db:{query:async()=>[[]]},ownership:owned,now}),{status:403});
});
