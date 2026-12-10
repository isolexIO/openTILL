import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router from '../north-subagent-routes.js';
import {validateNorthCompensation} from '../north-compensation.js';
after(()=>pool.end());
const terms={residual_percent:'25.50',upfront_bonus_usd:'150.25',upfront_bonus_duc:'500.75',enabled:true,version:0,agreement_reference:'fixture agreement'};
test('North compensation uses exact cents and basis points and rejects malformed financial inputs',()=>{
 const v=validateNorthCompensation(terms);assert.equal(v.residual_share_bps,2550);assert.equal(v.upfront_bonus_cents,15025);assert.equal(v.upfront_bonus_duc_hundredths,50075);for(const x of [-1,'1.001','1e3',null,true,'1000000000.01'])assert.throws(()=>validateNorthCompensation({...terms,upfront_bonus_duc:x}));
 for(const x of [-1,'-0.01','100.01','NaN','Infinity','1e2','1.001',' 1',null,true])assert.throws(()=>validateNorthCompensation({...terms,residual_percent:x}));
 for(const x of [-1,'-0.01','1000000.01','1.001','NaN',null,true])assert.throws(()=>validateNorthCompensation({...terms,upfront_bonus_usd:x}));
 for(const x of ['true',1,null])assert.throws(()=>validateNorthCompensation({...terms,enabled:x}));
 assert.throws(()=>validateNorthCompensation({...terms,version:'0'}));assert.throws(()=>validateNorthCompensation({...terms,agreement_reference:'x'.repeat(251)}));
 assert.equal(validateNorthCompensation({...terms,residual_percent:'100',upfront_bonus_usd:'0'}).residual_share_bps,10000);
});
test('compensation endpoints enforce admin writes, own-account reads, concurrency and atomic audit without payouts',async()=>{
 const original={query:pool.query,conn:pool.getConnection};let rows=new Map(),audits=[],failAudit=false,defaults={id:1,residual_share_bps:0,upfront_bonus_cents:0,upfront_bonus_duc_hundredths:0,enabled:false,version:0,updated_by:'private-actor'};
 const ambassadors=[{id:'a1',legacy_dealer_id:'d1',name:'Fixture One',status:'active'},{id:'a2',legacy_dealer_id:'d2',name:'Fixture Two',status:'active'},{id:'demo',name:'Demo',is_demo:true},{id:'inactive',status:'suspended'}];
 async function query(sql,v=[]){
  if(sql.startsWith('SELECT * FROM north_default_compensation'))return [[{...defaults}]];
  if(sql.startsWith('UPDATE north_default_compensation')){Object.assign(defaults,{residual_share_bps:v[0],upfront_bonus_cents:v[1],upfront_bonus_duc_hundredths:v[2],enabled:v[3],version:defaults.version+1,updated_by:v[4]});return [{}];}
  if(sql.startsWith('SELECT id,record_json'))return [ambassadors.filter(a=>v.length===1||a.id===v[1]).map(a=>({id:a.id,record_json:JSON.stringify(a)}))];
  if(sql.startsWith('SELECT * FROM north_ambassador_compensation'))return [[...rows.values()].filter(r=>!sql.includes('WHERE')||r.ambassador_id===v[0]).map(r=>({...r}))];
  if(sql.startsWith('INSERT INTO north_ambassador_compensation')){rows.set(v[0],{ambassador_id:v[0],residual_share_bps:v[1],upfront_bonus_cents:v[2],enabled:v[3],agreement_reference:v[4],version:v[5],updated_by:v[6],upfront_bonus_duc_hundredths:v[7]});return [{}];}
  if(sql.includes('INSERT INTO audit_logs')){if(failAudit)throw Error('audit unavailable');audits.push(v);return [{}];}
  throw Error('Unexpected SQL; no payment or entitlement writes allowed: '+sql);
 }
 pool.query=query;pool.getConnection=async()=>{let saved;return {query,beginTransaction:async()=>{saved={rows:structuredClone(rows),audits:structuredClone(audits),defaults:structuredClone(defaults)};},commit:async()=>{},rollback:async()=>{rows=saved.rows;audits=saved.audits;defaults=saved.defaults;},release:()=>{}};};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'fixture-user',role:req.headers['x-role'],profile:{dealer_id:'d1'}};for(const flag of ['merchantPreview','merchantContext','demoSession'])if(req.headers['x-mode']===flag)req[flag]=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.status?e.message:'fixture error'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body={},role,mode){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{}),...(mode?{'x-mode':mode}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{
  for(const n of ['getNorthAmbassadorCompensation','getMyNorthCompensation','saveNorthAmbassadorCompensation','saveNorthDefaultCompensation'])assert.equal((await post(n)).status,401);
  for(const role of ['ambassador','dealer_admin','dealer_staff','merchant_owner','builder','admin'])for(const n of ['getNorthAmbassadorCompensation','saveNorthAmbassadorCompensation','saveNorthDefaultCompensation'])assert.equal((await post(n,{},role)).status,403);
  for(const mode of ['merchantPreview','merchantContext','demoSession'])assert.equal((await post('saveNorthAmbassadorCompensation',{},'super_admin',mode)).status,403);
  for(const mode of ['merchantPreview','merchantContext','demoSession'])assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin',mode)).status,403);
  let publicResponse=await fetch(`http://127.0.0.1:${server.address().port}/api/public/north-ambassador-offer`);let publicData=await publicResponse.json();assert.equal(publicData.offer.enabled,false);assert.equal(publicData.offer.residual_percent,null);assert.equal(JSON.stringify(publicData).includes('private-actor'),false);
  failAudit=true;assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin')).status,500);assert.equal(defaults.version,0);failAudit=false;
  assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin')).status,200);assert.equal(defaults.version,1);
  assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin')).status,409);
  publicResponse=await fetch(`http://127.0.0.1:${server.address().port}/api/public/north-ambassador-offer`);publicData=await publicResponse.json();assert.deepEqual([publicData.offer.residual_percent,publicData.offer.upfront_bonus_usd,publicData.offer.upfront_bonus_duc],['25.50','150.25','500.75']);assert.equal(publicData.offer.agreement_reference,undefined);assert.equal(publicData.offer.updated_by,undefined);
  const inherited=await post('getMyNorthCompensation',{ambassador_id:'a1'},'ambassador');assert.equal(inherited.body.uses_defaults,true);assert.equal(inherited.body.terms.upfront_bonus_duc,'500.75');
  assert.equal((await post('getMyNorthCompensation',{ambassador_id:'a2'},'ambassador')).status,403);
  assert.equal((await post('getMyNorthCompensation',{ambassador_id:'a1'},'merchant_owner')).status,403);
  const overview=await post('getNorthAmbassadorCompensation',{},'super_admin');assert.equal(overview.body.ambassadors.length,2);assert.equal(overview.body.ambassadors[0].terms.configured,false);
  for(const id of ['demo','inactive','missing'])assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:id},'super_admin')).status,403);
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1',residual_percent:'101'},'super_admin')).status,400);
  failAudit=true;assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1'},'super_admin')).status,500);assert.equal(rows.size,0);failAudit=false;
  const saved=await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1'},'super_admin');assert.equal(saved.status,200);assert.equal(saved.body.terms.version,1);assert.equal(saved.body.terms.payment_executed,false);
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1'},'super_admin')).status,409);
  const own=await post('getMyNorthCompensation',{ambassador_id:'a1'},'ambassador');assert.equal(own.body.terms.residual_percent,'25.50');assert.equal(own.body.terms.upfront_bonus_usd,'150.25');assert.equal(rows.has('a2'),false);
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1',version:1,enabled:false},'root_admin')).status,200);assert.equal(rows.get('a1').version,2);assert.equal(rows.get('a1').enabled,false);assert.equal(audits.length,3);assert.equal((await post('getMyNorthCompensation',{ambassador_id:'a1'},'ambassador')).body.terms.enabled,false);assert.equal(defaults.enabled,true);assert.equal((await post('saveNorthDefaultCompensation',{...terms,version:1,enabled:false},'super_admin')).status,200);publicResponse=await fetch(`http://127.0.0.1:${server.address().port}/api/public/north-ambassador-offer`);publicData=await publicResponse.json();assert.equal(publicData.offer.upfront_bonus_duc,null);
 }finally{pool.query=original.query;pool.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
