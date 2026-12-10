import test from 'node:test';
import assert from 'node:assert/strict';
import {saveAdDraft,quoteAdPurchase,checkAdPurchase,reviewAdCampaign,listApprovedCampaignAds} from '../ad-commerce.js';
import {adPublicProjection,adCampaignPlacements,adPlacementTerms,AD_PLACEMENTS} from '../../shared/ad-commerce-policy.js';
const id='11111111-1111-4111-8111-111111111111',qid='22222222-2222-4222-8222-222222222222',mediaId='33333333-3333-4333-8333-333333333333',now=Date.UTC(2026,10,26);
const clone=value=>JSON.parse(JSON.stringify(value));
const user={id:'owner-1',role:'merchant_owner',status:'active'},admin={id:'admin-1',role:'super_admin',status:'active'};
function database({paid=false,status=paid?'pending_review':'prepared',revision=1}={}){
 const state={locked:false,campaigns:{[id]:{id,owner_key:'user:owner-1',owner_id:'owner-1',owner_kind:'user',title:'Reviewed title',content_url:'/api/uploads/'+mediaId,type:'image',placement:'wallet',media_id:mediaId,media_sha256:'a'.repeat(64),link_url:'https://example.com',revision,duration_days:30,status,payment_status:paid?'paid':'unpaid',approval_status:'pending',active_quote_id:qid,...(paid?{paid_quote_id:qid,payment_signature:'signature'}:{})}},quotes:{[qid]:{id:qid,campaign_id:id,owner_key:'user:owner-1',status:paid?'paid':'prepared',signature:paid?'signature':undefined,message:'exact-message',revision}},entities:{['AdMedia:'+mediaId]:{id:mediaId,owner_key:'user:owner-1',url:'/api/uploads/'+mediaId,type:'image',sha256:'b'.repeat(64)}},audits:[]};
 Object.assign(state.campaigns[id],{usd_amount:'12.50'});
 Object.assign(state.quotes[qid],{placement:'wallet',duration_days:30,usd_amount:'12.50'});
 const db={query:async(sql,args=[])=>{
  if(sql.startsWith('SELECT record_json FROM ad_campaigns WHERE id=')){const c=state.campaigns[args[0]];return [c?[{record_json:JSON.stringify(c)}]:[]];}
  if(sql.startsWith('SELECT record_json FROM ad_payment_quotes WHERE id=')){const q=state.quotes[args[0]];return [q?[{record_json:JSON.stringify(q)}]:[]];}
  if(sql.startsWith("SELECT record_json FROM ad_campaigns WHERE status='approved'"))return [Object.values(state.campaigns).filter(c=>c.status==='approved'&&c.payment_status==='paid'&&(c.placement===args[0]||c.placement==='multiple')).map(c=>({record_json:JSON.stringify(c)}))];
  if(sql.startsWith('SELECT id,record_json FROM entity_records')){if(args.length===1)return [Object.entries(state.entities).filter(([key])=>key.startsWith(args[0]+':')).map(([,value])=>({id:value.id,record_json:JSON.stringify(value)}))];const value=state.entities[args[0]+':'+args[1]];return [value?[{id:value.id,record_json:JSON.stringify(value)}]:[]];}
  if(sql.startsWith('UPDATE ad_campaigns')){state.campaigns[args[5]]=JSON.parse(args[4]);return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO ad_campaigns')){state.campaigns[args[0]]=JSON.parse(args[5]);return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE ad_payment_quotes')){if(args[1]&&Object.values(state.quotes).some(q=>q.id!==args[3]&&q.signature===args[1]))throw Object.assign(Error('unique'),{code:'ER_DUP_ENTRY'});state.quotes[args[3]]=JSON.parse(args[2]);return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO ad_payment_quotes')){state.quotes[args[0]]=JSON.parse(args[5]);return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO audit_logs')){state.audits.push(args);return [{affectedRows:1}];}
  throw Error('Unexpected test query: '+sql);
 }};
 let tail=Promise.resolve();const transact=async(_db,work)=>{const previous=tail;let release;tail=new Promise(resolve=>{release=resolve;});await previous;const backup=clone({...state,locked:false});state.locked=true;try{return await work(db);}catch(error){Object.assign(state,backup);throw error;}finally{state.locked=false;release();}};
 return {db,state,transact};
}
const req=(body={},actor=user)=>({user:actor,body,params:{id},ip:'127.0.0.1'});
test('another account cannot quote, edit or check a campaign it does not own',async()=>{
 const context=database();const stranger={...user,id:'owner-2'};
 await assert.rejects(quoteAdPurchase(req({wallet:'anything'},stranger),context),e=>e.status===404);
 await assert.rejects(checkAdPurchase(req({quote_id:qid},stranger),{...context,inspect:()=>{throw Error('Must not inspect foreign payments');}}),e=>e.status===404);
 await assert.rejects(saveAdDraft(req({id,title:'Other',media_id:mediaId,placement:'wallet'},stranger),context),e=>e.status===403||e.status===404);
});
test('paid campaigns cannot be charged again and pending payments cannot have their creative changed',async()=>{
 const paid=database({paid:true});await assert.rejects(quoteAdPurchase(req({wallet:'anything'}),paid),e=>e.status===409);
 const pending=database();await assert.rejects(saveAdDraft(req({id,title:'Changed',media_id:mediaId,placement:'wallet'}),pending),e=>e.status===409);
 assert.equal(pending.state.campaigns[id].title,'Reviewed title');
});
test('chain checks release database locks and duplicate confirmation produces one paid transition',async()=>{
 const context=database();let inspected=0;
 const inspect=async()=>{assert.equal(context.state.locked,false,'RPC must run outside DB transaction');inspected++;return {state:'paid',signature:'signature'};};
 const result=await checkAdPurchase(req({quote_id:qid}),{...context,inspect});assert.equal(result.campaign.status,'pending_review');assert.equal(result.campaign.payment_status,'paid');assert.equal(adPublicProjection(result.campaign,now),null);
 await checkAdPurchase(req({quote_id:qid}),{...context,inspect});assert.equal(inspected,1);assert.equal(context.state.audits.filter(a=>a[1]==='advertising.payment.confirmed').length,1);
});
test('a stale unlocked chain result cannot replace a new active quote or concurrently bound signature',async()=>{
 for(const change of ['active','signature','revision']){
  const context=database();await checkAdPurchase(req({quote_id:qid}),{...context,inspect:async()=>{if(change==='active')context.state.campaigns[id].active_quote_id='44444444-4444-4444-8444-444444444444';if(change==='signature')context.state.quotes[qid].signature='new-signature';if(change==='revision')context.state.campaigns[id].revision=2;return {state:'expired'};}});
  assert.equal(context.state.quotes[qid].status,'prepared');assert.equal(context.state.campaigns[id].status,'prepared');
 }
});
test('owned historical terminal quotes can clear client tracking without mutating a newer active purchase',async()=>{
 for(const terminal of ['paid','failed','expired']){
  const context=database(),newId='44444444-4444-4444-8444-444444444444';
  context.state.quotes[qid].status=terminal;context.state.campaigns[id].active_quote_id=newId;
  context.state.quotes[newId]={...clone(context.state.quotes[qid]),id:newId,status:'prepared'};
  const before=structuredClone(context.state);
  const result=await checkAdPurchase(req({quote_id:qid,transaction:'must-not-be-bound'}),{...context,inspect:()=>{throw Error('Terminal history must not use RPC');}});
  assert.equal(result.quote.id,qid);assert.equal(result.quote.status,terminal);assert.equal(result.campaign.active_quote_id,newId);assert.deepEqual(context.state,before);
 }
 const context=database();context.state.campaigns[id].active_quote_id='44444444-4444-4444-8444-444444444444';
 await assert.rejects(checkAdPurchase(req({quote_id:qid}),{...context,inspect:()=>{throw Error('Historical pending quote cannot inspect or mutate');}}),e=>e.status===404);
 context.state.quotes[qid].status='expired';context.state.quotes[qid].owner_key='user:another';
 await assert.rejects(checkAdPurchase(req({quote_id:qid}),context),e=>e.status===404);
 context.state.quotes[qid].owner_key='user:owner-1';context.state.quotes[qid].campaign_id='55555555-5555-4555-8555-555555555555';
 await assert.rejects(checkAdPurchase(req({quote_id:qid}),context),e=>e.status===404);
});
test('replayed signature cannot pay a second ad campaign',async()=>{
 const context=database();context.state.quotes.other={id:'other',signature:'already-used',status:'paid'};
 await assert.rejects(checkAdPurchase(req({quote_id:qid}),{...context,inspect:async()=>({state:'paid',signature:'already-used'})}),e=>e.status===409);
 assert.equal(context.state.campaigns[id].payment_status,'unpaid');assert.equal(context.state.quotes[qid].status,'prepared');
});
test('admin approval requires exactly the current displayed revision and verified payment',async()=>{
 const context=database({paid:true,revision:2});
 await assert.rejects(reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...context,now}),e=>e.status===409);
 await assert.rejects(reviewAdCampaign(req({decision:'approve',expected_revision:2},user),{...context,now}),e=>e.status===403);
 const result=await reviewAdCampaign(req({decision:'approve',expected_revision:2},admin),{...context,now});assert.equal(result.campaign.approved_revision,2);assert.equal(Date.parse(result.campaign.schedule_start),now);assert.equal(Date.parse(result.campaign.schedule_end),now+30*86400000);assert.ok(adPublicProjection(result.campaign,now));
 const unpaid=database();await assert.rejects(reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...unpaid,now}),e=>e.status===409);
});
test('requested changes retain payment and placement but require new final approval',async()=>{
 const context=database({paid:true});await reviewAdCampaign(req({decision:'request_changes',expected_revision:1,note:'Replace unclear image'},admin),{...context,now});
 await assert.rejects(saveAdDraft(req({id,title:'Updated',media_id:mediaId,placement:'home'}),context),e=>e.status===409);
 const revised=await saveAdDraft(req({id,title:'Updated',media_id:mediaId,placement:'wallet'}),context);assert.equal(revised.campaign.payment_status,'paid');assert.equal(revised.campaign.status,'pending_review');assert.equal(revised.campaign.revision,2);assert.equal(adPublicProjection(revised.campaign,now),null);
 await assert.rejects(reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...context,now}),e=>e.status===409);
 await reviewAdCampaign(req({decision:'approve',expected_revision:2},admin),{...context,now});assert.ok(adPublicProjection(context.state.campaigns[id],now));
});
test('pausing/resuming never extends a purchased period and expired revisions cannot be silently approved',async()=>{
 const context=database({paid:true});await reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...context,now});const end=context.state.campaigns[id].schedule_end;
 await reviewAdCampaign(req({decision:'pause',expected_revision:1},admin),{...context,now:now+1000});assert.equal(adPublicProjection(context.state.campaigns[id],now+1000),null);
 await reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...context,now:now+2000});assert.equal(context.state.campaigns[id].schedule_end,end);
 context.state.campaigns[id].status='pending_review';await assert.rejects(reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...context,now:Date.parse(end)+1}),e=>e.status===409);
});
function quotingContext(){const context=database({status:'draft'});delete context.state.campaigns[id].active_quote_id;context.state.entities['AdPlacementSettings:platform-ad-placements']={id:'platform-ad-placements',placements:AD_PLACEMENTS.map(p=>({...p,enabled:true,usd_price:'12.50',duration_days:30}))};context.state.entities['DUCVaultSettings:vault']={id:'vault',network:'mainnet-beta',central_vault_wallet:'configured-vault'};return context;}
test('quote price/RPC construction releases locks then compare-and-commits once',async()=>{
 const context=quotingContext();let prepared=0;const deps={...context,market:async()=>{assert.equal(context.state.locked,false);return {};},prepare:async order=>{assert.equal(context.state.locked,false);prepared++;return {...order,status:'prepared',amount_duc:'100',expires_at:new Date(Date.now()+90000).toISOString()};}};
 const result=await quoteAdPurchase(req({wallet:'selected-wallet'}),deps);assert.equal(result.campaign.status,'prepared');assert.equal(result.quote.usd_amount,'12.50');assert.equal(result.campaign.active_quote_id,result.quote.id);
 const repeat=await quoteAdPurchase(req({wallet:'another-wallet'}),deps);assert.equal(repeat.quote.id,result.quote.id);assert.equal(prepared,1);
});
test('unpublished rates and changed creative/rates during quote construction never persist a payable quote',async()=>{
 const disabled=quotingContext();disabled.state.entities['AdPlacementSettings:platform-ad-placements'].placements[0].enabled=false;await assert.rejects(quoteAdPurchase(req({wallet:'wallet'}),{...disabled,prepare:()=>{throw Error('Must not prepare when disabled');}}),e=>e.status===409);
 for(const change of ['creative','price','vault']){const context=quotingContext();const before=Object.keys(context.state.quotes).length;
  await assert.rejects(quoteAdPurchase(req({wallet:'wallet'}),{...context,market:async()=>({}),prepare:async order=>{if(change==='creative')context.state.campaigns[id].revision++;if(change==='price')context.state.entities['AdPlacementSettings:platform-ad-placements'].placements[0].usd_price='99';if(change==='vault')context.state.entities['DUCVaultSettings:vault'].central_vault_wallet='other';return {...order,status:'prepared',expires_at:new Date(Date.now()+90000).toISOString()};}}),e=>e.status===409);
  assert.equal(Object.keys(context.state.quotes).length,before);assert.equal(context.state.campaigns[id].status,'draft');
 }
});

const secondMediaId='44444444-4444-4444-8444-444444444444';
const combinedPayload={id,title:'One campaign, two creatives',link_url:'https://example.com/offer',placements:[{placement:'home',media_id:secondMediaId},{placement:'wallet',media_id:mediaId}]};
const fakePreparation=async order=>({...order,status:'prepared',amount_duc:'100',expires_at:new Date(Date.now()+90000).toISOString()});
async function multiContext({paid=false}={}){
 const context=quotingContext();
 context.state.entities['AdMedia:'+secondMediaId]={id:secondMediaId,owner_key:'user:owner-1',url:'/api/uploads/'+secondMediaId,type:'video',sha256:'c'.repeat(64)};
 const rates=context.state.entities['AdPlacementSettings:platform-ad-placements'].placements;
 rates.find(p=>p.id==='wallet').usd_price='0.10';rates.find(p=>p.id==='wallet').duration_days=7;
 rates.find(p=>p.id==='home').usd_price='0.20';rates.find(p=>p.id==='home').duration_days=30;
 await saveAdDraft(req(combinedPayload),context);
 if(paid){
  const result=await quoteAdPurchase(req({wallet:'selected-wallet'}),{...context,market:async()=>({}),prepare:fakePreparation});
  Object.assign(context.state.quotes[result.quote.id],{status:'paid',signature:'signature'});
  Object.assign(context.state.campaigns[id],{status:'pending_review',payment_status:'paid',paid_quote_id:result.quote.id,payment_signature:'signature'});
 }
 return context;
}

test('multi-placement drafts require owned media at every selected location and ignore buyer-supplied prices',async()=>{
 const context=await multiContext();const c=context.state.campaigns[id];
 assert.equal(c.placement,'multiple');assert.deepEqual(c.placements.map(p=>p.placement),['wallet','home']);
 assert.deepEqual(c.placements.map(p=>p.type),['image','video']);assert.equal(c.placements[1].content_url,'/api/uploads/'+secondMediaId);
 context.state.entities['AdMedia:'+secondMediaId].owner_key='user:someone-else';
 const before=clone(c);await assert.rejects(saveAdDraft(req(combinedPayload),context),e=>e.status===403);assert.deepEqual(context.state.campaigns[id],before);
 context.state.entities['AdMedia:'+secondMediaId].owner_key='user:owner-1';
 const result=await saveAdDraft(req({...combinedPayload,placements:combinedPayload.placements.map(p=>({...p,usd_amount:'0',duration_days:365,content_url:'https://attacker.example/image.png'}))}),context);
 assert.ok(result.campaign.placements.every(p=>!Object.hasOwn(p,'usd_amount')&&!Object.hasOwn(p,'duration_days')));
 assert.ok(result.campaign.placements.every(p=>p.content_url.startsWith('/api/uploads/')));
});

test('combined quote sums exact USD cents once and binds every placement, media and duration',async()=>{
 const context=await multiContext();let prepared=0;
 const result=await quoteAdPurchase(req({wallet:'selected-wallet'}),{...context,market:async()=>({}),prepare:async order=>{prepared++;return fakePreparation(order);}});
 assert.equal(result.quote.usd_amount,'0.30');assert.equal(result.quote.duration_days,30);assert.equal(result.campaign.usd_amount,'0.30');
 assert.deepEqual(result.quote.placements.map(p=>[p.placement,p.usd_amount,p.duration_days]),[['wallet','0.10',7],['home','0.20',30]]);
 assert.deepEqual(adPlacementTerms(result.campaign),adPlacementTerms(result.quote));assert.equal(result.quote.placements[1].media_id,secondMediaId);
 const same=await quoteAdPurchase(req({wallet:'different-wallet'}),{...context,prepare:()=>{throw Error('Cannot prepare again');}});
 assert.equal(same.quote.id,result.quote.id);assert.equal(prepared,1);
 await assert.rejects(saveAdDraft(req(combinedPayload),context),e=>e.status===409);
});

test('no combined quote is persisted when a secondary placement is unavailable or changes during RPC',async()=>{
 for(const change of ['disabled','price','duration','secondary_media','secondary_url','secondary_type']){
  const context=await multiContext(),before=Object.keys(context.state.quotes).length;
  const mutate=()=>{const secondary=context.state.campaigns[id].placements[1],rate=context.state.entities['AdPlacementSettings:platform-ad-placements'].placements.find(p=>p.id==='home');if(change==='disabled')rate.enabled=false;if(change==='price')rate.usd_price='99';if(change==='duration')rate.duration_days=365;if(change==='secondary_media')secondary.media_sha256='d'.repeat(64);if(change==='secondary_url')secondary.content_url='/api/uploads/'+mediaId;if(change==='secondary_type')secondary.type='image';};
  await assert.rejects(quoteAdPurchase(req({wallet:'selected-wallet'}),{...context,market:async()=>({}),prepare:async order=>{mutate();return fakePreparation(order);}}),e=>e.status===409);
  assert.equal(Object.keys(context.state.quotes).length,before);assert.equal(context.state.campaigns[id].status,'draft');
 }
 const disabled=await multiContext();disabled.state.entities['AdPlacementSettings:platform-ad-placements'].placements.find(p=>p.id==='home').enabled=false;
 await assert.rejects(quoteAdPurchase(req({wallet:'selected-wallet'}),{...disabled,prepare:()=>{throw Error('Never prepare disabled placement');}}),e=>e.status===409);
});

test('paid multi-placement revisions cannot add or remove locations or extend any purchased period',async()=>{
 const context=await multiContext({paid:true});let c=context.state.campaigns[id];
 await reviewAdCampaign(req({decision:'approve',expected_revision:c.revision},admin),{...context,now});c=context.state.campaigns[id];
 const originalPeriods=c.placements.map(p=>[p.placement,p.usd_amount,p.duration_days,p.schedule_start,p.schedule_end]);
 await reviewAdCampaign(req({decision:'request_changes',expected_revision:c.revision,note:'Clearer wallet image'},admin),{...context,now:now+1000});
 for(const placements of [[combinedPayload.placements[0]],[...combinedPayload.placements,{placement:'system_menu',media_id:mediaId}]])await assert.rejects(saveAdDraft(req({...combinedPayload,placements}),context),e=>e.status===409);
 const replacement=await saveAdDraft(req({...combinedPayload,placements:[{placement:'wallet',media_id:secondMediaId,duration_days:365},{placement:'home',media_id:mediaId,usd_amount:'0'}]}),context);
 assert.deepEqual(replacement.campaign.placements.map(p=>[p.placement,p.usd_amount,p.duration_days,p.schedule_start,p.schedule_end]),originalPeriods);
 assert.equal(adPublicProjection(replacement.campaign,now,'wallet'),null);
 await reviewAdCampaign(req({decision:'approve',expected_revision:replacement.campaign.revision},admin),{...context,now:now+2000});
 assert.deepEqual(context.state.campaigns[id].placements.map(p=>[p.placement,p.usd_amount,p.duration_days,p.schedule_start,p.schedule_end]),originalPeriods);
 assert.equal(context.state.campaigns[id].placements[0].media_id,secondMediaId);
});

test('approval checks paid placement terms, and each feed receives only its own unexpired approved media',async()=>{
 const context=await multiContext({paid:true});const c=context.state.campaigns[id],revision=c.revision;
 c.placements[1].duration_days=365;await assert.rejects(reviewAdCampaign(req({decision:'approve',expected_revision:revision},admin),{...context,now}),e=>e.status===409);
 context.state.campaigns[id].placements[1].duration_days=30;
 await reviewAdCampaign(req({decision:'approve',expected_revision:revision},admin),{...context,now});
 assert.equal((await listApprovedCampaignAds(context.db,'wallet',now))[0].content_url,'/api/uploads/'+mediaId);
 assert.equal((await listApprovedCampaignAds(context.db,'home',now))[0].content_url,'/api/uploads/'+secondMediaId);
 assert.equal((await listApprovedCampaignAds(context.db,'home',now))[0].type,'video');
 assert.deepEqual(await listApprovedCampaignAds(context.db,'system_menu',now),[]);
 assert.deepEqual(await listApprovedCampaignAds(context.db,'wallet',now+7*86400000),[]);
 assert.equal((await listApprovedCampaignAds(context.db,'home',now+7*86400000)).length,1);
 assert.deepEqual(await listApprovedCampaignAds(context.db,'home',now+30*86400000),[]);
});

test('unlocked payment inspection cannot confirm stale secondary media or modified line-item terms',async()=>{
 for(const change of ['media','campaign_terms','quote_terms']){
  const context=await multiContext();const prepared=await quoteAdPurchase(req({wallet:'selected-wallet'}),{...context,market:async()=>({}),prepare:fakePreparation});
  await checkAdPurchase(req({quote_id:prepared.quote.id}),{...context,inspect:async()=>{if(change==='media')context.state.campaigns[id].placements[1].media_sha256='e'.repeat(64);if(change==='campaign_terms')context.state.campaigns[id].placements[1].duration_days=365;if(change==='quote_terms')context.state.quotes[prepared.quote.id].placements[1].usd_amount='0.01';return {state:'paid',signature:'signature'};}});
  assert.equal(context.state.campaigns[id].payment_status,'unpaid');assert.equal(context.state.quotes[prepared.quote.id].status,'prepared');
 }
});

test('legacy pending single-placement payments remain unchanged until confirmed and can still be approved',async()=>{
 const context=database();assert.equal(context.state.campaigns[id].placements,undefined);assert.equal(context.state.quotes[qid].placements,undefined);
 const found=await quoteAdPurchase(req({wallet:'same-wallet'}),context);assert.equal(found.quote.id,qid);assert.equal(found.campaign.placements,undefined);
 await checkAdPurchase(req({quote_id:qid}),{...context,inspect:async()=>({state:'paid',signature:'signature'})});
 await reviewAdCampaign(req({decision:'approve',expected_revision:1},admin),{...context,now});
 assert.equal(adCampaignPlacements(context.state.campaigns[id]).length,1);assert.equal((await listApprovedCampaignAds(context.db,'wallet',now)).length,1);
 assert.equal(context.state.campaigns[id].placements,undefined);
});

test('combined prices exceeding the existing signed-quote limit are rejected before chain preparation',async()=>{
 const context=await multiContext();
 for(const rate of context.state.entities['AdPlacementSettings:platform-ad-placements'].placements)rate.usd_price='999999.99';
 await assert.rejects(quoteAdPurchase(req({wallet:'selected-wallet'}),{...context,prepare:()=>{throw Error('Oversized purchase must not reach chain preparation');}}),e=>e.status===409&&/combined ad price/.test(e.message));
 assert.equal(context.state.campaigns[id].status,'draft');
});

test('public feed applies requested-placement matching to multi campaigns before its database result limit',async()=>{
 let queried=false;
 const db={query:async(sql,args)=>{queried=true;assert.deepEqual(args,['wallet','wallet']);assert.match(sql,/JSON_CONTAINS\(record_json,JSON_OBJECT\('placement',\?\),'\$\.placements'\)/);assert.ok(sql.indexOf('JSON_CONTAINS')<sql.indexOf('LIMIT 100'));return [[]];}};
 assert.deepEqual(await listApprovedCampaignAds(db,'wallet',now),[]);assert.equal(queried,true);
 await assert.rejects(listApprovedCampaignAds(db,'unknown',now),e=>e.status===400);
});
