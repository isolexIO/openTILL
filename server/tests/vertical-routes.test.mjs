import {test,after} from 'node:test';import assert from 'node:assert/strict';import express from 'express';import pool from '../db.js';import router from '../vertical-routes.js';
import {examplePizzaConfig} from '../../shared/pizza.js';import {exampleGrades,freshPumps} from '../../shared/forecourt.js';
after(async()=>{await pool.end();});
test('industry APIs enforce merchant permissions, simulator idempotency, optimistic state and audit rollback',async()=>{
 const old={query:pool.query,conn:pool.getConnection};let state={vendor:'verifone_commander',mode:'simulator',pump_count:2,grades:exampleGrades,pumps:freshPumps(2),sales:[]},version=1,cache=new Map(),audits=0,failAudit=false;
 const product={id:'p1',merchant_id:'m1',name:'Pizza',price:12};
 async function query(sql,v){
  if(sql.startsWith('SELECT id,record_json')){const record=v[0]==='Merchant'?{id:'m1'}:v[1]==='p2'?{...product,id:'p2',merchant_id:'m2'}:product;return [[{id:record.id,record_json:JSON.stringify(record)}]];}
  if(sql.startsWith('SELECT state_json'))return [[{state_json:JSON.stringify(state),version}]];
  if(sql.startsWith('SELECT payload_hash'))return [cache.has(v[1])?[cache.get(v[1])]:[]];
  if(sql.startsWith('UPDATE forecourt_sites')){state=JSON.parse(v[0]);version++;return [{}];}
  if(sql.startsWith('INSERT INTO forecourt_simulator_commands')){cache.set(v[1],{payload_hash:v[2],result_json:v[3]});return [{}];}
  if(sql.includes('INSERT INTO audit_logs')){if(failAudit)throw Error('Audit unavailable');audits++;return [{}];}
  if(sql.startsWith('UPDATE entity_records')){Object.assign(product,JSON.parse(v[0]));return [{}];}
  throw Error('Unexpected test query');
 }
 pool.query=query;pool.getConnection=async()=>{let prior;return {query,beginTransaction:async()=>{prior={state:structuredClone(state),version,cache:structuredClone(cache),audits};},commit:async()=>{},rollback:async()=>{({state,version,cache,audits}=prior);},release:()=>{}};};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'u1',role:req.headers['x-role'],profile:{merchant_id:'m1'}};if(req.headers['x-preview']){req.merchantPreview=true;req.merchantContext={merchant_id:'m1'};}next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body={},role='merchant_owner',preview=false){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify({merchant_id:'m1',...body})});return {status:r.status,body:await r.json()};}
 try{
  for(const name of ['getForecourtStatus','simulateForecourtCommand','saveForecourtConfiguration','savePizzaConfiguration','quotePizza']){assert.equal((await post(name,{},null)).status,401);assert.equal((await post(name,{merchant_id:'m2'})).status,403);assert.equal((await post(name,{},'staff')).status,403);}
  assert.equal((await post('getForecourtStatus')).body.live_control_available,false);
  assert.equal((await post('saveForecourtConfiguration',{version,config:{vendor:'verifone_commander',mode:'live',pump_count:2,grades:exampleGrades}})).status,409);
  assert.equal((await post('savePizzaConfiguration',{product_id:'p2',config:examplePizzaConfig,version:0})).status,404);
  assert.equal((await post('savePizzaConfiguration',{product_id:'p1',config:examplePizzaConfig,version:0},'super_admin',true)).status,403);
  assert.equal((await post('savePizzaConfiguration',{product_id:'p1',config:examplePizzaConfig,version:0})).status,200);assert.equal(product.pizza_config.version,1);
  assert.equal((await post('savePizzaConfiguration',{product_id:'p1',config:examplePizzaConfig,version:0})).status,409);
  const request={request_key:'request_0001',version:1,pump_number:1,operation:'authorize',grade_id:'regular',preset_cents:2000};const first=await post('simulateForecourtCommand',request);assert.equal(first.status,200);const writes=audits;const retry=await post('simulateForecourtCommand',request);assert.equal(retry.status,200);assert.equal(retry.body.version,first.body.version);assert.equal(audits,writes);assert.equal(version,2);
  assert.equal((await post('simulateForecourtCommand',{...request,preset_cents:3000})).status,409);
  assert.equal((await post('simulateForecourtCommand',{request_key:'request_0002',version:1,pump_number:1,operation:'dispense',volume_milligallons:500})).status,409);
  assert.equal((await post('simulateForecourtCommand',{request_key:'request_0002',version:2,pump_number:1,operation:'dispense',volume_milligallons:500})).status,200);assert.equal(state.pumps[0].amount_cents,175);assert.equal(version,3);
  failAudit=true;assert.equal((await post('simulateForecourtCommand',{request_key:'request_0003',version:3,pump_number:1,operation:'stop'})).status,500);assert.equal(version,3);assert.equal(state.pumps[0].state,'dispensing');assert.equal(state.sales.length,0);assert.ok(!cache.has('request_0003'));
  failAudit=false;assert.equal((await post('simulateForecourtCommand',{request_key:'request_0003',version:3,pump_number:1,operation:'stop'})).status,200);assert.equal(state.sales.length,1);assert.equal(state.sales[0].simulation,true);assert.equal(state.sales[0].payment_status,'not_a_payment');
 }finally{pool.query=old.query;pool.getConnection=old.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
