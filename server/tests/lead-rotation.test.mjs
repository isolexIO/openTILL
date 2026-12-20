import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {mapPlace} from '../admin-map-geography.js';
import {locationId} from '../signup-location.js';
import {get,put} from '../workflow-store.js';
import {directory,nearest,leadState,leadDay,waitingFor,chooseRecipient,contactLocation,dueReason,ensureDistribution,rotateLocked,rotateDue,inspectLeads,myLeadPlace,requireLeadAdmin} from '../lead-distribution.js';
import {publicProspects,prospect} from '../public-lead-prospects.js';
import {deliver} from '../daily-intent.js';

const city='ne-1159147451',place=mapPlace('US',city),day='2026-12-20';
const stamp='2026-11-20T20:00:00.000Z',now=Date.parse(stamp)+30*86400000;
const fixture={business_name:'Merchant fixture',phone:'202-555-0149',country_code:'US',latitude:41.6,longitude:-83.6};
const row={...fixture,status:'new',status_changed_at:stamp,dealer_id:'first',id:'l'};
const members=['first','second','third'].map((id,i)=>({id,name:id,dealer:id,aliases:[id],place:{...place,latitude:place.latitude+i}}));
test('status changes alone reset the inactivity clock, with a strict 30-day cutover',()=>{
 assert.equal(dueReason(row,now),'');assert.equal(dueReason(row,now+1),'unchanged');
 assert.equal(dueReason(leadState(row,{notes:'call',status:'new'}),now+1),'unchanged');
 assert.equal(dueReason(leadState(row,{status:'qualified'},new Date(now).toISOString()),now+1),'');
 assert.equal(dueReason(leadState(row,{status:'dead'}),now),'dead');
 for(const status of ['converted','do_not_contact']){
  const closed=leadState(row,{status});
  assert.equal(dueReason(closed,now+1),'');
  assert.equal(dueReason(leadState(closed,{status:'dead'}),now+1),'');
 }
 for(const status of [null,'',false,'bogus'])assert.throws(()=>leadState(row,{status}));
 assert.equal(leadDay(new Date('2026-12-20T02:00:00Z')),'2026-12-19');
});
test('city-only eligibility, nearest same-country match without distance limit and separate daily slots',()=>{
 const users=[{id:'u',profile:{ambassador_id:'a',dealer_id:'d'}}],records=[{id:'a',record_json:{user_id:'u',legacy_dealer_id:'d'}}];
 const pin=city_id=>[{id:locationId('user:u'),record_json:{subject:'user:u',country:'US',city_id}}];
 assert.equal(directory(users,records).eligible[0].place,null);
 assert.equal(directory(users,records,pin(null)).eligible[0].place,null);
 const roster=directory(users,records,pin(city)).eligible;
 assert.equal(roster[0].place.city,'Toledo');
 assert.equal(waitingFor(roster,[{ambassador_id:'a',dealer_id:'d',day}],day).length,0);
 const contact=contactLocation(fixture);
 assert.equal(nearest([...members].reverse(),contact).id,'first');
 assert.equal(nearest(members,{...contact,country_code:'CA'}),undefined);
 assert.equal(nearest(members,{...contact,latitude:22}).id,'first');
 const recipient=(r,b=new Set())=>chooseRecipient(r,row,new Map([['second',100]]),[],b,contact);
 assert.equal(recipient(members).dealer,'second');
 assert.equal(recipient(members,new Set(['second'])).dealer,'third');
 assert.equal(recipient([members[0]]),undefined);
});
test('public fallback uses contactable business listings with unconfirmed interest and no guessed contacts',async()=>{
 const stop={category:'food',phone:fixture.phone,name:'Merchant fixture',lat:41.6,lon:-83.6,address:'Center'};
 assert.equal(prospect({...stop,phone:''},'OH',day,'map','US'),null);
 const rows=[];
 for await(const item of publicProspects(new Set(),new Set(),[members[0]],{lookup:async()=>[stop],city:async()=>[]}))rows.push(item);
 assert.ok(rows.length);assert(rows[0].prospect_only);assert(rows[0].topic<0);
 assert.match(rows[0].need,/unconfirmed/);
});
test('admin inspection and location access reject other roles and impersonated sessions',async()=>{
 const fake={query:async()=>[[{role:'super_admin',status:'inactive'}]]};
 for(const x of [{user:{role:'admin'}},{user:{role:'ambassador'}},{user:{role:'super_admin'},actor:{}},{user:{role:'super_admin'},demoSession:{}},{user:{role:'super_admin'}}]){
  await assert.rejects(requireLeadAdmin(fake,x),e=>e.status===403);
 }
 await assert.rejects(myLeadPlace(fake,{user:{role:'merchant_owner'},body:{action:'read'}}),e=>e.status===403);
});

test('temporary MySQL only: private business settings, assignments, handoffs, history and owner separation',{skip:process.env.LEAD_TEMP_TEST!=='1'},async()=>{
 const conn=await pool.getConnection();
 const tables=new Set(['users','entity_records','daily_intent_assignments','daily_lead_public','daily_lead_handoffs','ambassador_business_details','audit_logs']);
 const db={beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),query:async(sql,args=[])=>{
  sql=sql.replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE ');
  assert.match(sql,/^(SELECT |CREATE TEMPORARY TABLE|INSERT |UPDATE )/);
  sql=sql.replace(/\b(FROM|JOIN|INTO|^UPDATE|TABLE(?: IF NOT EXISTS)?)\s+([a-z_]\w*)/gi,(_,op,name)=>{
   assert(tables.has(name),name);return op+' temp_lead_'+name;
  });
  assert(sql.includes('temp_lead_'));return conn.query(sql,args);
 }};
 try{
  for(const table of ['users(id VARCHAR(100),status VARCHAR(30),role VARCHAR(30),profile JSON)','entity_records(id VARCHAR(100),entity_name VARCHAR(80),record_json JSON,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,updated_at DATETIME,PRIMARY KEY(entity_name,id))','daily_intent_assignments(day DATE,ambassador_id VARCHAR(100),dealer_id VARCHAR(100),topic BIGINT UNIQUE,author VARCHAR(100) UNIQUE,lead_id CHAR(36),PRIMARY KEY(day,ambassador_id),UNIQUE(day,dealer_id))','audit_logs(user_id VARCHAR(100),action VARCHAR(100),entity_name VARCHAR(80),record_id VARCHAR(100),ip_address VARCHAR(80),details JSON,created_at DATETIME)'])await db.query('CREATE TABLE '+table);
  await ensureDistribution(db);
  const usr=(id,body)=>({user:{id,role:'ambassador'},body,ip:'127.0.0.1'});
  for(const {id} of members.slice(0,2)){
   await db.query("INSERT INTO users VALUES(?,'active','ambassador',?)",[id,JSON.stringify({ambassador_id:id})]);
   await put(db,'Ambassador',{id,user_id:id,name:id});
   const payload={action:'save',country:'US',city_id:city,phone:fixture.phone,street:'Fixture street',version:0};
   const saved=await myLeadPlace(db,usr(id,payload));
   assert(saved.location.includes('Toledo'));assert.equal(saved.phone,fixture.phone);
   await assert.rejects(myLeadPlace(db,usr(id,payload)),e=>e.status===409);
   assert.equal((await myLeadPlace(db,usr(id,{action:'summary'}))).street,undefined);
  }
  const source=async function*(){yield {topic:1,author:'one',business:fixture,reason:'Sample',need:'Sample',date:day};};
  const result=await deliver(db,day,[...members],[],source);
  assert.equal(result.added,1);
  const [[a]]=await db.query('SELECT lead_id FROM daily_intent_assignments');
  const lead=await get(db,'Lead',a.lead_id,true);
  assert.equal(lead.dealer_id,'first');
  const old={...lead,status:'dead',notes:'Private text',activities:[{text:'Original call'}],assigned_staff_id:'private',list_id:'list',email:'personal@example.org'};
  assert.equal(await rotateLocked(db,{...old,id:'fake'}),false);
  await put(db,'Lead',old,true);
  assert.equal(await rotateDue(db),1);
  const after=await get(db,'Lead',a.lead_id);
  assert.equal(after.dealer_id,'second');assert.equal(after.status,'new');assert.equal(after.phone,fixture.phone);
  for(const key of ['email','activities','list_id','assigned_staff_id'])assert.equal(after[key],undefined);
  assert(!after.notes.includes('Private'));
  assert.equal(await rotateDue(db),0);
  await db.query("INSERT INTO users VALUES('root','active','super_admin','{}')");
  const inspect=body=>inspectLeads(db,{user:{role:'super_admin',id:'root'},ip:'127.0.0.1',body});
  assert.equal((await inspect({daily:true})).leads.length,1);
  const detail=await inspect({id:a.lead_id});
  assert.equal(detail.history[0].lead.notes,'Private text');
  assert.equal(detail.owner,'second');
  assert.equal((await db.query('SELECT lead_id FROM daily_intent_assignments'))[0].length,1);
 }finally{conn.destroy();await pool.end();}
});

