// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router from '../ambassador-appsubmit.js';
import {parseAppSubmit,appSubmitAssignment} from '../appsubmit-policy.js';
after(()=>pool.end());
test('AppSubmit parsing accepts only canonical profiles under the configured account',()=>{
 assert.equal(parseAppSubmit('424242.7').apply_url,'https://apply.paymentshub.com/?source=424242.7');assert.equal(parseAppSubmit('https://apply.paymentshub.com/?source=424242.7').source_id,'424242.7');
 for(const source of ['999999.7','424242.07','424242.0','https://evil.example/?source=424242.7','https://apply.paymentshub.com.evil.example/?source=424242.7','http://apply.paymentshub.com/?source=424242.7','https://apply.paymentshub.com/?source=424242.7&source=424242.8','https://apply.paymentshub.com/?source=424242.7&redirect=elsewhere'])assert.throws(()=>parseAppSubmit(source));
});
test('AppSubmit attribution preserves parent agency and fails closed on disabled or mismatched profiles',()=>{
 const a={id:'a',status:'active'},program={parent_agent_id:'424242'},p={ambassador_id:'a',active:1,parent_agent_id:'424242',...parseAppSubmit('424242.7')};
 const assigned=appSubmitAssignment(a,program,p);assert.equal(assigned.north_agent_id,'424242');assert.equal(assigned.appsubmit_source,'424242.7');assert.equal(assigned.provider_verified,false);
 for(const patch of [{active:0},{ambassador_id:'b'},{parent_agent_id:'other'}])assert.throws(()=>appSubmitAssignment(a,program,{...p,...patch}));assert.throws(()=>appSubmitAssignment({...a,status:'pending'},program,p));
});
test('attachment routes enforce root permission, isolation, unique assignment, version and immutable used history',async()=>{
 const original={query:pool.query,conn:pool.getConnection};let records=new Map(),inventory=new Map(),bound=false,failAudit=false;
 async function query(sql,v=[]){
  if(sql.includes('north_agent_program'))return [[{parent_agent_id:'424242'}]];
  if(sql.includes('JSON_UNQUOTE'))return [bound?[{id:'m'}]:[]];
  if(sql.includes('ambassador_usd_payouts'))return [[]];
  if(sql.includes('FROM entity_records')){const rows=[{id:'a',record_json:{name:'Fixture A',status:'active'}},{id:'b',record_json:{name:'Fixture B',status:'active'}},{id:'pending',record_json:{name:'Pending',status:'pending'}}];return [sql.includes('id=?')?rows.filter(r=>r.id===v[1]):rows];}
  if(sql.startsWith('SELECT * FROM north_appsubmit_inventory'))return [[...inventory.values()].filter(r=>r.source_id===v[0]).map(r=>({...r}))];
  if(sql.startsWith('SELECT ambassador_id FROM ambassador_appsubmit_profiles'))return [[...records.values()].filter(r=>r.source_id===v[0])];
  if(sql.startsWith('INSERT INTO north_appsubmit_inventory')){if(inventory.has(v[0]))throw Object.assign(Error('Duplicate'),{code:'ER_DUP_ENTRY'});inventory.set(v[0],{source_id:v[0],apply_url:v[1],parent_agent_id:v[2],campaign_name:v[3],state:'assigned',ambassador_id:v[5],version:1});return [{}];}
  if(sql.startsWith('UPDATE north_appsubmit_inventory')){const row=inventory.get(v[2]);Object.assign(row,{state:'assigned',ambassador_id:v[0],version:row.version+1});return [{affectedRows:1}];}
  if(sql.startsWith('SELECT * FROM ambassador_appsubmit_profiles'))return [[...records.values()].filter(r=>!sql.includes('WHERE')||r.ambassador_id===v[0]).map(r=>({...r}))];
  if(sql.startsWith('INSERT INTO ambassador_appsubmit_profiles')){if([...records.values()].some(r=>r.source_id===v[1]))throw Object.assign(Error('Duplicate'),{code:'ER_DUP_ENTRY'});records.set(v[0],{ambassador_id:v[0],source_id:v[1],apply_url:v[2],parent_agent_id:v[3],campaign_name:v[4],active:v[6],version:v[7]});return [{}];}
  if(sql.startsWith('UPDATE ambassador_appsubmit_profiles')){if([...records.values()].some(r=>r.ambassador_id!==v[7]&&r.source_id===v[0]))throw Object.assign(Error('Duplicate'),{code:'ER_DUP_ENTRY'});const r=records.get(v[7]);Object.assign(r,{source_id:v[0],apply_url:v[1],active:v[5],version:r.version+1});return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){if(failAudit)throw Error('Audit failed');return [{}];}throw Error('Unexpected SQL');
 }
 pool.query=query;pool.getConnection=async()=>{let saved;return{query,beginTransaction:async()=>{saved=structuredClone({records,inventory});},commit:async()=>{},rollback:async()=>{({records,inventory}=saved);},release(){}};};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'u',role:req.headers['x-role'],profile:{ambassador_id:'a'}};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const post=async(path,body={},role,preview=false)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api/ambassador-appsubmit/${path}`,{method:'POST',headers:{'content-type':'application/json',...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const body={ambassador_id:'a',source:'424242.7',campaign_name:'Fixture A',verification_note:'Confirmed',active:true,version:0};
 try{
  assert.equal((await post('admin')).status,401);for(const path of ['save','pool-add','pool-state','assign']){assert.equal((await post(path,body)).status,401);for(const role of ['ambassador','dealer_staff','merchant_owner','admin'])assert.equal((await post(path,body,role)).status,403);assert.equal((await post(path,body,'super_admin',true)).status,403);}
  assert.equal((await post('status',{ambassador_id:'b'},'ambassador')).status,403);
  assert.equal((await post('save',{...body,verification_note:'   '},'super_admin')).status,400);assert.equal(records.size,0);
  failAudit=true;assert.equal((await post('save',body,'super_admin')).status,500);assert.equal(records.size,0);assert.equal(inventory.size,0);failAudit=false;
  assert.equal((await post('save',body,'super_admin')).status,200);assert.equal(records.size,1);
  assert.equal((await post('save',{...body,ambassador_id:'b'},'super_admin')).status,409);assert.equal(records.get('a').ambassador_id,'a');assert.equal(records.size,1);
  assert.equal((await post('save',body,'super_admin')).status,409);
  bound=true;assert.equal((await post('save',{...body,source:'424242.8',version:1},'super_admin')).status,409);
  assert.equal((await post('save',{...body,active:false,version:1},'super_admin')).status,200);assert.equal(records.get('a').active,false);
  assert.equal(inventory.get(body.source).ambassador_id,'a');
  assert.equal((await post('save',{...body,ambassador_id:'pending'},'super_admin')).status,403);
  bound=false;
  assert.equal((await post('save',{...body,source:'424242.8',version:2},'super_admin')).status,200);
  assert.equal(records.get('a').source_id,'424242.8');
  assert.equal(inventory.get('424242.7').ambassador_id,'a');
  assert.equal((await post('save',{...body,ambassador_id:'b'},'super_admin')).status,409);
  assert.equal((await post('pool-add',{...body,confirmed_created_in_north:false},'super_admin')).status,400);
 }finally{pool.query=original.query;pool.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
