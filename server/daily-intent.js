import {leadDay,leadDirectory,nearest,contactLocation,waitingFor,storePublic,ensureDistribution,seedPublic,rotateDue} from './lead-distribution.js';
import {publicProspects} from './public-lead-prospects.js';
import {businessFromSite,declaredSite,original,plain,contactKeys,declaredBusiness} from './intent-business.js';
import {setTimeout as wait} from 'node:timers/promises';

import pool from './db.js';
import { randomUUID } from 'node:crypto';
import { parse, put } from './workflow-store.js';

const site='https://community.shopify.com';

export function qualify(title,body) {
 const text=title+' '+body;
 if(!/\b(POS|point.of.sale|register|card reader|checkout terminal)\b/i.test(text) || !/\b(I|we|our|my|we’ve|I’ve)\b/i.test(body))return null;
 if(/\b(our app|my app|our clients?|my clients?|we built|our solution|feature preview|API|developer|extension targets|affiliate link)\b/i.test(text))return null;
 if(/\b(looking for|evaluating|shopping for|considering|recommend(?:ations?)?|switch(?:ing)?|replace(?:ment)?)\b.{0,70}\b(POS systems?|point.of.sale|new POS|Shopify POS|alternative POS|POS software|a POS|card reader)\b/i.test(text))return 'Evaluating a POS';
 if(/\b(errors?|frustrat\w*|can.?t|cannot|doesn.t work|poor|broke[n]?|unreliable|limitation|issues?|expensive|overcharg\w*|missing|fails?|erroneous|disappearing|critical gap|unable|no longer)\b/i.test(text))return 'Reported POS problem';
 return null;
}
function needFor(reason,subject){
 const areas=[
  [/printer|receipt/i,'receipts and printing'],[/inventor|stock/i,'inventory sync'],
  [/card reader|payment terminal|card terminal/i,'card readers'],[/refund|return|exchange/i,'returns and refunds'],
  [/cash drawer|till balance/i,'cash drawer management'],[/fees?|expensive|price increase/i,'processing costs'],
  [/loyalty|rewards?|gift card/i,'loyalty or gift cards'],[/checkout|payment|transaction/i,'checkout and payments'],
  [/offline|disconnect|connectivity/i,'offline operation'],[/report/i,'sales reporting'],
 ];
 const area=areas.find(([pattern])=>pattern.test(subject))?.[1];
 return reason+(area?' · '+area:'');
}
const recentlyRead=new Map();
let nextRead=0;
async function json(path){
 const hit=recentlyRead.get(path);
 if(hit&&hit.until>Date.now())return hit.data;
 await wait(Math.max(0,nextRead-Date.now()));
 nextRead=Date.now()+550;
 const res=await fetch(site+path,{redirect:'error',headers:{'User-Agent':'openTILL-Intent/2.0 (+https://main.opentill.io/Contact)'},signal:AbortSignal.timeout(12000)});
 if(!res.ok){await res.body?.cancel();if(res.status===429)throw Object.assign(Error('Rate limited'),{code:'RATE_LIMIT'});return null;}
 const chunks=[];let n=0;
 for await(const buf of res.body){n+=buf.length;if(n>2500000)return null;chunks.push(buf);}
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(recentlyRead.size>=90)recentlyRead.delete(recentlyRead.keys().next().value);
 if(path.startsWith('/t/')||path.startsWith('/u/'))recentlyRead.set(path,{data,until:Date.now()+6*3600000});
 return data;
}
async function optional(read,path){
 try{return await read(path);}catch(e){if(e.code==='RATE_LIMIT')throw e;return null;}
}
const closed=t=>!t||t.pinned||t.closed||t.archived||t.has_accepted_answer||t.accepted_answer||t.deleted_at||t.visible===false;
export async function findMerchant(id,{read=json,resolve=businessFromSite,expectedAuthor,used=new Set(),since=Date.now()-45*86400000}={}){
 if(!Number.isSafeInteger(id)||id<1)return null;
 const full=await optional(read,'/t/'+id+'.json');
 if(closed(full)||full.id!==id)return null;
 const posts=full.post_stream?.posts;
 const p=posts?.find(post=>post.post_number===1);
 const time=Date.parse(p?.created_at);
 if(!p||p.hidden||p.deleted_at||p.moderator||p.admin||!Number.isFinite(time)||time<since||time>Date.now()||
    !/^[\w.-]{1,100}$/.test(p.username||'')||used.has(p.username.toLowerCase())||
    expectedAuthor&&expectedAuthor.toLowerCase()!==p.username.toLowerCase())return null;
 const body=plain(original(p.cooked)),title=plain(full.title);
 const reason=qualify(title,body);
 if(!reason||/\b(no solicitations?|no sales|do not contact|don't contact|not looking (?:for|to)|my customer|our customer|my client|our client|on behalf of)\b/i.test(body))return null;
 const own=posts.filter(x=>x.username===p.username&&x.user_id===p.user_id&&!x.hidden&&!x.deleted_at).slice(0,6).map(x=>x.cooked);
 const profile=(await optional(read,'/u/'+encodeURIComponent(p.username)+'.json'))?.user;
 if(profile&&(profile.username!==p.username||profile.id!==p.user_id||profile.moderator||profile.admin))return null;
 const url=declaredSite(own,profile||{});
 const business=url?await resolve(url).catch(()=>null):declaredBusiness(p.cooked);
 if(!business?.business_name||(!business.phone&&!business.email))return null;
 return {topic:id,author:p.username,reason,need:needFor(reason,title+' '+body),date:p.created_at.slice(0,10),business};
}
export function suppliedFields(item){
 return {...item.business,...(item.prospect_only?{prospect_only:true}:{}),contact_name:'',source:'pos_intent',tags:[item.reason],intent_date:item.date,
  intent_summary:item.need,contact_checked_at:new Date().toISOString(),notes:item.need+' · '+item.date};
}
export async function* candidates(usedAuthors,usedTopics,read=json,resolve=businessFromSite){
 const since=Date.now()-45*86400000,after=new Date(since).toISOString().slice(0,10);
 const paths=['/c/retail-point-of-sale/180/l/latest.json?order=created&page=0',
   ...['POS','"point of sale"','"card reader"'].map(q=>'/search.json?q='+encodeURIComponent(q+' in:first after:'+after+' order:latest')),
   '/c/retail-point-of-sale/180/l/latest.json?order=created&page=1','/c/retail-point-of-sale/180/l/latest.json?order=created&page=2'];
 const seen=new Set(usedTopics);
 let remaining=45,live=false;
 for(const path of paths){
  const listing=await optional(read,path);
  const topics=listing?.topic_list?.topics||listing?.topics;
  if(!Array.isArray(topics))continue;
  live=true;
  for(const t of topics){
   if(closed(t)||!Number.isSafeInteger(t.id)||seen.has(t.id)||!(Date.parse(t.created_at)>=since))continue;
   seen.add(t.id);
   if(remaining--<=0)return;
   const item=await findMerchant(t.id,{read,resolve,used:usedAuthors,since});
   if(item)yield item;
  }
 }
 if(!live)throw Object.assign(Error('No listings available'),{code:'SOURCE_UNAVAILABLE'});
}
export async function deliver(db,day,waiting,history,source=candidates){
 const authors=new Set(history.map(h=>h.author.toLowerCase())),topics=new Set(history.map(h=>Number(h.topic)));
 const [existing]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Lead'");
 const [origins]=await db.query('SELECT contact_json FROM daily_lead_public');
 const keys=new Set([...existing.flatMap(row=>contactKeys(parse(row.record_json))),...origins.flatMap(row=>contactKeys(parse(row.contact_json)))]);
 let added=0;
 for await(const item of source(authors,topics,waiting)){
  if(!waiting.length)break;
  const business=item.business;
  if(!business?.business_name||(!business.email&&!business.phone)||authors.has(item.author.toLowerCase())||topics.has(item.topic))continue;
  const identifiers=contactKeys(business);
  if(!identifiers.length||identifiers.some(k=>keys.has(k)))continue;
  const place=contactLocation(business);
  const who=nearest(waiting,place),leadId=randomUUID();
  if(!who)continue;
  if(leadDay()!==day&&source===sources)break;
  await db.beginTransaction();
  try{
   // Recheck eligibility and a saved location after slow external lookups.
   if(source===sources){
    const current=(await leadDirectory(db)).eligible.find(x=>x.id===who.id&&x.dealer===who.dealer);
    if(!current?.place||current.place.key!==who.place.key){await db.rollback();continue;}
   }
   await db.query('INSERT INTO daily_intent_assignments(day,ambassador_id,dealer_id,topic,author,lead_id) VALUES(?,?,?,?,?,?)',[day,who.id,who.dealer,item.topic,item.author,leadId]);
   const stamp=new Date().toISOString();
   const lead=await put(db,'Lead',{...suppliedFields(item),id:leadId,dealer_id:who.dealer,status:'new',status_changed_at:stamp,assigned_at:stamp});
   await storePublic(db,lead);
   await db.commit();
  }catch(e){await db.rollback();throw e;}
  for(const k of identifiers)keys.add(k);
  authors.add(item.author.toLowerCase());topics.add(item.topic);
  waiting.splice(waiting.indexOf(who),1);added++;if(!waiting.length)break;
 }
 return {added,pending:waiting.length};
}


export async function* sources(authors,topics,waiting){
 try{yield* candidates(authors,topics);}
 catch(e){console.warn('POS intent unavailable. Trying the public business directory.',e.code||'unavailable');}
 if(waiting.length)yield* publicProspects(authors,topics,waiting);
}

export async function runDailyIntent(){
 const db=await pool.getConnection();let locked=false;
 try{
  const [[l]]=await db.query("SELECT GET_LOCK('opentill_daily_intent',0) acquired");locked=Number(l.acquired)===1;if(!locked)return;
  await db.query("CREATE TABLE IF NOT EXISTS daily_intent_assignments (day DATE NOT NULL, ambassador_id VARCHAR(100) NOT NULL, dealer_id VARCHAR(100) NOT NULL, topic BIGINT NOT NULL UNIQUE, author VARCHAR(100) NOT NULL UNIQUE, lead_id CHAR(36) NOT NULL, PRIMARY KEY(day,ambassador_id), UNIQUE(day,dealer_id), INDEX(lead_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  await ensureDistribution(db);
  await seedPublic(db);
  const moved=await rotateDue(db);
  const day=leadDay();
  const [history]=await db.query("SELECT ambassador_id,dealer_id,topic,author,DATE_FORMAT(day,'%Y-%m-%d') day FROM daily_intent_assignments ORDER BY day");
  const {eligible}=await leadDirectory(db);
  const waiting=waitingFor(eligible.filter(w=>w.place),history,day);
  const result=waiting.length?await deliver(db,day,waiting,history,sources):{added:0,pending:0};
  return {...result,moved,paused:eligible.filter(w=>!w.place).length};
 }finally{try{if(locked)await db.query("SELECT RELEASE_LOCK('opentill_daily_intent')");}finally{db.release();}}
}
export function startDailyIntent(){
 const tick=()=>runDailyIntent().then(r=>{if(r&&(r.added||r.pending||r.moved))console.log('Daily POS intent',r);}).catch(e=>console.error('Daily POS intent retry scheduled',e.code||e.name));
 tick();setInterval(tick,3600000).unref();
}

