// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test,after} from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import pool from '../db.js';import {northStore} from '../north-store.js';import router from '../north-management-routes.js';
after(async()=>{await pool.end();await northStore.end();});
test('North referral reservation enforces ownership, approved child agent, immutable assignment and atomic audit',async()=>{
 const original={query:pool.query,nquery:northStore.query,conn:northStore.getConnection};
 let m={id:'m1',business_name:'Fixture shop',status:'active',ambassador_id:'a1',dealer_id:'a1'},sub=null,profile=null,requests=0,audits=0,failAudit=false;
 pool.query=async(sql,v)=>{assert.ok(sql.includes('entity_records'));return v?.at(-1)==='m1'?[[{record_json:JSON.stringify(m)}]]:[[]];};
 northStore.query=async(sql)=>{if(sql.includes('FROM payment_availability_settings'))return [[{card_status:'coming_soon',version:0}]];assert.ok(sql.includes('north_merchant_configs'));return [[]];};
 northStore.getConnection=async()=>{let prior;return {beginTransaction:async()=>{prior={m:structuredClone(m),requests,audits};},commit:async()=>{},rollback:async()=>{({m,requests,audits}=prior);},release:()=>{},query:async(sql,v)=>{
  if(sql.includes("entity_name='Merchant'")){if(sql.startsWith('UPDATE')){m=JSON.parse(v[0]);return [{}];}return [[{record_json:JSON.stringify(m)}]];}
  if(sql.includes("entity_name='Ambassador'"))return [[{id:'a1',record_json:{slug:'alice',status:'active'}}]];
  if(sql.includes('north_agent_program'))return [[{parent_agent_id:'424242'}]];
  if(sql.includes('ambassador_appsubmit_profiles'))return [profile?[profile]:[]];
  if(sql.includes('north_subagent_accounts'))return [sub?[sub]:[]];
  if(sql.startsWith('INSERT INTO north_merchant_configs')){requests++;return [{}];}
  if(sql.includes('audit_logs')){if(failAudit)throw Error('Audit unavailable');audits++;return [{}];}
  throw Error('Unexpected test query');
 }};};
 const app=express();app.set('trust proxy',true);app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'u1',role:req.headers['x-role'],merchant_id:'m1',profile:{merchant_id:'m1'}};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 let client=0;async function post(id='m1',role='merchant_owner',preview=false){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/requestNorthOnboarding`,{method:'POST',headers:{'Content-Type':'application/json','x-forwarded-for':'192.0.2.'+(++client),...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify({merchant_id:id,north_agent_id:'attacker-agent'})});return {status:r.status,body:await r.json()};}
 try{
  assert.equal((await post('m1',null)).status,401);assert.equal((await post('other')).status,403);assert.equal((await post('m1','super_admin',true)).status,403);assert.equal((await post('m1','builder')).status,403);
  assert.equal((await post()).status,409);assert.equal(requests,0);assert.equal(m.north_referral_assignment,undefined);
  sub={state:'approved',parent_agent_id:'424242',north_agent_id:'22',direct_residuals_confirmed:1};failAudit=true;assert.equal((await post()).status,500);assert.equal(requests,0);assert.equal(m.north_referral_assignment,undefined);
  failAudit=false;const result=await post();assert.equal(result.status,200);assert.equal(result.body.provider_submitted,false);assert.equal(m.north_referral_assignment.north_agent_id,'22');assert.equal(m.north_referral_assignment.provider_verified,false);assert.equal(audits,1);
  sub.north_agent_id='33';assert.equal((await post()).status,409);assert.equal(m.north_referral_assignment.north_agent_id,'22');assert.equal(requests,1);
  sub.north_agent_id='424242';assert.equal((await post()).status,409);sub.north_agent_id='22';sub.direct_residuals_confirmed=0;assert.equal((await post()).status,409);
  delete m.north_referral_assignment;sub=null;profile={ambassador_id:'a1',active:true,parent_agent_id:'424242',source_id:'424242.7',apply_url:'https://apply.paymentshub.com/?source=424242.7'};const linked=await post();assert.equal(linked.status,200);assert.equal(linked.body.onboarding_url,profile.apply_url);assert.equal(m.north_referral_assignment.appsubmit_source,'424242.7');assert.equal(m.north_referral_assignment.north_agent_id,'424242');profile.source_id='424242.8';assert.equal((await post()).status,409);
 }finally{pool.query=original.query;northStore.query=original.nquery;northStore.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
