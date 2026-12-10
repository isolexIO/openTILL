// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router,{validateSubagentReview,publicAccount} from '../north-subagent-routes.js';
after(()=>pool.end());
const parent={parent_agent_id:'424242',version:1,enrollment_url:null};
const complete={payout_model:'north_direct',state:'approved',north_agent_id:'123456',agreement_reference:'signed-north-agreement',approval_reference:'north-approval',residual_reference:'north-direct-payment-confirmation',direct_residuals_confirmed:true};
test('North approval requires all references and the direct-North residual arrangement',()=>{assert.equal(validateSubagentReview(complete,{},parent).id,'123456');for(const key of ['north_agent_id','agreement_reference','approval_reference','residual_reference','direct_residuals_confirmed'])assert.throws(()=>validateSubagentReview({...complete,[key]:null},{},parent));assert.throws(()=>validateSubagentReview({...complete,north_agent_id:'424242'},{},parent),/parent/);});
test('approved North assignments cannot silently move to another agent',()=>{assert.throws(()=>validateSubagentReview({...complete,north_agent_id:'123457'},{approved_at:'2026-11-11',north_agent_id:'123456'},parent),/Reconcile/);});
test('new agency arrangements use USDC while old Stripe records require reconciliation',()=>{
 const defaults=publicAccount(null,parent);assert.equal(defaults.payout_model,'agency_usdc');assert.equal(defaults.payout_provider,'usdc');assert.equal(defaults.identity_provider,'stripe');
 const legacy={...complete,payout_model:'agency_stripe',agency_residuals_confirmed:1,approved_at:'2026-11-11'},view=publicAccount(legacy,parent);
 assert.equal(view.payout_model,'agency_stripe');assert.equal(view.payout_provider,null);assert.equal(view.arrangement_needs_reconfirmation,true);assert.equal(legacy.payout_model,'agency_stripe');
 assert.throws(()=>validateSubagentReview(legacy,legacy,parent),/legacy Stripe/);
 const change={...legacy,payout_model:'agency_usdc'};
 assert.throws(()=>validateSubagentReview(change,legacy,parent),/reconciliation/);
 assert.throws(()=>validateSubagentReview({...change,acknowledge_payout_change:true},legacy,parent),/reconciliation/);
 const confirmed=validateSubagentReview({...change,agency_residuals_confirmed:true,acknowledge_payout_change:true,payout_change_reference:'Prior obligations reconciled; USDC agreement approved'},legacy,parent);
 assert.equal(confirmed.model,'agency_usdc');assert.equal(confirmed.agency,true);assert.equal(confirmed.direct,false);assert.equal(confirmed.previousModel,'agency_stripe');assert.ok(confirmed.reconciliation);
 const retained=validateSubagentReview({...legacy,state:'suspended'},legacy,parent);assert.equal(retained.model,'agency_stripe');assert.equal(retained.agency,true);
 assert.throws(()=>validateSubagentReview({...complete,payout_model:'agency_usdc',agency_residuals_confirmed:true},{...complete,approved_at:'2026-11-11'},parent),/reconciliation/);
 assert.equal(publicAccount(complete,parent).payout_provider,'north');
});
test('hosted enrollment links must be official HTTPS links, and readiness requires a link',()=>{for(const url of ['javascript:alert(1)','https://north.com.attacker.example/','http://north.com/','https://user:password@north.com/'])assert.throws(()=>validateSubagentReview({state:'enrollment_ready',enrollment_url:url},{},parent));assert.throws(()=>validateSubagentReview({state:'enrollment_ready'},{},parent),/enrollment link/);assert.equal(validateSubagentReview({state:'enrollment_ready',enrollment_url:'https://partner.paymentshub.com/north-enrollment'},{},parent).state,'enrollment_ready');});
test('sub-agent endpoints isolate ambassadors, require root review, audit atomically and never create payouts',async()=>{
 const original={query:pool.query,conn:pool.getConnection};let program={...parent},accounts=new Map(),audits=[],failAudit=false,appsubmitBound=false;
 const ambassadors=[{id:'a1',legacy_dealer_id:'d1',name:'Fixture One',status:'active'},{id:'a2',legacy_dealer_id:'d2',name:'Fixture Two',status:'active'}];
 async function query(sql,v=[]){
  if(sql.includes('FROM north_agent_program'))return [[{...program}]];
  if(sql.startsWith('SELECT id,record_json'))return [ambassadors.filter(a=>v.length===1||a.id===v[1]).map(a=>({id:a.id,record_json:JSON.stringify(a)}))];
  if(sql.startsWith('SELECT * FROM north_subagent_accounts'))return [[...accounts.values()].filter(a=>!sql.includes('WHERE')||a.ambassador_id===v[0]).map(a=>({...a}))];
  if(sql.startsWith('SELECT ambassador_id FROM north_subagent_accounts'))return [[...accounts.values()].slice(0,1)];
  if(sql.startsWith('SELECT source_id FROM north_appsubmit_inventory'))return [appsubmitBound?[{source_id:'424242.1'}]:[]];
  if(sql.startsWith('SELECT source_id FROM ambassador_appsubmit_profiles')||sql.startsWith('SELECT ambassador_id FROM north_appsubmit_approvals'))return [[]];
  if(sql.startsWith('INSERT IGNORE INTO north_subagent_accounts')){if(!accounts.has(v[0]))accounts.set(v[0],{ambassador_id:v[0],parent_agent_id:v[1],requested_by:v[2],state:'requested',payout_model:v[3],version:1});return [{}];}
  if(sql.startsWith('UPDATE north_subagent_accounts SET payout_model')){Object.assign(accounts.get(v[2]),{payout_model:v[0],agency_residuals_confirmed:v[1]});return [{}];}
  if(sql.startsWith('UPDATE north_subagent_accounts')){if([...accounts.values()].some(a=>a.ambassador_id!==v[10]&&a.north_agent_id&&a.north_agent_id===v[0]))throw Object.assign(Error('duplicate'),{code:'ER_DUP_ENTRY'});const a=accounts.get(v[10]);Object.assign(a,{north_agent_id:v[0],state:v[1],enrollment_url:v[2],agreement_reference:v[3],approval_reference:v[4],residual_reference:v[5],direct_residuals_confirmed:v[6],next_step:v[7],version:a.version+1,...(v[8]==='approved'?{approved_at:'2026-11-11'}:{})});return [{}];}
  if(sql.startsWith('UPDATE north_agent_program')){program={...program,parent_agent_id:v[0],enrollment_url:v[1],version:program.version+1};return [{}];}
  if(sql.includes('INSERT INTO audit_logs')){if(failAudit)throw Error('fixture audit unavailable');audits.push(v);return [{}];}
  throw Error('Unexpected SQL — payment or unauthorized data access: '+sql);
 }
 pool.query=query;pool.getConnection=async()=>{let saved;return {query,beginTransaction:async()=>{saved={program:structuredClone(program),accounts:structuredClone(accounts),audits:structuredClone(audits)};},commit:async()=>{},rollback:async()=>{program=saved.program;accounts=saved.accounts;audits=saved.audits;},release:()=>{}};};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'fixture-user',role:req.headers['x-role'],profile:{dealer_id:'d1'}};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture error'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body={},role,preview=false){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{
 for(const name of ['getNorthSubagentStatus','requestNorthSubagentOnboarding','getNorthAgentProgram','saveNorthAgentProgram','reviewNorthSubagent'])assert.equal((await post(name)).status,401);
 for(const role of ['ambassador','dealer_admin','dealer_staff','merchant_owner','builder','admin'])assert.equal((await post('getNorthAgentProgram',{},role)).status,403);
 assert.equal((await post('getNorthAgentProgram',{},'super_admin',true)).status,403);
 appsubmitBound=true;assert.equal((await post('saveNorthAgentProgram',{parent_agent_id:'999999',version:1},'super_admin')).status,409);assert.equal(program.parent_agent_id,parent.parent_agent_id);appsubmitBound=false;
 assert.equal((await post('getNorthSubagentStatus',{ambassador_id:'a2'},'ambassador')).status,403);
 assert.equal((await post('getNorthSubagentStatus',{ambassador_id:'a1'},'merchant_owner')).status,403);
 assert.equal((await post('requestNorthSubagentOnboarding',{ambassador_id:'a1',acknowledge_agency_payouts:true},'dealer_staff')).status,403);
 assert.equal((await post('requestNorthSubagentOnboarding',{ambassador_id:'a2',acknowledge_agency_payouts:true,acknowledge_usdc_payouts:true},'ambassador')).status,403);
 assert.equal((await post('requestNorthSubagentOnboarding',{ambassador_id:'a1',acknowledge_agency_payouts:true},'ambassador')).status,400);
 const body={ambassador_id:'a1',acknowledge_agency_payouts:true,acknowledge_usdc_payouts:true};assert.equal((await post('requestNorthSubagentOnboarding',body,'ambassador')).status,200);assert.equal((await post('requestNorthSubagentOnboarding',body,'ambassador')).status,200);assert.equal(accounts.size,1);
 const own=await post('getNorthSubagentStatus',{ambassador_id:'a1'},'ambassador');assert.equal(own.body.account.state,'requested');assert.equal(own.body.account.payout_provider,'usdc');assert.equal(own.body.account.identity_provider,'stripe');assert.equal(own.body.account.api_verified,false);
 assert.equal((await post('reviewNorthSubagent',{...complete,ambassador_id:'a1',version:1},'ambassador')).status,403);
 assert.equal((await post('reviewNorthSubagent',{...complete,ambassador_id:'a1',version:0},'super_admin')).status,409);
 assert.equal((await post('saveNorthAgentProgram',{parent_agent_id:'999999',version:1},'super_admin')).status,409);
 failAudit=true;assert.equal((await post('reviewNorthSubagent',{...complete,ambassador_id:'a1',version:1},'super_admin')).status,500);assert.equal(accounts.get('a1').state,'requested');failAudit=false;
 assert.equal((await post('reviewNorthSubagent',{...complete,ambassador_id:'a1',version:1},'super_admin')).status,200);assert.equal(accounts.get('a1').state,'approved');
 accounts.set('a2',{ambassador_id:'a2',parent_agent_id:parent.parent_agent_id,state:'requested',version:1});assert.equal((await post('reviewNorthSubagent',{...complete,ambassador_id:'a2',version:1},'super_admin')).status,409);
 const overview=await post('getNorthAgentProgram',{},'root_admin');assert.equal(overview.body.program.api_connected,false);assert.equal(overview.body.program.payout_provider,'usdc');assert.equal(overview.body.program.identity_provider,'stripe');assert.ok(audits.length>=3);
 }finally{pool.query=original.query;pool.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
