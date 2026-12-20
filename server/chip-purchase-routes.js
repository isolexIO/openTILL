import {accrueChipCommission} from './chip-commissions.js';
import {Router} from 'express';import crypto from 'node:crypto';import bs58 from 'bs58';
import {getDUCMarketPrice} from './duc-market-price.js';
import {assertDUCQuoteSubmission} from './duc-quote-policy.js';
import pool from './db.js';import {requireAuth} from './auth.js';
import {merchantFeatureScope,merchantChipAccess,loadBuilderChips} from './chip-access.js';
import {get,list,put,transaction,audit,parse,route,throttle,fail} from './workflow-store.js';
import {requireCommerceChipEligibility} from './moonpay-commerce-config.js';
import {commerceChipId,merchantOwner,chipTerms,activePurchase,chipPeriodEnd,assertChipPurchaseAllowed,assertChipMerchantEligibility,builderChipFeatureKey,matchesBuilderChipPurchase} from '../shared/chip-policy.js';
import {chipRPC,buildChipTransaction,signedChipTransaction,chipReceiptMatches} from './chip-chain.js';
const router=Router();let schema;
router.use('/api/merchant/chip-purchases',(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
export function ensureChipSchema(){return schema||=(pool.query(`CREATE TABLE IF NOT EXISTS chip_purchase_orders (id VARCHAR(64) PRIMARY KEY,merchant_id VARCHAR(100) NOT NULL,chip_id VARCHAR(100) NOT NULL,status VARCHAR(24) NOT NULL,record_json JSON NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX merchant_chip(merchant_id,chip_id),INDEX order_status(status))`).catch(e=>{schema=null;throw e;}));}
async function orders(db,mid){await ensureChipSchema();const[rows]=await db.query('SELECT record_json FROM chip_purchase_orders WHERE merchant_id=? ORDER BY created_at DESC',[mid]);return rows.map(r=>parse(r.record_json));}
async function save(db,q,insert=false){await db.query(insert?'INSERT INTO chip_purchase_orders (id,merchant_id,chip_id,status,record_json) VALUES (?,?,?,?,?)':'UPDATE chip_purchase_orders SET merchant_id=?,chip_id=?,status=?,record_json=? WHERE id=?',insert?[q.id,q.merchant_id,q.chip_id,q.status,JSON.stringify(q)]:[q.merchant_id,q.chip_id,q.status,JSON.stringify(q),q.id]);}
async function merchant(db,req,lock=false){const id=merchantOwner(req),m=await get(db,'Merchant',id,lock);if(!m||m.is_demo||m.status!=='active')throw fail(403,'An active live merchant is required');return m;}
async function assertReviewedBuilderChip(db,chip,purchase=null){
 if(chip?.activation_type!=='builder_extension'&&chip?.source!=='builder_submission'&&purchase?.activation_type!=='builder_extension'&&purchase?.source!=='builder_submission')return;
 const approved=chip?.id?(await loadBuilderChips(db,[chip.id],{requireRuntime:true})).find(item=>item.id===chip.id):null;
 if(!approved||(purchase&&!matchesBuilderChipPurchase(purchase,approved)))throw fail(409,'Builder Chip review or builder account is not active. Contact support before minting or renewing.');
}
function view(q){return {id:q.id,payment_provider:q.payment_provider,site_paid:!!q.site_signature,chip_id:q.chip_id,status:q.status,wallet:q.wallet,mint:q.mint,price:q.price,usd_amount:q.usd_amount??null,pricing_currency:q.pricing_currency||null,usd_per_duc:q.market?.usd_per_duc||null,rate_source:q.market?.source||null,quoted_at:q.created_at||q.market?.quote_issued_at||q.market?.observed_at||null,rate_observed_at:q.market?.observed_at||null,rate_last_trade_at:q.market?.last_trade_at||null,rate_status:q.market?.price_status||null,expires_at:q.quote_expires_at||q.market?.expires_at||null,recurring:q.recurring,interval:q.interval,ends_at:q.ends_at||null,signature:q.signature||null,transaction:q.status==='prepared'?q.transaction:undefined,network_fee_lamports:q.network_fee_lamports,gross_units:q.gross_units,decimals:q.decimals,renewal:q.renewal,last_height:q.last_height,...(q.activation_type==='builder_extension'?{activation_type:'builder_extension',extension_key:builderChipFeatureKey(q.chip_id),builder_id:q.builder_id,submission_id:q.submission_id}:{})};}

// Reuse the same offer, eligibility, renewal, and supply rules for both payment methods.
async function chipOffer(db,req,m,existing,chip,chipId,wallet,current,site=false){
  let terms;try{terms=chipTerms(chip);}catch(e){throw fail(409,e.message);}
  if(current)await assertReviewedBuilderChip(db,chip,current);
  if(current&&current.wallet!==wallet)throw fail(409,'Renew with the SMPF wallet holding the existing Chip NFT');
  if(current&&Date.parse(current.ends_at)>Date.now()+7*86400000)throw fail(409,'This subscription is active. Renewal opens seven days before expiry');
  if(!current){const[reserved]=await db.query("SELECT record_json FROM chip_purchase_orders WHERE chip_id=? AND status IN ('prepared','submitted','active','site_pending','site_paid')",[chipId]);const firsts=reserved.map(r=>parse(r.record_json)).filter(q=>!q.renewal);if(chip.total_supply&&firsts.length>=Number(chip.total_supply))throw fail(409,'Chip supply is reserved or sold out');if(chip.max_per_wallet&&firsts.filter(q=>q.wallet===wallet).length>=Number(chip.max_per_wallet))throw fail(409,'This wallet has reached the Chip limit');}
  const q={id:crypto.randomUUID(),merchant_id:m.id,user_id:req.user.id,chip_id:chipId,wallet,status:'prepared',name:String(chip.name),description:String(chip.short_description||chip.name),image:'https://main.opentill.io'+(/^\/chips\/[a-z0-9_-]+\.svg$/.test(chip.image_url)?chip.image_url:'/duc-token.png'),...terms,market:!site&&Number(terms.usd_amount)>0?await getDUCMarketPrice():null,renewal:Boolean(current),mint:current?.mint,previous_end:current?.ends_at,created_at:new Date().toISOString(),quote_expires_at:new Date(Date.now()+90000).toISOString()};
  return q;
}
export const siteChip={
 ensure:ensureChipSchema,
 async locate(db,req){
   const m=await merchant(db,req,true),id=String(req.body.chip_id||'');
   if(!id||id.length>100)throw fail(400,'Choose a Chip.');
   const existing=(await orders(db,m.id)).filter(q=>q.chip_id===id);
   const current=existing.find(q=>q.status!=='active'&&q.site_attempt_id&&['site_pending','site_paid','prepared','submitted'].includes(q.status));
   if(current&&current.user_id!==req.user.id)throw fail(403,'Use the account that started this purchase.');
   return {id,m,owner:m.id,existing,attempt:current?.site_attempt_id};
 },
 async reserve(db,req,{m,id:chipId,existing},a){
   const wallet=String(req.body.wallet||'');
   const chip=await get(db,'Chip',chipId,true);
   assertChipPurchaseAllowed(chip);assertChipMerchantEligibility(chip,m);await assertReviewedBuilderChip(db,chip);
   if(chipId===commerceChipId)await requireCommerceChipEligibility(db,m);
   if(existing.some(q=>['prepared','submitted'].includes(q.status)))throw fail(409,'Check your existing Chip transaction first.');
   const current=existing.find(q=>q.status==='active');
   if(current&&!current.recurring)throw fail(409,'This Chip is already activated.');
   const {PublicKey}=await import('@solana/web3.js');
   try{if(!PublicKey.isOnCurve(new PublicKey(wallet).toBytes()))throw Error();}catch{throw fail(400,'Choose a valid SMPF wallet.');}
   const q=await chipOffer(db,req,m,existing,chip,chipId,wallet,current,true);
   // Check ownership on renewal and simulate the independent NFT transaction before charging.
   await buildChipTransaction({...q,usd_amount:'0'},null,chipRPC());
   Object.assign(q,{status:'site_pending',site_attempt_id:a.id,payment_provider:a.provider||'moonpay_site',quote_expires_at:null});
   await save(db,q,true);
   return {amount:q.usd_amount,wallet,order:q.id};
 },
 async finish(db,req,a,r){
   await get(db,'Merchant',a.owner,true);
   const q=(await orders(db,a.owner)).find(q=>q.id===a.terms.order);
   if(q?.status!=='site_pending'||q.payment_provider!==(a.provider||'moonpay_site')||q.site_attempt_id!==a.id||q.chip_id!==a.target_id||q.wallet!==a.terms.wallet||
       q.usd_amount!==a.terms.amount||q.user_id!==a.user_id)throw fail(409,'Chip purchase changed.');
   q.status=r.status==='paid'?'site_paid':'expired';
   if(r.status==='paid')q.site_signature=r.signature;
   await save(db,q);
 }
};
async function preparePaidMint(db,req,q,chip,c,wallet){
 if(q.user_id!==req.user.id||wallet!==q.wallet||!q.site_signature)throw fail(409,'Use the original SMPF wallet for this paid Chip.');
 if(q.payment_provider==='stripe_site'){
   const [[paid]]=await db.query("SELECT id FROM site_commerce_attempts WHERE id=? AND signature=? AND state='paid' AND charge_id IS NULL FOR UPDATE",[q.site_attempt_id,q.site_signature]);
   if(!paid||!/^stripe:pi_[A-Za-z0-9]{8,72}$/.test(q.site_signature))throw fail(409,'The Stripe receipt needs reconciliation.');
 }else{
   const receipt=await get(db,'SolanaPaymentReceipt',q.site_signature,true);
   if(receipt?.provider!=='moonpay_site'||receipt.kind!=='chip'||receipt.reference!==q.site_attempt_id)throw fail(409,'The site payment needs reconciliation.');
 }
 await assertReviewedBuilderChip(db,chip,q);
 const terms=chipTerms(chip);
 if(terms.usd_amount!==q.usd_amount||terms.interval!==q.interval||terms.billing_type!==q.billing_type)throw fail(409,'Chip terms changed. Contact support about your paid purchase.');
 q.quote_expires_at=new Date(Date.now()+90000).toISOString();
 Object.assign(q,await buildChipTransaction({...q,usd_amount:'0',status:'prepared'},null,c),{status:'prepared'});
 await save(db,q);
 return {order:view(q)};
}
function releaseMint(q,status){
 if(!q.site_signature){q.status=status;return;}
 // An expired blockhash never invalidates an already finalized Commerce receipt.
 q.status='site_paid';
 for(const k of ['transaction','message','signature','signed_transaction','last_height','quote_expires_at'])delete q[k];
}

export async function reconcile(db,req,q,c){
 if(!['prepared','submitted'].includes(q.status))return q;
 let signature=q.signature,receipt=null;
 if(signature)receipt=await c.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
 else {const ss=await c.getSignaturesForAddress(new (await import('@solana/web3.js')).PublicKey(q.renewal?q.wallet:q.mint),{limit:1000},'finalized');for(const s of ss){if(s.blockTime&&s.blockTime<Math.floor(Date.parse(q.created_at)/1000)-60)break;const tx=await c.getTransaction(s.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});if(chipReceiptMatches(q,tx)){signature=s.signature;receipt=tx;break;}}if(!receipt&&ss.length===1000)return q;}
 if(receipt){
  if(receipt.meta?.err){releaseMint(q,'failed');await save(db,q);return q;}
  if(!chipReceiptMatches(q,receipt))throw fail(409,'Transaction does not match this Chip purchase; administrator reconciliation required');
  // Lock the merchant before this call. Activation and receipt are committed atomically.
  q.status='active';q.signature=signature;q.activated_at=new Date().toISOString();q.ends_at=q.recurring?chipPeriodEnd(Math.max(Date.now(),Date.parse(q.previous_end)||0),q.interval):null;
  await save(db,q);
  await accrueChipCommission(db,req,q);
  if(!q.renewal){const chip=await get(db,'Chip',q.chip_id,true);if(chip)await put(db,'Chip',{...chip,mints_count:Number(chip.mints_count||0)+1},true);}
  const installId='chip-'+crypto.createHash('sha256').update(q.merchant_id+':'+q.chip_id).digest('hex').slice(0,40),old=await get(db,'MotherboardInstall',installId,true);
  await put(db,'MotherboardInstall',{...old,id:installId,merchant_id:q.merchant_id,owner_type:'merchant',owner_id:q.merchant_id,chip_id:q.chip_id,is_active:true,source:'verified_chip_nft',purchase_id:q.id,expires_at:q.ends_at},!!old);
  await audit(db,req,'chip.purchase.activated','Merchant',q.merchant_id,{purchase_id:q.id,chip_id:q.chip_id,mint:q.mint,signature});return q;
 }
 const finalizedHeight=await c.getBlockHeight('finalized');
 if(finalizedHeight>q.last_height){
  // A missing historical receipt must not be treated as a failed submitted payment.
  if(signature){const statuses=await c.getSignatureStatuses([signature],{searchTransactionHistory:true});const s=statuses.value[0];if(s?.err){releaseMint(q,'failed');await save(db,q);return q;}
   // Only a fresh, expired blockhash plus an absent signature still inside the
   // recent-status cache is conclusive. Older unavailable history remains pending.
   if(!s&&finalizedHeight<=q.last_height+100){releaseMint(q,'expired');await save(db,q);}return q;}
  releaseMint(q,'expired');await save(db,q);
 }else if(q.signed_transaction){try{await c.sendRawTransaction(Buffer.from(q.signed_transaction,'base64'),{skipPreflight:false,maxRetries:2});}catch{/* Retry only these identical signed bytes. */}}return q;
}
router.get('/api/public/chip-nft/:id',throttle(120),route(async req=>{await ensureChipSchema();const[[row]]=await pool.query('SELECT record_json FROM chip_purchase_orders WHERE id=?',[String(req.params.id).slice(0,64)]);if(!row)throw fail(404,'NFT metadata not found');const q=parse(row.record_json);return {name:q.name,symbol:'OTCHIP',description:q.description,image:q.image,external_url:'https://main.opentill.io/ChipDetail?id='+encodeURIComponent(q.chip_id),attributes:[{trait_type:'Feature Chip',value:q.chip_id},{trait_type:'License',value:'Merchant account; subscription terms apply'}],properties:{category:'image',files:[{uri:q.image,type:q.image.endsWith('.svg')?'image/svg+xml':'image/png'}]}};}));
router.get('/api/merchant/chip-purchases',requireAuth,route(async req=>{const m=await merchant(pool,req);return {items:(await orders(pool,m.id)).map(view)};}));
router.get('/api/merchant/chip-purchases/features',requireAuth,throttle(60),route(async req=>{
 const mid=merchantFeatureScope(req);await ensureChipSchema();return merchantChipAccess(mid);
}));
router.post('/api/merchant/chip-purchases/:id/install',requireAuth,throttle(10),route(async req=>transaction(pool,async db=>{
 const m=await merchant(db,req,true),q=(await orders(db,m.id)).find(q=>q.id===req.params.id);
 if(!q)throw fail(404,'Purchase not found');
 if(typeof req.body?.enabled!=='boolean')throw fail(400,'Choose whether this Chip is enabled');
 const access=await merchantChipAccess(m.id,{db}),license=access.items.find(i=>i.id===q.id);
 if(!license||!['active','disabled'].includes(license.activation_status)||!license.ownership_verified)throw fail(403,'A verified, owned and unexpired Chip license is required');
 const installId='chip-'+crypto.createHash('sha256').update(q.merchant_id+':'+q.chip_id).digest('hex').slice(0,40),old=await get(db,'MotherboardInstall',installId,true);
 if(!old||old.purchase_id!==q.id||old.merchant_id!==m.id||old.source!=='verified_chip_nft')throw fail(409,'The current Chip installation changed; reload first');
 await put(db,'MotherboardInstall',{...old,is_active:req.body.enabled,disabled_by_merchant:!req.body.enabled},true);
 await audit(db,req,'chip.installation.updated','Merchant',m.id,{purchase_id:q.id,chip_id:q.chip_id,enabled:req.body.enabled});
 return {success:true,enabled:req.body.enabled};
})));
router.post('/api/merchant/chip-purchases/prepare',requireAuth,throttle(8),route(async req=>{
 await ensureChipSchema();return transaction(pool,async db=>{
  const m=await merchant(db,req,true),chipId=String(req.body?.chip_id||''),wallet=String(req.body?.wallet||'');
  const chip=await get(db,'Chip',chipId,true);assertChipPurchaseAllowed(chip);assertChipMerchantEligibility(chip,m);await assertReviewedBuilderChip(db,chip);
  if(chipId===commerceChipId)await requireCommerceChipEligibility(db,m);
  const {PublicKey}=await import('@solana/web3.js');try{if(!PublicKey.isOnCurve(new PublicKey(wallet).toBytes()))throw Error();}catch{throw fail(400,'Choose a valid SMPF wallet');}
  const c=chipRPC(),existing=(await orders(db,m.id)).filter(q=>q.chip_id===chipId);
  for(const q of existing.filter(q=>['prepared','submitted'].includes(q.status))){const updated=await reconcile(db,req,q,c);if(['prepared','submitted'].includes(updated.status))return {order:view(updated)};}
  const reservedSite=(await orders(db,m.id)).find(q=>q.chip_id===chipId&&['site_pending','site_paid'].includes(q.status));
  if(reservedSite){
    if(reservedSite.status==='site_pending')throw fail(409,'Check your card purchase first.');
    return preparePaidMint(db,req,reservedSite,chip,c,wallet);
  }
  const current=(await orders(db,m.id)).find(q=>q.chip_id===chipId&&q.status==='active');if(current&&!current.recurring)return {order:view(current)};
  const q=await chipOffer(db,req,m,existing,chip,chipId,wallet,current);
  const vault=(await list(db,'DUCVaultSettings')).filter(v=>v.merchant_id==null).sort((a,b)=>String(b.created_date||'').localeCompare(String(a.created_date||'')))[0];
  Object.assign(q,await buildChipTransaction(q,vault,c));await save(db,q,true);await audit(db,req,'chip.purchase.prepared','Merchant',m.id,{purchase_id:q.id,chip_id:chipId,price:q.price});return {order:view(q)};
 });
}));
router.post('/api/merchant/chip-purchases/:id/submit',requireAuth,throttle(10),route(async req=>{
 await ensureChipSchema();const q=await transaction(pool,async db=>{const m=await merchant(db,req,true),q=(await orders(db,m.id)).find(x=>x.id===req.params.id);if(!q)throw fail(404,'Purchase not found');if(q.status!=='prepared')return q;const chip=await get(db,'Chip',q.chip_id,true);assertChipPurchaseAllowed(chip);assertChipMerchantEligibility(chip,m);await assertReviewedBuilderChip(db,chip,q);
  if(q.chip_id===commerceChipId){
    let current;try{current=chipTerms(chip);}catch(e){throw fail(409,e.message);}
    if(current.usd_amount!==q.usd_amount || current.interval!==q.interval)throw fail(409,'Commerce pricing changed. Request a new quote.');
    await requireCommerceChipEligibility(db,m);
  }
  assertDUCQuoteSubmission(q);let tx;try{tx=signedChipTransaction(q,req.body?.transaction);}catch(e){throw fail(400,e.message);}q.signature=bs58.encode(tx.signature);q.signed_transaction=tx.serialize().toString('base64');q.status='submitted';await save(db,q);return q;});
 if(q.status==='submitted'){try{await chipRPC().sendRawTransaction(Buffer.from(q.signed_transaction,'base64'),{skipPreflight:false,maxRetries:2});}catch{/* Keep the exact signed transaction for reconciliation; never create a second payment. */}}
 return {order:view(q)};
}));
router.post('/api/merchant/chip-purchases/:id/check',requireAuth,throttle(30),route(async req=>transaction(pool,async db=>{const m=await merchant(db,req,true),q=(await orders(db,m.id)).find(x=>x.id===req.params.id);if(!q)throw fail(404,'Purchase not found');return {order:view(await reconcile(db,req,q,chipRPC()))};})));
export function startChipReconciliation(){let busy=false;const timer=setInterval(async()=>{if(busy)return;busy=true;try{await ensureChipSchema();const[rows]=await pool.query("SELECT record_json FROM chip_purchase_orders WHERE status IN ('prepared','submitted') ORDER BY COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.last_checked_at')),created_at) LIMIT 10");for(const row of rows){const q=parse(row.record_json);try{await transaction(pool,async db=>{await get(db,'Merchant',q.merchant_id,true);const current=(await orders(db,q.merchant_id)).find(x=>x.id===q.id);if(current){current.last_checked_at=new Date().toISOString();await save(db,current);await reconcile(db,{user:{id:q.user_id},ip:null},current,chipRPC());}});}catch{/* Keep pending; the exact receipt will be retried. */}}}catch{/* Recover on the next interval without logging credentials or transaction bytes. */}finally{busy=false;}},20000);timer.unref();return timer;}
export default router;
