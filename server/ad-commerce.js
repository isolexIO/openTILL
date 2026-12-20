import crypto from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import pool from './db.js';
import {get,list,put,parse,transaction,audit,fail} from './workflow-store.js';
import {getDUCMarketPrice} from './duc-market-price.js';
import {AD_PLACEMENTS,adRates,validateAdRates,adCreative,adCampaignPlacements,adPlacementTerms,assertAdOwner,adPublicProjection} from '../shared/ad-commerce-policy.js';
import {adRPC,adMintContext,prepareAdPayment,decodeSignedAdPayment,inspectAdPayment,AD_DUC_MINT} from './ad-commerce-chain.js';
import {authorizeAdActor,authorizeAdAdmin} from './ad-commerce-auth.js';
let schema;
export function ensureAdCommerceSchema(db=pool){
 const run=async()=>{
  await db.query(`CREATE TABLE IF NOT EXISTS ad_campaigns(id CHAR(36) PRIMARY KEY,owner_key VARCHAR(120) NOT NULL,status VARCHAR(32) NOT NULL,payment_status VARCHAR(16) NOT NULL,placement VARCHAR(32) NOT NULL,record_json JSON NOT NULL,created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),INDEX ad_owner(owner_key,created_at),INDEX ad_feed(status,payment_status,placement)) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE IF NOT EXISTS ad_payment_quotes(id CHAR(36) PRIMARY KEY,campaign_id CHAR(36) NOT NULL,owner_key VARCHAR(120) NOT NULL,status VARCHAR(24) NOT NULL,signature VARCHAR(100) NULL UNIQUE,record_json JSON NOT NULL,created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),INDEX ad_quote_campaign(campaign_id,created_at),INDEX ad_quote_pending(status,created_at)) ENGINE=InnoDB`);
 };
 if(db!==pool)return run();return schema||=(run().catch(error=>{schema=null;throw error;}));
}
const json=value=>{try{return parse(value);}catch{return {};}};
const validId=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
async function activeActor(db,actor){if(actor.kind==='customer'){const customer=await get(db,'Customer',actor.id);if(!customer||customer.status&&customer.status!=='active')throw fail(403,'An active customer account is required');}}
async function campaignById(db,id,lock=false){if(!validId(id))throw fail(400,'Valid campaign identifier required');const[rows]=await db.query('SELECT record_json FROM ad_campaigns WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return rows[0]?json(rows[0].record_json):null;}
async function quoteById(db,id,lock=false){if(!validId(id))throw fail(400,'Valid payment identifier required');const[rows]=await db.query('SELECT record_json FROM ad_payment_quotes WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return rows[0]?json(rows[0].record_json):null;}
async function saveCampaign(db,c,insert=false){c.updated_at=new Date().toISOString();await db.query(insert?'INSERT INTO ad_campaigns(id,owner_key,status,payment_status,placement,record_json) VALUES(?,?,?,?,?,?)':'UPDATE ad_campaigns SET owner_key=?,status=?,payment_status=?,placement=?,record_json=? WHERE id=?',insert?[c.id,c.owner_key,c.status,c.payment_status,c.placement,JSON.stringify(c)]:[c.owner_key,c.status,c.payment_status,c.placement,JSON.stringify(c),c.id]);return c;}
async function saveQuote(db,q,insert=false){await db.query(insert?'INSERT INTO ad_payment_quotes(id,campaign_id,owner_key,status,signature,record_json) VALUES(?,?,?,?,?,?)':'UPDATE ad_payment_quotes SET status=?,signature=?,record_json=? WHERE id=?',insert?[q.id,q.campaign_id,q.owner_key,q.status,q.signature||null,JSON.stringify(q)]:[q.status,q.signature||null,JSON.stringify(q),q.id]);return q;}
const safeCampaign=c=>{if(!c)return null;const {history,...safe}=c;return safe;};
export function publicAdQuote(q){if(!q)return null;const {signed_transaction,owner_key,market,...safe}=q;return {...safe,usd_per_duc:market?.usd_per_duc||null,source_url:market?.source_url||null};}
async function vaultSettings(db){return (await list(db,'DUCVaultSettings')).filter(v=>v.merchant_id==null).sort((a,b)=>String(b.created_date||'').localeCompare(String(a.created_date||'')))[0]||null;}
async function currentRates(db){const settings=await get(db,'AdPlacementSettings','platform-ad-placements');return adRates(settings?.placements);}
const placementNames=c=>adCampaignPlacements(c).map(item=>item.placement);
const creativeSnapshot=c=>JSON.stringify({title:c.title,link_url:c.link_url||'',revision:c.revision,placements:adCampaignPlacements(c).map(({placement,media_id,media_sha256,content_url,type})=>({placement,media_id,media_sha256,content_url,type}))});
function purchaseTerms(c,rates){
 const selected=adCampaignPlacements(c);
 if(!selected.length||selected.length>AD_PLACEMENTS.length||new Set(selected.map(item=>item.placement)).size!==selected.length)throw fail(409,'Choose valid advertising placements before payment');
 let cents=0n;
 const placements=selected.map(item=>{
  const rate=rates.find(p=>p.id===item.placement);
  if(!rate?.enabled||!Number.isInteger(rate.duration_days)||rate.duration_days<1||rate.duration_days>365||typeof rate.usd_price!=='string'||!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(rate.usd_price)||Number(rate.usd_price)<=0)throw fail(409,'Super Admin has not opened purchases for every selected placement');
  const [whole,fraction='']=rate.usd_price.split('.');cents+=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  return {placement:item.placement,media_id:item.media_id,media_sha256:item.media_sha256,usd_amount:rate.usd_price,duration_days:rate.duration_days};
 });
 if(cents>99999999n)throw fail(409,'The combined ad price exceeds the maximum purchase amount of $999,999.99');
 return {placements,usd_amount:`${cents/100n}.${(cents%100n).toString().padStart(2,'0')}`,duration_days:Math.max(...placements.map(p=>p.duration_days))};
}
function purchasedTermsMatch(c,q){
 const purchased=value=>adCampaignPlacements(value).map(({placement,usd_amount,duration_days})=>({placement,usd_amount,duration_days}));
 const items=purchased(q);
 if(!items.length||items.length>AD_PLACEMENTS.length||new Set(items.map(item=>item.placement)).size!==items.length||items.some(item=>!AD_PLACEMENTS.some(p=>p.id===item.placement)||!Number.isInteger(item.duration_days)||item.duration_days<1||item.duration_days>365||typeof item.usd_amount!=='string'||!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(item.usd_amount)||Number(item.usd_amount)<=0))return false;
 return JSON.stringify(purchased(c))===JSON.stringify(items)&&String(c.usd_amount)===String(q.usd_amount)&&c.duration_days===q.duration_days&&q.duration_days===Math.max(...items.map(p=>p.duration_days));
}
async function config(db,rpc){
 const vault=await vaultSettings(db),base={vault:vault?.central_vault_wallet||'',mint:AD_DUC_MINT,token_program:null,decimals:null,enabled:false};
 if(!vault?.central_vault_wallet||vault.network!=='mainnet-beta'||vault.duc_mint_address&&vault.duc_mint_address!==AD_DUC_MINT)return base;
 try{const context=await adMintContext(rpc);return {...base,token_program:context.token_program,decimals:context.decimals,enabled:true};}catch{return base;}
}
export async function adCatalog({db=pool,rpc=adRPC(),market=getDUCMarketPrice}={}){const[placements,publicConfig,price]=await Promise.all([currentRates(db),config(db,rpc),market().catch(()=>null)]);return {success:true,placements,config:{...publicConfig,enabled:publicConfig.enabled&&!!price},market:price};}
export async function adMine(req,{db=pool}={}){
 const actor=authorizeAdActor(req);await activeActor(db,actor);
 const[rows]=await db.query('SELECT record_json FROM ad_campaigns WHERE owner_key=? ORDER BY created_at DESC LIMIT 200',[actor.ownerKey]);const campaigns=rows.map(r=>json(r.record_json));
 const quotes=[];for(const campaign of campaigns)if(campaign.active_quote_id){const quote=await quoteById(db,campaign.active_quote_id);if(quote?.owner_key===actor.ownerKey)quotes.push(publicAdQuote(quote));}
 return {success:true,actor,campaigns:campaigns.map(safeCampaign),quotes};
}
export async function saveAdDraft(req,{db=pool,transact=transaction}={}){
 const actor=authorizeAdActor(req),input=adCreative(req.body);
 return transact(db,async conn=>{
  await activeActor(conn,actor);
  const resolved=[];
  for(const item of input.placements){
   const media=await get(conn,'AdMedia',item.media_id);if(!media||media.owner_key!==actor.ownerKey||!['image','video'].includes(media.type)||!/^\/api\/uploads\/[a-f0-9-]{36}$/i.test(media.url||''))throw fail(403,'Upload media for every placement under your own advertising account');
   resolved.push({...item,content_url:media.url,type:media.type,media_sha256:media.sha256});
  }
  let c=req.body.id?assertAdOwner(await campaignById(conn,req.body.id,true),actor):null;
  if(c&&!['draft','changes_requested'].includes(c.status))throw fail(409,'This ad is awaiting payment verification or review. Check its current status before editing');
  if(c?.payment_status==='paid'&&JSON.stringify(placementNames(input))!==JSON.stringify(placementNames(c)))throw fail(409,'A paid campaign keeps its purchased placements. Create another campaign to add or remove placements');
  const placements=resolved.map(item=>{
   if(c?.payment_status!=='paid')return item;
   const previous=adCampaignPlacements(c).find(p=>p.placement===item.placement);
   return {...item,...Object.fromEntries(['usd_amount','duration_days','schedule_start','schedule_end'].filter(key=>Object.hasOwn(previous,key)).map(key=>[key,previous[key]]))};
  });
  const now=new Date().toISOString();
  const history=c?.history||[];if(c)history.push({revision:c.revision,title:c.title,media_id:c.media_id,placements:adCampaignPlacements(c),link_url:c.link_url,status:c.status,review_note:c.review_note,at:now});
  const first=placements[0],next={...c,id:c?.id||crypto.randomUUID(),owner_key:actor.ownerKey,owner_kind:actor.kind,owner_id:actor.id,...input,placements,content_url:first.content_url,type:first.type,media_sha256:first.media_sha256,revision:(c?.revision||0)+1,payment_status:c?.payment_status||'unpaid',approval_status:'pending',status:c?.payment_status==='paid'?'pending_review':'draft',review_note:'',created_at:c?.created_at||now,history:history.slice(-50)};
  await saveCampaign(conn,next,!c);await audit(conn,req,'advertising.draft.saved','AdCampaign',next.id,{owner_key:actor.ownerKey,revision:next.revision});return {success:true,campaign:safeCampaign(next)};
 });
}

export const siteAd={
 ensure:ensureAdCommerceSchema,
 async locate(db,req){
   const actor=authorizeAdActor(req);
   await activeActor(db,actor);
   const c=assertAdOwner(await campaignById(db,req.body.campaign_id,true),actor);
   return {id:c.id,owner:actor.ownerKey,c,attempt:c.site_attempt_id};
 },
 async reserve(db,req,{c},a){
   if(c.status!=='draft'||c.payment_status==='paid'||c.revision!==req.body.revision)throw fail(409,'Refresh and review the saved draft first.');
   const terms=purchaseTerms(c,await currentRates(db));
   const placements=adCampaignPlacements(c).map(item=>({...item,...terms.placements.find(p=>p.placement===item.placement)}));
   await saveCampaign(db,{...c,...terms,placements,status:'site_pending',site_attempt_id:a.id,amount_duc:null,active_quote_id:null});
   return {amount:terms.usd_amount,...terms,creative_hash:crypto.createHash('sha256').update(creativeSnapshot(c)).digest('hex')};
 },
 async finish(db,req,a,r){
   const c=await campaignById(db,a.target_id,true);
   if(c?.site_attempt_id!==a.id||c.owner_key!==a.owner||c.status!=='site_pending'||!purchasedTermsMatch(c,a.terms)||
      crypto.createHash('sha256').update(creativeSnapshot(c)).digest('hex')!==a.terms.creative_hash)throw fail(409,'Campaign changed.');
   if(r.status==='expired'){await saveCampaign(db,{...c,status:'draft',site_attempt_id:null});return;}
   const q={...a.terms,id:a.id,campaign_id:c.id,owner_key:c.owner_key,provider:a.provider||'moonpay_site',status:'verified',revision:c.revision,placement:c.placement};
   await saveQuote(db,q,true);
   await applyAdInspection(db,req,{...c,payment_provider:a.provider||'moonpay_site'},q,{state:'paid',signature:r.signature});
 }
};

export async function quoteAdPurchase(req,{db=pool,rpc=adRPC(),market=getDUCMarketPrice,transact=transaction,prepare=prepareAdPayment}={}){
 const actor=authorizeAdActor(req);
 const snapshot=await transact(db,async conn=>{
  await activeActor(conn,actor);const c=assertAdOwner(await campaignById(conn,req.params.id,true),actor);
  if(c.payment_status==='paid')throw fail(409,'This campaign is already paid. It needs admin review, not another payment');
  if(c.active_quote_id){const existing=await quoteById(conn,c.active_quote_id,true);if(existing&&['prepared','submitted'].includes(existing.status))return {existing:true,campaign:c,quote:existing};}
  if(c.status!=='draft')throw fail(409,'This campaign cannot be quoted in its current state');
  const terms=purchaseTerms(c,await currentRates(conn));
  return {campaign:c,terms,vault:await vaultSettings(conn)};
 });
 if(snapshot.existing)return {success:true,campaign:safeCampaign(snapshot.campaign),quote:publicAdQuote(snapshot.quote)};
 const c0=snapshot.campaign,price=await market(),order={id:crypto.randomUUID(),reference:new PublicKey(crypto.randomBytes(32)).toBase58(),campaign_id:c0.id,owner_key:actor.ownerKey,buyer:String(req.body.wallet||''),...snapshot.terms,placement:c0.placement,revision:c0.revision,creative_hash:crypto.createHash('sha256').update(creativeSnapshot(c0)).digest('hex')};
 // Price and chain calls run without holding a database connection/row lock.
 const q=await prepare(order,snapshot.vault,price,rpc);
 return transact(db,async conn=>{
  await activeActor(conn,actor);const c=assertAdOwner(await campaignById(conn,req.params.id,true),actor);
  if(c.active_quote_id){const existing=await quoteById(conn,c.active_quote_id,true);if(existing&&['prepared','submitted'].includes(existing.status))return {success:true,campaign:safeCampaign(c),quote:publicAdQuote(existing)};}
  if(c.status!=='draft'||c.payment_status==='paid'||c.placement!==c0.placement||creativeSnapshot(c)!==creativeSnapshot(c0))throw fail(409,'The campaign changed while preparing payment. Review it and request a fresh quote');
  const terms=purchaseTerms(c,await currentRates(conn)),vault=await vaultSettings(conn);
  if(JSON.stringify(terms)!==JSON.stringify(snapshot.terms)||vault?.central_vault_wallet!==snapshot.vault?.central_vault_wallet||vault?.network!==snapshot.vault?.network||vault?.duc_mint_address!==snapshot.vault?.duc_mint_address)throw fail(409,'Ad prices or payment configuration changed. Request a fresh quote');
  if(Date.parse(q.expires_at)<=Date.now())throw fail(409,'The ad quote expired while being prepared. Try again');
  await saveQuote(conn,q,true);
  const placements=adCampaignPlacements(c).map(item=>({...item,...q.placements.find(p=>p.placement===item.placement)}));
  Object.assign(c,{placements,status:'prepared',active_quote_id:q.id,usd_amount:q.usd_amount,amount_duc:q.amount_duc,duration_days:q.duration_days,payment_status:'unpaid'});await saveCampaign(conn,c);
  await audit(conn,req,'advertising.payment.prepared','AdCampaign',c.id,{quote_id:q.id,usd_amount:q.usd_amount,owner_key:actor.ownerKey});return {success:true,campaign:safeCampaign(c),quote:publicAdQuote(q)};
 });
}
async function bindQuote(conn,q,transactionData){
 const signed=decodeSignedAdPayment(q,transactionData);if(q.signature&&q.signature!==signed.signature)throw fail(409,'A different payment signature is already recorded');
 q.signature=signed.signature;q.signed_transaction=signed.encoded;q.status='submitted';
 try{await saveQuote(conn,q);}catch(error){if(error.code==='ER_DUP_ENTRY')throw fail(409,'This transaction is already assigned to another ad purchase');throw error;}return q;
}
export async function submitAdPurchase(req,{db=pool,rpc=adRPC(),transact=transaction,now=Date.now()}={}){
 const actor=authorizeAdActor(req);
 const result=await transact(db,async conn=>{
  await activeActor(conn,actor);const c=assertAdOwner(await campaignById(conn,req.params.id,true),actor),q=await quoteById(conn,req.body.quote_id,true);
  if(!q||q.owner_key!==actor.ownerKey||q.campaign_id!==c.id||c.active_quote_id!==q.id)throw fail(404,'Ad purchase not found');
  if(['paid','failed','expired'].includes(q.status))return {campaign:c,quote:q};
  if(q.status==='prepared'&&Date.parse(q.expires_at)<=now)throw fail(409,'The payment quote expired. Check its status before requesting another quote');
  await bindQuote(conn,q,req.body.transaction);c.status='submitted';await saveCampaign(conn,c);return {campaign:c,quote:q};
 });
 if(result.quote.status==='submitted'){try{await rpc.sendRawTransaction(Buffer.from(result.quote.signed_transaction,'base64'),{skipPreflight:false,maxRetries:2});}catch{/* Keep exact approved bytes/signature; do not guess whether money moved. */}}
 return {success:true,campaign:safeCampaign(result.campaign),quote:publicAdQuote(result.quote)};
}
async function applyAdInspection(conn,req,c,q,result){
  if(result.state==='paid'){
   q.status='paid';q.signature=result.signature;q.paid_at=new Date().toISOString();
   try{await saveQuote(conn,q);}catch(error){if(error.code==='ER_DUP_ENTRY')throw fail(409,'This payment has already been assigned to another campaign');throw error;}
   Object.assign(c,{status:'pending_review',payment_status:'paid',approval_status:'pending',paid_at:q.paid_at,payment_signature:q.signature,paid_quote_id:q.id});await saveCampaign(conn,c);
   await audit(conn,req,'advertising.payment.confirmed','AdCampaign',c.id,{quote_id:q.id,signature:q.signature,owner_key:c.owner_key});
  }else if(['failed','expired'].includes(result.state)){q.status=result.state;await saveQuote(conn,q);c.status='draft';await saveCampaign(conn,c);}
  return {success:true,campaign:safeCampaign(c),quote:{...publicAdQuote(q),chain_state:result.state}};
}
async function finishAdInspection(db,req,snapshot,result,transact){
 return transact(db,async conn=>{
  const c=await campaignById(conn,snapshot.campaign.id,true),q=await quoteById(conn,snapshot.quote.id,true);
  if(!c||!q)throw fail(404,'Ad purchase not found');
  // An RPC result can apply only to the exact pending state inspected outside
  // the transaction. Concurrent submit, review, revision or replacement wins.
  if(!['prepared','submitted'].includes(q.status)||c.active_quote_id!==q.id||q.owner_key!==c.owner_key||q.signature!==snapshot.quote.signature||q.message!==snapshot.quote.message||creativeSnapshot(c)!==creativeSnapshot(snapshot.campaign)||JSON.stringify(adPlacementTerms(q))!==JSON.stringify(adPlacementTerms(snapshot.quote))||JSON.stringify(adPlacementTerms(c))!==JSON.stringify(adPlacementTerms(snapshot.campaign))||c.payment_status!==snapshot.campaign.payment_status)return {success:true,campaign:safeCampaign(c),quote:publicAdQuote(q)};
  return applyAdInspection(conn,req,c,q,result);
 });
}
export async function checkAdPurchase(req,{db=pool,rpc=adRPC(),transact=transaction,inspect=inspectAdPayment}={}){
 const actor=authorizeAdActor(req);
 const snapshot=await transact(db,async conn=>{
  await activeActor(conn,actor);const c=assertAdOwner(await campaignById(conn,req.params.id,true),actor),q=await quoteById(conn,req.body.quote_id,true);
  if(!q||q.owner_key!==actor.ownerKey||q.campaign_id!==c.id)throw fail(404,'Ad purchase not found');
  if(['paid','failed','expired'].includes(q.status))return {terminal:true,campaign:c,quote:q};
  if(c.active_quote_id!==q.id)throw fail(404,'Ad purchase not found');
  if(req.body.transaction){await bindQuote(conn,q,req.body.transaction);c.status='submitted';await saveCampaign(conn,c);}
  q.last_checked_at=new Date().toISOString();await saveQuote(conn,q);return {campaign:c,quote:q};
 });
 if(snapshot.terminal)return {success:true,campaign:safeCampaign(snapshot.campaign),quote:publicAdQuote(snapshot.quote)};
 const result=await inspect(snapshot.quote,rpc);
 return finishAdInspection(db,req,snapshot,result,transact);
}
export async function adAdminOverview(req,{db=pool,rpc=adRPC(),market=getDUCMarketPrice}={}){authorizeAdAdmin(req);const[rows]=await db.query('SELECT record_json FROM ad_campaigns ORDER BY created_at DESC LIMIT 500');return {...await adCatalog({db,rpc,market}),campaigns:rows.map(row=>safeCampaign(json(row.record_json)))};}
export async function saveAdRates(req,{db=pool,transact=transaction}={}){
 authorizeAdAdmin(req);const placements=validateAdRates(req.body.placements);return transact(db,async conn=>{const old=await get(conn,'AdPlacementSettings','platform-ad-placements',true);await put(conn,'AdPlacementSettings',{id:'platform-ad-placements',placements},!!old);await audit(conn,req,'advertising.rates.updated','AdPlacementSettings','platform-ad-placements',{placements});return {success:true,placements};});
}
export async function reviewAdCampaign(req,{db=pool,transact=transaction,now=Date.now()}={}){
 const actor=authorizeAdAdmin(req),decision=req.body.decision,note=typeof req.body.note==='string'?req.body.note.trim().slice(0,2000):'';
 if(!['approve','request_changes','pause'].includes(decision))throw fail(400,'Choose an ad review decision');if(decision==='request_changes'&&!note)throw fail(400,'Explain the changes needed before approval');
 return transact(db,async conn=>{
  const c=await campaignById(conn,req.params.id,true);if(!c)throw fail(404,'Campaign not found');
  if(!Number.isInteger(req.body.expected_revision)||req.body.expected_revision!==c.revision)throw fail(409,'This ad changed after you opened it. Refresh and review the current creative before deciding');
  if(c.payment_status!=='paid'||!c.paid_quote_id)throw fail(409,'Only verified paid campaigns can enter final review');
  const q=await quoteById(conn,c.paid_quote_id,true);if(!q||q.status!=='paid'||q.signature!==c.payment_signature||q.campaign_id!==c.id||q.owner_key!==c.owner_key)throw fail(409,'The campaign payment could not be verified');
  if(!purchasedTermsMatch(c,q))throw fail(409,'The selected placements or durations do not match the verified purchase');
  if(decision==='approve'){
   if(!['pending_review','paused'].includes(c.status))throw fail(409,'This campaign is not awaiting approval');
   if(c.schedule_end&&Date.parse(c.schedule_end)<=now)throw fail(409,'This campaign has finished its purchased period. Create a new campaign to purchase another period');
   if(!c.schedule_start){
    c.schedule_start=new Date(now).toISOString();c.schedule_end=new Date(now+c.duration_days*86400000).toISOString();
    if(Array.isArray(c.placements))c.placements=adCampaignPlacements(c).map(item=>({...item,schedule_start:c.schedule_start,schedule_end:new Date(now+item.duration_days*86400000).toISOString()}));
   }
   c.status='approved';c.approval_status='approved';c.approved_by=actor.id;c.approved_at=new Date(now).toISOString();c.approved_revision=c.revision;
  }else if(decision==='request_changes'){
   if(!['pending_review','approved','paused'].includes(c.status))throw fail(409,'This campaign cannot be returned for revision');
   c.status='changes_requested';c.approval_status='changes_requested';
  }else{if(c.status!=='approved')throw fail(409,'Only approved ads can be paused');c.status='paused';c.approval_status='paused';}
  c.review_note=note;await saveCampaign(conn,c);await audit(conn,req,'advertising.review.'+decision,'AdCampaign',c.id,{revision:c.revision,note});return {success:true,campaign:safeCampaign(c)};
 });
}
export async function listApprovedCampaignAds(db,placement,now=Date.now()){
 if(!AD_PLACEMENTS.some(p=>p.id===placement))throw fail(400,'Unknown ad placement');
 const[rows]=await db.query("SELECT record_json FROM ad_campaigns WHERE status='approved' AND payment_status='paid' AND (placement=? OR (placement='multiple' AND JSON_CONTAINS(record_json,JSON_OBJECT('placement',?),'$.placements'))) ORDER BY created_at DESC LIMIT 100",[placement,placement]);
 return rows.map(row=>adPublicProjection(json(row.record_json),typeof now==='function'?now():now,placement)).filter(Boolean);
}
export function startAdReconciliation(){
 let busy=false;
 const timer=setInterval(async()=>{if(busy)return;busy=true;
  try{await ensureAdCommerceSchema();const[rows]=await pool.query("SELECT record_json FROM ad_payment_quotes WHERE status IN ('prepared','submitted') ORDER BY COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.last_checked_at')),created_at) LIMIT 5");
   for(const row of rows){const original=json(row.record_json);try{const snapshot=await transaction(pool,async conn=>{
    const c=await campaignById(conn,original.campaign_id,true),q=await quoteById(conn,original.id,true);
    if(!c||!q||c.active_quote_id!==q.id||q.owner_key!==c.owner_key||!['prepared','submitted'].includes(q.status))return null;
    q.last_checked_at=new Date().toISOString();await saveQuote(conn,q);
    return {campaign:c,quote:q};
   });if(snapshot){const result=await inspectAdPayment(snapshot.quote,adRPC()),req={user:snapshot.quote.owner_key.startsWith('user:')?{id:snapshot.quote.owner_key.slice(5)}:null,ip:null};await finishAdInspection(pool,req,snapshot,result,transaction);}}catch{/* Keep pending and retry without logging payment bytes or credentials. */}}
  }catch{/* A transient database or RPC outage never clears an uncertain payment. */}finally{busy=false;}
 },30000);timer.unref();return timer;
}
