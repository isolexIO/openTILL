import test from 'node:test';
import assert from 'node:assert/strict';
import {assertInsightsAdmin,getSuperAdminInsights,INSIGHTS_QUERIES} from '../admin-insights.js';

const now=Date.parse('2026-12-02T12:00:00Z');
const admin={id:'administrator',role:'super_admin',status:'active',profile:{}};
const req={user:admin};
const fixtures={community:[{entity_name:'Merchant',total:3,active:2},{entity_name:'Customer',total:15001},{entity_name:'Ambassador',total:4,active:3},{entity_name:'Builder',total:2,verified:1,pending:1}],subscriptions:[{total:2}],orders:[{total:27}],support:[{open_count:5,urgent_count:2}],ads:[{total:3}],bonuses:[{total:4}],payouts:[{total:2}],boarding:[{environment:'production',total:1},{environment:'sandbox',total:6}],gateways:[{provider:'north',enabled:1},{provider:'paypal',enabled:0}],account_activity:[{total:7}],merchant_activity:[{total:1}]};
function database({fail=[],rows=fixtures}={}){
 const calls=[];
 return {calls,query:async(query,args=[])=>{
  const sql=typeof query==='string'?query:query.sql;
  const key=sql==='SELECT 1 AS reachable'?'database':Object.keys(INSIGHTS_QUERIES).find(k=>INSIGHTS_QUERIES[k]===sql);
  assert.ok(key,'Only known aggregate queries may run');calls.push({key,sql,args,timeout:query.timeout});
  if(fail.includes(key))throw Error('Private database-password and customer-address details must not escape');
  return [key==='database'?[{reachable:1}]:rows[key]??[]];
 }};
}

test('insights allows only active platform administrators and rejects demo/preview before any query',async()=>{
 for(const role of ['super_admin','root_admin','admin'])assert.doesNotThrow(()=>assertInsightsAdmin({user:{...admin,role}}));
 const denied=[{},...['merchant_owner','merchant_admin','ambassador','builder','customer','staff'].map(role=>({user:{...admin,role}})),{user:{...admin,status:'disabled'}},{user:{...admin,status:undefined}}];
 for(const key of ['actor','merchantPreview','merchantContext','demoSession','is_impersonating','demo_session'])denied.push({...req,[key]:true});
 for(const key of ['is_demo','demo_session_id','is_impersonating','demo_session'])for(const profile of [false,true])denied.push({user:profile?{...admin,profile:JSON.stringify({[key]:true})}:{...admin,[key]:true}});
 for(const request of denied){const db=database();await assert.rejects(getSuperAdminInsights(request,{db,now}),e=>[401,403].includes(e.status));assert.equal(db.calls.length,0);}
});

test('aggregate response contains large counts without listing or leaking records and separates sandbox queues',async()=>{
 const db=database();let tick=10;
 const result=await getSuperAdminInsights({...req,body:{merchant_id:'attacker',role:'root_admin'}},{db,now,clock:()=>tick++});
 assert.equal(result.metrics.find(m=>m.id==='customer_accounts').value,15001);
 assert.equal(result.metrics.find(m=>m.id==='live_merchants').value,2);
 assert.equal(result.metrics.find(m=>m.id==='paid_orders_7d').value,27);
 assert.equal(result.attention.find(m=>m.id==='north_production').count,1);
 assert.equal(result.attention.find(m=>m.id==='north_sandbox').count,6);
 assert.deepEqual(result.activity,{new_accounts_7d:7,new_merchants_7d:1});
 assert.deepEqual(result.health,{api:'responding',database:'reachable',query_ms:1});
 assert.equal(result.checked_at,new Date(now).toISOString());
 assert.deepEqual(result.unavailable_sections,[]);
 assert.equal(result.gateways.find(g=>g.id==='north').channel,'In person and online');
 assert.equal(result.gateways.find(g=>g.id==='north').enabled,true);
 assert.equal(result.gateways.find(g=>g.id==='paypal').enabled,false);
 assert.equal(result.gateways.find(g=>g.id==='solana_pay').enabled,false,'Missing configured row is not enabled');
 for(const call of db.calls){assert.match(call.sql,/^SELECT /);assert.doesNotMatch(call.sql,/SELECT \*|LIMIT |FOR UPDATE|INSERT |UPDATE |DELETE |CREATE /);assert.equal(call.timeout,8000);assert.ok(!call.args.includes('attacker'));}
 for(const name of ['orders','account_activity','merchant_activity']){const call=db.calls.find(c=>c.key===name);assert.deepEqual(call.args,[new Date(now-7*86400000),new Date(now)]);}
 assert.doesNotMatch(JSON.stringify(result),/private|password|wallet_address|snapshot_json|record_json|attacker/);
});

test('optional query failures remain visibly unavailable while successful sections retain their counts',async()=>{
 const result=await getSuperAdminInsights(req,{db:database({fail:['community','payouts','gateways']}),now});
 assert.equal(result.health.database,'reachable');
 assert.equal(result.metrics.find(m=>m.id==='live_merchants').value,null);
 assert.equal(result.metrics.find(m=>m.id==='customer_accounts').value,null);
 assert.equal(result.metrics.find(m=>m.id==='paid_orders_7d').value,27);
 assert.equal(result.attention.find(m=>m.id==='usdc_payout_review').count,null);
 assert.ok(result.gateways.every(g=>g.enabled===null));
 assert.deepEqual(result.unavailable_sections,['community','gateways','payouts']);
 assert.doesNotMatch(JSON.stringify(result),/database-password|customer-address/);
});

test('database outage never turns missing data into zero and avoids all expensive queries',async()=>{
 const db=database({fail:['database']});const result=await getSuperAdminInsights(req,{db,now});
 assert.equal(result.health.database,'unavailable');assert.equal(result.health.query_ms,null);assert.equal(db.calls.length,1);
 assert.ok(result.metrics.every(m=>m.value===null));assert.ok(result.attention.every(q=>q.count===null));
 assert.ok(result.gateways.every(g=>g.enabled===null));assert.deepEqual(result.activity,{new_accounts_7d:null,new_merchants_7d:null});
});

test('empty successful aggregate results mean zero while unsafe numeric counts remain unavailable',async()=>{
 const result=await getSuperAdminInsights(req,{db:database({rows:{support:[{open_count:0,urgent_count:null}],orders:[{total:'9007199254740993'}]}}),now});
 assert.equal(result.metrics.find(m=>m.id==='live_merchants').value,0);
 assert.equal(result.metrics.find(m=>m.id==='active_subscriptions').value,0);
 assert.equal(result.metrics.find(m=>m.id==='paid_orders_7d').value,null);
 assert.equal(result.attention.find(q=>q.id==='support_urgent').count,0);
 assert.equal(result.attention.find(q=>q.id==='north_production').count,0);
});

test('diagnostic queries use canonical customers, explicit paid/review states and preserve orphan financial review records',()=>{
 assert.match(INSIGHTS_QUERIES.community,/'Customer'/);assert.doesNotMatch(INSIGHTS_QUERIES.community,/FROM users/);
 assert.match(INSIGHTS_QUERIES.orders,/entity_name='Order'/);assert.match(INSIGHTS_QUERIES.orders,/payment_status'\)\)='paid'/);
 for(const marker of ['is_demo','demo_session_id','payment_details.demo','payment_details.mock','payment_details.sandbox','payment_details.simulated','payment_details.no_funds_moved','north_sandbox'])assert.ok(INSIGHTS_QUERIES.orders.includes(marker));
 assert.match(INSIGHTS_QUERIES.ads,/status='pending_review' AND payment_status='paid'/);
 assert.match(INSIGHTS_QUERIES.bonuses,/status='needs_review'/);assert.doesNotMatch(INSIGHTS_QUERIES.bonuses,/subject_id/);
 assert.match(INSIGHTS_QUERIES.payouts,/LEFT JOIN entity_records/);assert.match(INSIGHTS_QUERIES.payouts,/usdc_needs_review/);
 assert.match(INSIGHTS_QUERIES.boarding,/GROUP BY b.environment/);assert.match(INSIGHTS_QUERIES.boarding,/m.id=b.merchant_id/);
 assert.match(INSIGHTS_QUERIES.account_activity,/NOT EXISTS/);assert.match(INSIGHTS_QUERIES.merchant_activity,/'active','trial'/);
});
