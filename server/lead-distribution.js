import {locationId} from './signup-location.js';
import {mapPlace,recordedMapPlace,recognizedCountry} from './admin-map-geography.js';
import {randomUUID} from 'node:crypto';
import {parse,put,get,fail,audit,text} from './workflow-store.js';
import {contactKeys,earlierIntent} from './intent-business.js';

const dayMs=86400000;
const statuses=new Set(['new','contacted','qualified','proposal_sent','converted','lost','dead','do_not_contact']);
export const leadDay=(at=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
export function leadState(old,patch,now=new Date().toISOString()){
 const status=patch.status===undefined?(old.status||'new'):patch.status;
 if(!statuses.has(status))throw fail(400,'Invalid lead status');
 const previous=old.status_changed_at||old.updated_date||old.created_date;
 return {...old,...patch,status,status_changed_at:old.status===status&&previous?previous:now,
  ...(status==='converted'?{converted_at:old.converted_at||now}:{}),
  ...(status==='do_not_contact'?{do_not_contact:true}:{})};
}
export function dueReason(lead,now=Date.now()){
 if(!lead||lead.is_demo||lead.demo_session_id||lead.is_deleted||lead.do_not_contact||lead.opted_out||lead.unsubscribed||
    lead.converted_at||lead.merchant_id||lead.converted_merchant_id||lead.earned_amount>0||lead.status==='converted'||lead.status==='do_not_contact'||
    !statuses.has(lead.status)||earlierIntent(lead))return '';
 if(lead.status==='dead')return 'dead';
 const since=Date.parse(lead.status_changed_at||lead.updated_date||lead.created_date);
 return Number.isFinite(since)&&now-since>30*dayMs?'unchanged':'';
}
export async function ensureDistribution(db){
 await db.query("CREATE TABLE IF NOT EXISTS ambassador_business_details(user_id CHAR(36) PRIMARY KEY,details JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
 await db.query("CREATE TABLE IF NOT EXISTS daily_lead_public (lead_id CHAR(36) PRIMARY KEY, contact_json JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
 await db.query("CREATE TABLE IF NOT EXISTS daily_lead_handoffs (id CHAR(36) PRIMARY KEY,lead_id CHAR(36) NOT NULL,from_dealer VARCHAR(100) NOT NULL,to_dealer VARCHAR(100) NOT NULL,reason VARCHAR(20) NOT NULL,previous_json JSON NOT NULL,created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),INDEX lead_time(lead_id,created_at), INDEX recipient(to_dealer,created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
export function contactLocation(business){
 const {country_code,latitude,longitude}=business;
 if(country_code&&mapPlace(country_code)&&Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180)
  return {country_code,latitude,longitude};
 const parts=text(business.address,500).split(',').map(x=>x.trim()).filter(Boolean);
 if(parts.length<2)return null;
 const country=recognizedCountry(parts.at(-1));
 if(!country)return null;
 const place=recordedMapPlace({country,city:parts[0],state:parts.length>2?parts[1]:''});
 return place?.precision==='city'?place:null;
}
export function distance(a,b){
 if(!a||!b||!a.country_code||a.country_code!==b.country_code)return Infinity;
 const rad=Math.PI/180;
 const d=Math.sin((a.latitude-b.latitude)*rad/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((a.longitude-b.longitude)*rad/2)**2;
 return Number.isFinite(d)?d:Infinity;
}
export function nearest(people,place){
 return people.filter(p=>Number.isFinite(distance(p.place,place))).sort((a,b)=>distance(a.place,place)-distance(b.place,place))[0];
}
export function directory(users,records,locations=[]){
 const pins=new Map(locations.map(r=>[r.id,parse(r.record_json)]));
 const eligible=[],names=new Map(),seen=new Set();
 const owners=users.map(u=>({...u,p:parse(u.profile)})).filter(u=>!u.p.is_demo&&!u.p.demo_session_id);
 for(const row of records){
  const a=parse(row.record_json),id=row.id,aliases=[id,a.legacy_dealer_id].filter(Boolean);
  const name=text(a.business_name||a.name||a.full_name,160)||id;
  for(const key of aliases)names.set(key,name);
  if(a.is_demo||a.demo_session_id||a.is_deleted||!['active','approved'].includes(String(a.status||'active').toLowerCase()))continue;
  const u=owners.find(({id:uid,p})=>(!a.user_id||a.user_id===uid)&&
   (uid===a.user_id||aliases.includes(p.ambassador_id||p.dealer_id))&&
   (!p.ambassador_id||aliases.includes(p.ambassador_id)));
  const dealer=u?.p.dealer_id||u?.p.ambassador_id;
  if(!dealer||seen.has(dealer)||seen.has(u.id)||seen.has(id))continue;
  seen.add(dealer);seen.add(u.id);seen.add(id);names.set(dealer,name);
  const subject='user:'+u.id,override=pins.get(locationId(subject));
  const saved=override?override.subject===subject&&mapPlace(override.country,override.city_id):null;
  const place=saved?.precision==='city'?saved:null;
  eligible.push({id,dealer,name,place,aliases:[...new Set([...aliases,dealer])]});
 }
 return {eligible,names};
}
export async function leadDirectory(db){
 const [users]=await db.query("SELECT id,profile FROM users WHERE status='active' AND role IN ('ambassador','dealer_admin') ORDER BY id");
 const [records]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' ORDER BY id");
 const [pins]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='AdminMapLocation'");
 return directory(users,records,pins);
}
export function waitingFor(eligible,history,day){
 const served=new Set(history.filter(r=>r.day===day).flatMap(r=>[r.ambassador_id,r.dealer_id]));
 const last=new Map(history.map(r=>[r.ambassador_id,r.day]));
 return eligible.filter(w=>!w.aliases.some(k=>served.has(k))).sort((a,b)=>(last.get(a.id)||'').localeCompare(last.get(b.id)||''));
}
export function publicFields(lead){
 const row={};
 for(const k of ['business_name','website','phone','email','address','business_type','contact_source','intent_date','intent_summary','contact_checked_at','prospect_only'])
  if(typeof lead[k]==='string')row[k]=lead[k].slice(0,500);
 row.source='pos_intent';
 if(lead.prospect_only===true)row.prospect_only=true;
 const place=contactLocation(lead);
 if(place)Object.assign(row,{country_code:place.country_code,latitude:place.latitude,longitude:place.longitude});
 return row;
}
export async function storePublic(db,lead){
 await db.query('INSERT IGNORE INTO daily_lead_public(lead_id,contact_json) VALUES(?,?)',[lead.id,JSON.stringify(publicFields(lead))]);
}
export async function seedPublic(db){
 // Imported labels are never authority. Only untouched, contact-checked legacy deliveries qualify.
 const [rows]=await db.query("SELECT e.id,e.record_json FROM entity_records e JOIN daily_intent_assignments a ON a.lead_id=BINARY e.id LEFT JOIN daily_lead_public p ON p.lead_id=BINARY e.id WHERE e.entity_name='Lead' AND p.lead_id IS NULL");
 for(const r of rows){
  const lead={...parse(r.record_json),id:r.id};
  if(lead.contact_checked_at&&lead.created_date&&lead.created_date===lead.updated_date&&lead.business_name&&(lead.phone||lead.email))await storePublic(db,lead);
 }
}
export function chooseRecipient(eligible,old,counts,history,blocked,place){
 const previous=new Set(history.flatMap(h=>[h.from_dealer,h.to_dealer]));
 return eligible.filter(w=>Number.isFinite(distance(w.place,place))&&!w.aliases.some(d=>[old.dealer_id,old.ambassador_id].includes(d)||blocked.has(d)))
  .sort((a,b)=>distance(a.place,place)-distance(b.place,place)||Number(previous.has(a.dealer))-Number(previous.has(b.dealer))||
    (counts.get(a.dealer)||0)-(counts.get(b.dealer)||0)||a.id.localeCompare(b.id))[0];
}
// Caller holds a FOR UPDATE lock on this lead until both the audit and handoff commit.
export async function rotateLocked(db,lead,now=Date.now()){
 const reason=dueReason(lead,now);
 if(!reason)return false;
 const [[origin]]=await db.query('SELECT p.contact_json FROM daily_intent_assignments a JOIN daily_lead_public p ON p.lead_id=BINARY a.lead_id WHERE a.lead_id=?',[lead.id]);
 if(!origin)return false;
 const contact=publicFields(parse(origin.contact_json)),keys=contactKeys(contact);
 if(!contact.business_name||(!contact.email&&!contact.phone)||!keys.length)return false;
 const {eligible}=await leadDirectory(db);
 const [history]=await db.query('SELECT from_dealer,to_dealer FROM daily_lead_handoffs WHERE lead_id=?',[lead.id]);
 const [stats]=await db.query('SELECT to_dealer,COUNT(*) AS n FROM daily_lead_handoffs GROUP BY to_dealer');
 const [others]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Lead' AND id<>?",[lead.id]);
 const blocked=new Set();
 for(const row of others){
  const other=parse(row.record_json);
  if(!contactKeys(other).some(k=>keys.includes(k)))continue;
  if(other.status==='converted'||other.converted_at||other.status==='do_not_contact'||other.do_not_contact||other.opted_out)return false;
  blocked.add(other.dealer_id||other.ambassador_id);
 }
 const to=chooseRecipient(eligible,lead,new Map(stats.map(s=>[s.to_dealer,Number(s.n)])),history,blocked,contactLocation(contact));
 if(!to||!lead.dealer_id)return false;
 const stamp=new Date(now).toISOString();
 await db.query('INSERT INTO daily_lead_handoffs (id,lead_id,from_dealer,to_dealer,reason,previous_json) VALUES(?,?,?,?,?,?)',
  [randomUUID(),lead.id,lead.dealer_id,to.dealer,reason,JSON.stringify(lead)]);
 await put(db,'Lead',{...contact,id:lead.id,dealer_id:to.dealer,status:'new',created_date:stamp,status_changed_at:stamp,
  reassigned_at:stamp,assigned_at:stamp,notes:contact.intent_summary||''},true);
 await audit(db,{ip:null},'lead.reassigned','Lead',lead.id,{from:lead.dealer_id,to:to.dealer,reason});
 return true;
}
export async function rotateDue(db){
 const [rows]=await db.query("SELECT e.id,e.record_json FROM entity_records e JOIN daily_intent_assignments a ON a.lead_id=BINARY e.id JOIN daily_lead_public p ON p.lead_id=BINARY e.id WHERE e.entity_name='Lead' ORDER BY e.id");
 let moved=0;
 for(const row of rows){
  if(!dueReason(parse(row.record_json)))continue;
  await db.beginTransaction();
  try{
   const current=await get(db,'Lead',row.id,true);
   if(current&&await rotateLocked(db,current))moved++;
   await db.commit();
  }catch(e){await db.rollback();throw e;}
 }
 return moved;
}
export async function requireLeadAdmin(db,req){
 const u=req.user,p=parse(u?.profile);
 if(!['root_admin','super_admin'].includes(u?.role)||u.demo_session||u.is_impersonating||u.is_demo||p.is_demo||p.demo_session_id||
    req.actor||req.merchantPreview||req.merchantContext||req.demoSession)throw fail(403,'Direct Super Admin sign-in required');
 const [[live]]=await db.query('SELECT role,status,profile FROM users WHERE id=?',[u.id]);
 if(live?.status!=='active'||live.role!==u.role||parse(live.profile).is_demo||parse(live.profile).demo_session_id)throw fail(403,'Active Super Admin sign-in required');
}
export async function inspectLeads(db,req){
 await requireLeadAdmin(db,req);
 const {names,eligible}=await leadDirectory(db),b=req.body||{};
 const owner=key=>names.get(key)||key||'Unassigned';
 if(b.id){
  const lead=await get(db,'Lead',b.id);
  if(!lead)throw fail(404,'Lead not found');
  const [records]=await db.query('SELECT from_dealer,to_dealer,reason,previous_json,created_at FROM daily_lead_handoffs WHERE lead_id=? ORDER BY created_at DESC',[lead.id]);
  await audit(db,req,'lead.inspect','Lead',lead.id);
  return {success:true,lead,owner:owner(lead.dealer_id||lead.ambassador_id),history:records.map(r=>({from:owner(r.from_dealer),to:owner(r.to_dealer),reason:r.reason,at:r.created_at,lead:parse(r.previous_json)}))};
 }
 const day=leadDay();
 const [today]=await db.query('SELECT ambassador_id,dealer_id FROM daily_intent_assignments WHERE day=?',[day]);
 const waiting=waitingFor(eligible,today.map(r=>({...r,day})),day);
 const offset=Number(b.offset??0);
 if(!Number.isSafeInteger(offset)||offset<0)throw fail(400,'Invalid lead page');
 const q=text(b.search,120).toLowerCase(),dealer=text(b.dealer,100),status=text(b.status,35),daily=b.daily===true;
 const [rows]=await db.query("SELECT e.id,e.record_json,a.lead_id,p.lead_id AS ready FROM entity_records e LEFT JOIN daily_intent_assignments a ON a.lead_id=BINARY e.id LEFT JOIN daily_lead_public p ON p.lead_id=BINARY e.id WHERE e.entity_name='Lead' AND (?='' OR LOCATE(?,LOWER(CAST(e.record_json AS CHAR)))>0) AND (?='' OR JSON_UNQUOTE(COALESCE(JSON_EXTRACT(e.record_json,'$.dealer_id'),JSON_EXTRACT(e.record_json,'$.ambassador_id')))=?) AND (?='' OR JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.status'))=?) AND (?=0 OR a.lead_id IS NOT NULL) ORDER BY e.created_at DESC,e.id DESC LIMIT 51 OFFSET ?",[q,q,dealer,dealer,status,status,daily?1:0,offset]);
 const [[{n}]]=await db.query("SELECT COUNT(*) AS n FROM entity_records WHERE entity_name='Lead'");
 return {success:true,total:Number(n),day,eligible:eligible.length,waiting:waiting.filter(w=>w.place).map(w=>w.name),missing:eligible.filter(w=>!w.place).map(w=>w.name),territories:eligible.map(w=>({name:w.name,pending:waiting.includes(w),city:w.place?.city,region:w.place?.region,country:w.place?.country})),more:rows.length>50,
  owners:[...names].filter(([id])=>!eligible.some(x=>x.dealer!==id&&x.aliases.includes(id))).map(([id,name])=>({id,name})),leads:rows.slice(0,50).map(r=>{
   const l=parse(r.record_json),key=l.dealer_id||l.ambassador_id;
   return {id:r.id,business:text(l.business_name,200)||'Unnamed lead',owner:owner(key),status:text(l.status,40)||'new',source:text(l.source,80),
    contact:text(l.email,254)||text(l.phone,50),daily:!!r.lead_id,prospect:l.prospect_only===true,missing:earlierIntent(l),
    since:l.status_changed_at||l.updated_date||l.created_date,reason:r.ready?dueReason(l):'',reassigned:l.reassigned_at};
  })};
}


export async function myLeadPlace(db,req){
 const user=req.user||{},body=req.body||{};
 if(!['ambassador','dealer_admin'].includes(user.role)||user.is_impersonating||user.is_demo||user.demo_session||req.demoSession||req.actor||req.merchantContext||req.merchantPreview)throw fail(403,'Sign in directly as the ambassador');
 if(!['read','summary','save'].includes(body.action))throw fail(400,'Invalid request');
 const [[fresh]]=await db.query("SELECT role,status,profile FROM users WHERE id=? FOR UPDATE",[user.id]);
 const profile=parse(fresh?.profile);
 if(fresh?.role!==user.role||fresh.status!=='active'||profile.is_demo||profile.demo_session_id||!(profile.dealer_id||profile.ambassador_id))throw fail(403,'Active ambassador required');
 const subject='user:'+user.id,id=locationId(subject);
 const [[old]]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='AdminMapLocation' AND id=? FOR UPDATE",[id]);
 let entry=old?parse(old.record_json):null;
 const [[prior]]=await db.query('SELECT details FROM ambassador_business_details WHERE user_id=? FOR UPDATE',[user.id]);
 let details=parse(prior?.details);
 if(body.action==='save'){
  const expected=Number(entry?.version||0);
  if(body.version!==expected)throw fail(409,'Location changed. Reload before saving.');
  if(!Object.hasOwn(body,'country')||!Object.hasOwn(body,'city_id')||
   (body.country!==null&&!mapPlace(body.country))||(body.city_id!==null&&mapPlace(body.country,body.city_id)?.precision!=='city'))throw fail(400,'Choose a listed city and country.');
  const clean={};
  for(const [key,max] of Object.entries({phone:32,street:160,unit:60,postal_code:20,region:90})){
   const v=body[key]??'';
   if(typeof v!=='string'||v.length>max||/[\x00-\x1f<>]/.test(v))throw fail(400,'Check the address and phone fields.');
   clean[key]=v.trim();
  }
  if(clean.phone&&(!/^\+?[\d.() -]+$/.test(clean.phone)||!/^\d{7,15}$/.test(clean.phone.replace(/\D/g,''))))throw fail(400,'Enter a valid business phone number.');
  details=clean;
  entry={id,subject,country:body.country,city_id:body.city_id,source:'ambassador',version:expected+1,updated_at:new Date().toISOString()};
  await put(db,'AdminMapLocation',entry,!!old);
  await db.query("INSERT INTO ambassador_business_details(user_id,details) VALUES(?,?) ON DUPLICATE KEY UPDATE details=VALUES(details)",[user.id,JSON.stringify(details)]);
  await audit(db,req,'ambassador.business.saved','AdminMapLocation',id,{version:entry.version,city_selected:!!entry.city_id});
 }
 const place=entry?mapPlace(entry.country,entry.city_id):null;
 const location=place?.precision==='city'?[place.city,place.region,place.country].filter(Boolean).join(', '):null;
 if(body.action==='summary')return {success:true,location};
 return {...details,success:true,location,version:Number(entry?.version||0),country:entry?.country||null,city_id:entry?.city_id||null,region:details.region||place?.region||''};
}

