import {Connection, PublicKey} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID, unpackAccount} from '@solana/spl-token';
import pool from './db.js';
import {parse, fail} from './workflow-store.js';
import {activePurchase, CHIP_FEATURES, builderChipFeatureKey, validChipPurchaseFeatures, matchesBuilderChipPurchase, isBuilderChipReviewed} from '../shared/chip-policy.js';
import {includedChipEntitlements} from '../shared/included-chips.js';
import {reviewedChipApp,chipAppMatchesSubmission} from '../shared/chip-app-policy.js';
import {loadOwnedChipPackage} from './chip-package-service.js';

const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const cache = new Map(), pending = new Map();
const CACHE_MS = 15000, MAX_CACHE = 1000;
let rpc;
function connection() {
 return rpc ||= new Connection(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {commitment:'finalized', fetch:async(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(10000)})});
}
export const chipFeatureKey = id => ({online_ordering:'online_orders',external_terminals:'non_integrated_terminal',ai_website_generator:'ai_website'})[id] || id;
export function merchantFeatureScope(req) {
 const profile=parse(req.user?.profile),mid=req.merchantContext?.merchant_id || req.user?.merchant_id || profile.merchant_id || profile.merchantId;
 const roles=['merchant_owner','merchant_admin','merchant_manager','staff','employee','cashier','manager','kitchen'];
 if(!req.user || !roles.includes(req.user.role) || typeof mid!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(mid))throw fail(403,'Merchant account required');
 return mid;
}
export async function ownedChipMints(wallet,{rpcClient,now=Date.now()}={}) {
 const key=String(wallet);new PublicKey(key);
 const previous=cache.get(key);if(!rpcClient && previous && previous.until>now)return previous.mints;
 if(!rpcClient && pending.has(key))return pending.get(key);
 const work=(async()=>{
  const c=rpcClient||connection();
  if(await c.getGenesisHash()!==MAINNET)throw Error('Chip ownership requires mainnet');
  const accounts=await c.getTokenAccountsByOwner(new PublicKey(key),{programId:TOKEN_PROGRAM_ID},'finalized');
  if(!Array.isArray(accounts?.value)||accounts.value.length>10000)throw Error('NFT ownership unavailable');
  const amounts=new Map();
  for(const a of accounts.value){const token=unpackAccount(a.pubkey,a.account,TOKEN_PROGRAM_ID);if(!token.owner.equals(new PublicKey(key)))throw Error('Wallet ownership mismatch');amounts.set(token.mint.toBase58(),(amounts.get(token.mint.toBase58())||0n)+token.amount);}
  const mints=new Set([...amounts].filter(([,amount])=>amount===1n).map(([mint])=>mint));
  if(!rpcClient){if(cache.size>=MAX_CACHE)cache.delete(cache.keys().next().value);cache.set(key,{mints,until:Date.now()+CACHE_MS});}
  return mints;
 })();
 if(!rpcClient)pending.set(key,work);
 try{return await work;}finally{if(!rpcClient)pending.delete(key);}
}
export function chipLicenseState(q,installs,revocations=[],now=Date.now()) {
 if(q.status!=='active')return ['prepared','submitted'].includes(q.status)?'pending':q.status==='expired'?'expired':'inactive';
 if(!activePurchase(q,now))return 'expired';
 if(!q.signature||!q.mint||!q.wallet||!validChipPurchaseFeatures(q))return 'unverified';
 const revoked=revocations.some(e=>e.status==='revoked'&&(e.chip_id===q.chip_id||q.features.includes(chipFeatureKey(e.chip_id))));
 if(revoked)return 'revoked';
 const matches=installs.filter(i=>i.merchant_id===q.merchant_id&&i.chip_id===q.chip_id&&i.source==='verified_chip_nft');
 if(matches.length!==1)return 'unverified';
 const i=matches[0];
 if(i.purchase_id!==q.id)return 'superseded';
 if(i.is_active!==true)return 'disabled';
 if(i.expires_at && (!Number.isFinite(Date.parse(i.expires_at))||Date.parse(i.expires_at)<=now))return 'expired';
 return 'verify_ownership';
}
export async function projectChipLicenses(merchant,purchases,installs,revocations=[],{ownership=ownedChipMints,now=Date.now(),includedChips=[],builderChips=[]}={}) {
 const base=Array.isArray(merchant.features_enabled)?merchant.features_enabled.filter(f=>CHIP_FEATURES.has(f)):['pos'];
 const features=new Set(base),items=[],extensions=[];const owners=new Map();
 // Sequential wallet lookup bounds RPC concurrency; repeated NFTs share one lookup.
 for(const q of purchases){
  if(q.merchant_id!==merchant.id)continue;
  let state=chipLicenseState(q,installs,revocations,now),owned=false;
  const extension=q.activation_type==='builder_extension';
  if(extension&&['verify_ownership','disabled'].includes(state)){
   const catalog=builderChips.filter(chip=>chip.id===q.chip_id);
   if(catalog.length!==1||!matchesBuilderChipPurchase(q,catalog[0]))state='unverified';
   else if(catalog[0].is_active!==true||String(catalog[0].status).toUpperCase()!=='PUBLISHED')state='revoked';
  }
  if(state==='verify_ownership'||state==='disabled'){
   try{if(!owners.has(q.wallet))owners.set(q.wallet,await ownership(q.wallet));owned=owners.get(q.wallet).has(q.mint);if(!owned)state='not_owned';else if(state==='verify_ownership')state='active';}
   catch{state='ownership_unavailable';}
  }
  if(state==='active'){
   if(extension)extensions.push({chip_id:q.chip_id,feature_key:builderChipFeatureKey(q.chip_id),builder_id:q.builder_id,submission_id:q.submission_id,purchase_id:q.id});
   else for(const f of q.features)features.add(f);
  }
  items.push({id:q.id,chip_id:q.chip_id,name:q.name||q.chip_id,image:q.image||null,mint:q.mint||null,wallet:q.wallet,features:extension?[]:Array.isArray(q.features)?q.features:[],status:q.status,activation_status:state,ownership_verified:owned,ends_at:q.ends_at||null,created_at:q.created_at||null,signature:q.signature||null,recurring:q.recurring===true,...(extension?{activation_type:'builder_extension',extension_key:builderChipFeatureKey(q.chip_id),builder_id:q.builder_id,submission_id:q.submission_id}:{})});
 }
 for(const item of includedChipEntitlements(merchant,includedChips,revocations,now)){
  if(item.activation_status==='active')for(const feature of item.features)features.add(feature);
  items.push(item);
 }
 return {features:[...features],extensions,items,ownership_cache_seconds:CACHE_MS/1000};
}
export async function loadIncludedChips(db=pool) {
 const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.billing_type'))='INCLUDED'",[]);
 return rows.map(row=>({...parse(row.record_json),id:row.id}));
}
export async function loadBuilderChips(db=pool,chipIds=[],{requireRuntime=false,packageReader=loadOwnedChipPackage}={}) {
 const ids=[...new Set(chipIds.filter(id=>builderChipFeatureKey(id)))],items=[];
 for(let offset=0;offset<ids.length;offset+=100){
  const batch=ids.slice(offset,offset+100);
  const [rows]=await db.query(`SELECT c.id,c.record_json,b.id AS builder_record_id,b.record_json AS builder_record,s.id AS submission_record_id,s.record_json AS submission_record
   FROM entity_records c
   LEFT JOIN entity_records b ON b.entity_name='Builder' AND b.id=JSON_UNQUOTE(JSON_EXTRACT(c.record_json,'$.builder_id'))
   LEFT JOIN entity_records s ON s.entity_name='ChipSubmission' AND s.id=JSON_UNQUOTE(JSON_EXTRACT(c.record_json,'$.submission_id'))
   WHERE c.entity_name='Chip' AND c.id IN (${batch.map(()=>'?').join(',')})`,batch);
  for(const row of rows){
   const chip={...parse(row.record_json),id:row.id},builder={...parse(row.builder_record),id:row.builder_record_id},submission={...parse(row.submission_record),id:row.submission_record_id};
   const app=requireRuntime?reviewedChipApp(chip):null;
   if(!isBuilderChipReviewed(chip,builder,submission))continue;
   if(requireRuntime){
    if(!app||!chipAppMatchesSubmission(app,submission))continue;
    if(app.type==='platform'){
     try{const bundle=await packageReader(db,app.package_id,{builderId:chip.builder_id});if(bundle.sha256!==app.sha256||bundle.launch_url!==app.url)continue;}
     catch(error){if([400,403,404,409].includes(error.status))continue;throw error;}
    }
   }
   items.push(chip);
  }
 }
 return items;
}
export async function merchantChipAccess(merchantId,{db=pool,ownership,now=Date.now()}={}) {
 const [[row]]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=?",[merchantId]);
 const merchant=row?{...parse(row.record_json),id:merchantId}:null;
 if(!merchant||merchant.status!=='active')throw fail(403,'Active merchant required');
 let purchases=[];
 try{const [rows]=await db.query('SELECT record_json FROM chip_purchase_orders WHERE merchant_id=? ORDER BY created_at DESC',[merchantId]);purchases=rows.map(r=>parse(r.record_json));}catch(e){if(e.code!=='ER_NO_SUCH_TABLE')throw e;}
 const [rows]=await db.query("SELECT entity_name,record_json FROM entity_records WHERE entity_name IN ('MotherboardInstall','ChipEntitlement') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?",[merchantId]);
 const installs=rows.filter(r=>r.entity_name==='MotherboardInstall').map(r=>parse(r.record_json));
 const revocations=rows.filter(r=>r.entity_name==='ChipEntitlement').map(r=>parse(r.record_json));
 if(merchant.is_demo===true)return {features:[...CHIP_FEATURES],extensions:[],items:[],demo:true,ownership_cache_seconds:CACHE_MS/1000};
 const includedChips=await loadIncludedChips(db);
 const builderChips=await loadBuilderChips(db,purchases.filter(q=>q.activation_type==='builder_extension').map(q=>q.chip_id));
 return projectChipLicenses(merchant,purchases,installs,revocations,{ownership,now,includedChips,builderChips});
}
