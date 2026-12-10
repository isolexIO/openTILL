import pool from './db.js';
import { randomUUID } from 'node:crypto';
import { parse, put } from './workflow-store.js';

const site='https://community.shopify.com';
const active = record => !record.is_demo && !record.demo_session_id && !record.is_deleted && ['active','approved'].includes(String(record.status || 'active').toLowerCase());
const plain = html => String(html || '').replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
export function qualify(title,body) {
 const text=title+' '+body;
 if(!/\b(POS|point.of.sale|register|card reader|checkout terminal)\b/i.test(text) || !/\b(I|we|our|my|we’ve|I’ve)\b/i.test(body))return null;
 if(/\b(our app|my app|our clients?|my clients?|we built|our solution|feature preview|API|developer|extension targets|affiliate link)\b/i.test(text))return null;
 if(/\b(looking for|evaluating|shopping for|considering|recommend(?:ations?)?|switch(?:ing)?|replace(?:ment)?)\b.{0,70}\b(POS system|point.of.sale|new POS|Shopify POS|alternative POS)\b/i.test(text))return 'Evaluating a POS';
 if(/\b(errors?|frustrat\w*|can.?t|cannot|doesn.t work|poor|broke[n]?|unreliable|limitation|issues?|expensive|overcharg\w*|missing|fails?|erroneous|disappearing|critical gap|unable|no longer)\b/i.test(text))return 'Reported POS problem';
 return null;
}
async function json(path){
 const res=await fetch(site+path,{headers:{'User-Agent':'openTILL-Intent/1.0 (+https://main.opentill.io/Contact)'},signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error('Community HTTP '+res.status);
 return res.json();
}
async function* candidates(usedAuthors,usedTopics){
 const cutoff=Date.now()-45*86400000;
 for(let page=0;page<3;page++){
  const listing=await json('/c/retail-point-of-sale/180/l/latest.json?order=created&page='+page);
  const topics=listing.topic_list.topics;
  for(const topic of topics){
   if(topic.pinned||topic.closed||topic.archived||topic.has_accepted_answer||Date.parse(topic.created_at)<cutoff||usedTopics.has(topic.id))continue;
   const full=await json('/t/'+Number(topic.id)+'.json');
   const p=full.post_stream.posts.find(post=>post.post_number===1);
   if(!p||p.deleted_at||p.hidden||p.moderator||p.admin||!p.username||full.has_accepted_answer||usedAuthors.has(p.username.toLowerCase()))continue;
   const reason=qualify(full.title,plain(p.cooked));
   if(reason)yield {topic:topic.id,author:p.username,title:plain(full.title),date:p.created_at.slice(0,10),reason,url:site+'/t/'+topic.id+'/1'};
  }
  if(!topics.length||Date.parse(topics.at(-1).created_at)<cutoff)return;
 }
}
export async function runDailyIntent(){
 const db=await pool.getConnection();let locked=false;
 try{
  const [[l]]=await db.query("SELECT GET_LOCK('opentill_daily_intent',0) acquired");locked=!!l.acquired;if(!locked)return;
  await db.query(`CREATE TABLE IF NOT EXISTS daily_intent_assignments (
    day DATE NOT NULL, ambassador_id VARCHAR(100) NOT NULL, dealer_id VARCHAR(100) NOT NULL,
    topic BIGINT NOT NULL UNIQUE, author VARCHAR(100) NOT NULL UNIQUE, lead_id CHAR(36) NOT NULL,
    PRIMARY KEY(day,ambassador_id), UNIQUE(day,dealer_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const [users]=await db.query("SELECT id,profile FROM users WHERE status='active' AND role IN ('ambassador','dealer_admin')");
  const [records]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' ORDER BY id");
  const [history]=await db.query("SELECT ambassador_id,dealer_id,topic,author,DATE_FORMAT(day,'%Y-%m-%d') day FROM daily_intent_assignments ORDER BY day");
  const served=new Set(history.filter(r=>r.day===day).flatMap(r=>[r.ambassador_id,r.dealer_id]));
  const last=new Map(history.map(r=>[r.ambassador_id,r.day]));
  const waiting=[];
  for(const {id,record_json} of records){
   const a=parse(record_json);if(!active(a)||served.has(id))continue;
   const user=users.find(u=>{const p=parse(u.profile);return (!a.user_id||a.user_id===u.id)&&(u.id===a.user_id||[id,a.legacy_dealer_id].filter(Boolean).includes(p.ambassador_id||p.dealer_id));});
   if(!user)continue;
   const profile=parse(user.profile),dealer=profile.dealer_id||profile.ambassador_id;
   if(dealer&&!served.has(dealer)){waiting.push({id,dealer});served.add(dealer);}
  }
  waiting.sort((a,b)=>(last.get(a.id)||'').localeCompare(last.get(b.id)||''));
  if(!waiting.length)return {added:0,pending:0};
  const authors=new Set(history.map(r=>r.author.toLowerCase())),topics=new Set(history.map(r=>Number(r.topic)));
  let added=0;
  for await(const item of candidates(authors,topics)){
   const who=waiting[0],leadId=randomUUID();
   await db.beginTransaction();
   try{
    await db.query('INSERT INTO daily_intent_assignments(day,ambassador_id,dealer_id,topic,author,lead_id) VALUES(?,?,?,?,?,?)',[day,who.id,who.dealer,item.topic,item.author,leadId]);
    await put(db,'Lead',{id:leadId,dealer_id:who.dealer,status:'new',source:'pos_intent',business_name:item.title,
     contact_name:'@'+item.author,tags:[item.reason],intent_url:item.url,intent_date:item.date,
     notes:item.reason+' · Shopify Community · '+item.date+'. '+item.title});
    await db.commit();
   }catch(e){await db.rollback();throw e;}
   authors.add(item.author.toLowerCase());waiting.shift();added++;if(!waiting.length)break;
  }
  return {added,pending:waiting.length};
 }finally{try{if(locked)await db.query("SELECT RELEASE_LOCK('opentill_daily_intent')");}finally{db.release();}}
}
export function startDailyIntent(){
 const tick=()=>runDailyIntent().then(r=>{if(r&&(r.added||r.pending))console.log('Daily POS intent',r);}).catch(e=>console.error('Daily POS intent retry scheduled',e.code||e.name));
 tick();setInterval(tick,3600000).unref();
}
