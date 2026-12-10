import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {analyzeCases} from '../server/payment-case-analytics.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const route=readFileSync(path.join(root,'server/merchant-payment-insights-routes.js'),'utf8');
const ui=readFileSync(path.join(root,'src/pages/MerchantPayments.jsx'),'utf8');
let n=0;
function check(name,fn){fn();console.log('PASS '+name);n++}
const endpoint=(verb,url)=>{
 const start=route.indexOf(`router.${verb}('${url}'`);
 assert.ok(start>=0,`${verb} ${url} missing`);
 const end=route.indexOf('\nrouter.',start+1);
 return route.slice(start,end<0?route.length:end);
};
const admin=[
 '/api/admin/payment-insights/readiness',
 '/api/admin/payment-insights/merchants',
 '/api/admin/payment-insights/cases',
 '/api/admin/payment-insights/case-metrics',
 '/api/admin/payment-insights/case-trends',
 '/api/admin/payment-insights/case-lifecycle',
 '/api/admin/payment-insights/cases.csv'
];
check('all seven admin endpoints require authentication and elevated role',()=>{
 for(const u of admin){
  const body=endpoint('get',u);
  assert.match(body,/requireAuth/);
  assert.match(body,/elevated\.has\(req\.user\?\.role\)/);
 }
});
check('schema preflight is read-only and checks audit columns',()=>{
 const body=endpoint('get','/api/admin/payment-insights/readiness');
 assert.match(body,/INFORMATION_SCHEMA\.COLUMNS/);
 for(const col of ['entity_name','record_json','updated_at','user_id','action','record_id','ip_address','details'])
  assert.ok(body.includes(col),`missing preflight column ${col}`);
 assert.doesNotMatch(body,/\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\s+(?:INTO\s+)?(?:entity_records|audit_logs)\b/i);
});
check('merchant case reads require authenticated merchant access',()=>{
 const body=endpoint('get','/api/merchant/payment-insights/cases');
 assert.match(body,/requireAuth/);
 assert.match(body,/validate\(req,res\)/);
 assert.match(body,/merchant_id/);
});
check('merchant case writes require tenant access and verified order ownership',()=>{
 const body=endpoint('post','/api/merchant/payment-insights/cases');
 assert.match(body,/requireAuth/);
 assert.match(body,/access\(req,merchant\)/);
 assert.match(body,/WHERE \$\{where\} AND id=\?/);
 assert.match(body,/\[merchant,order\]/);
});
check('only admins can assign investigations',()=>{
 const body=endpoint('post','/api/merchant/payment-insights/cases');
 assert.match(body,/wantsAssignment&&!elevated\.has/);
 assert.match(body,/assigneePattern\.test/);
});
check('order row lock serializes first-write case creation',()=>{
 const body=endpoint('post','/api/merchant/payment-insights/cases');
 assert.match(body,/SELECT id FROM entity_records WHERE \$\{where\} AND id=\? LIMIT 1 FOR UPDATE/);
 const orderLock=body.indexOf('LIMIT 1 FOR UPDATE');
 const caseRead=body.indexOf('SELECT record_json FROM entity_records');
 assert.ok(orderLock>=0&&caseRead>orderLock,'order lock must precede case read');
});
check('investigation writes are atomic and audited',()=>{
 const body=endpoint('post','/api/merchant/payment-insights/cases');
 for(const fragment of ['beginTransaction()','FOR UPDATE','audit_logs','commit()','rollback()'])
  assert.ok(body.includes(fragment),fragment);
});
check('case writes do not call Stripe or update order/payment records',()=>{
 const body=endpoint('post','/api/merchant/payment-insights/cases');
 assert.doesNotMatch(body,/stripe\.|payment_intent|UPDATE\s+orders\b/i);
 assert.match(body,/WHERE entity_name=\? AND id=\?/);
});
check('bounded case lists and CSV exports',()=>{
 assert.match(endpoint('get','/api/admin/payment-insights/cases'),/LIMIT 201/);
 assert.match(endpoint('get','/api/admin/payment-insights/cases.csv'),/LIMIT 1001/);
 assert.match(endpoint('get','/api/admin/payment-insights/case-lifecycle'),/LIMIT 1001/);
 assert.match(endpoint('get','/api/merchant/payment-insights/cases'),/LIMIT 201/);
});
check('CSV excludes note contents and mitigates formula injection',()=>{
 const body=endpoint('get','/api/admin/payment-insights/cases.csv');
 assert.match(body,/safe\.replace\(/);
 assert.match(body,/\[=\+\\-@\]/);
 assert.match(body,/note_count/);
 assert.doesNotMatch(body,/c\.history\?\.map|c\.note\b/);
});
check('UI exposes lifecycle, case queue and CSV report',()=>{
 for(const token of ['case-lifecycle','case-trends','cases.csv','case-metrics','assignCase','saveCase'])
  assert.ok(ui.includes(token),token);
});
check('empty analytics are well-defined',()=>{
 const a=analyzeCases([]);
 assert.equal(a.case_count,0);assert.equal(a.median_minutes_to_first_resolution,null);
 assert.deepEqual(a.transitions,[]);
});
check('duplicate same-status notes do not create transitions',()=>{
 const a=analyzeCases([{status:'investigating',created_at:'2026-01-01T00:00:00Z',history:[
  {status:'open',at:'2026-01-01T00:00:00Z'},
  {status:'open',at:'2026-01-01T01:00:00Z'},
  {status:'investigating',at:'2026-01-01T02:00:00Z'}]}]);
 assert.deepEqual(a.transitions,[{transition:'open->investigating',count:1}]);
});
check('out-of-order history is ignored and counted',()=>{
 const a=analyzeCases([{status:'investigating',created_at:'2026-01-01T00:00:00Z',history:[
  {status:'open',at:'2026-01-02T00:00:00Z'},
  {status:'resolved',at:'2026-01-01T00:00:00Z'},
  {status:'investigating',at:'2026-01-03T00:00:00Z'}]}]);
 assert.equal(a.invalid_history_entries,1);
 assert.deepEqual(a.transitions,[{transition:'open->investigating',count:1}]);
});
check('median resolution duration and 72h aging are deterministic',()=>{
 const a=analyzeCases([
  {status:'resolved',created_at:'2026-01-01T00:00:00Z',history:[{status:'resolved',at:'2026-01-01T02:00:00Z'}]},
  {status:'resolved',created_at:'2026-01-01T00:00:00Z',history:[{status:'resolved',at:'2026-01-01T04:00:00Z'}]},
  {status:'open',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'}
 ],Date.parse('2026-01-05T00:00:00Z'));
 assert.equal(a.median_minutes_to_first_resolution,180);
 assert.equal(a.aging_since_last_update.over72h,1);
});
console.log(`RESULT ${n}/${n} payment case workflow checks passed (static contract + pure analytics; not live integration)`);
