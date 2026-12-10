#!/usr/bin/env node
// Authenticated HTTP staging checks. Read-only by default.
// Node 18+; no npm dependencies. No production payment calls.
import assert from 'node:assert/strict';
const base=(process.env.OT_STAGING_URL||'').replace(/\/+$/,'');
const merchant=process.env.OT_TEST_MERCHANT_ID||'';
const adminCookie=process.env.OT_ADMIN_COOKIE||'';
const merchantCookie=process.env.OT_MERCHANT_COOKIE||'';
const foreign=process.env.OT_FOREIGN_MERCHANT_ID||'';
const allowWrites=process.env.OT_CASE_TEST_WRITES==='I_UNDERSTAND_STAGING_WRITES';
const order=process.env.OT_CASE_TEST_ORDER_ID||'';
if(!base||!/^https:\/\/[^/]+/i.test(base)){
 console.error('Set OT_STAGING_URL to an HTTPS staging origin. Refusing to test production implicitly.');
 process.exit(2);
}
if(!merchant||!adminCookie||!merchantCookie){
 console.error('Set OT_TEST_MERCHANT_ID, OT_ADMIN_COOKIE, and OT_MERCHANT_COOKIE. Cookies are never printed.');
 process.exit(2);
}
if(allowWrites&&!order){
 console.error('Writes opted in but OT_CASE_TEST_ORDER_ID missing.');
 process.exit(2);
}
if(allowWrites&&process.env.OT_STAGING_CONFIRMED!=='yes'){
 console.error('Writes require OT_STAGING_CONFIRMED=yes. Never use live payment records.');
 process.exit(2);
}
const url=(path,params={})=>{
 const u=new URL(path,base);
 for(const [k,v] of Object.entries(params))if(v!==undefined&&v!==null&&v!=='')u.searchParams.set(k,String(v));
 return u;
};
async function request(path,{cookie='',params={},method='GET',body}={}){
 const ctrl=new AbortController();
 const timeout=setTimeout(()=>ctrl.abort(),12000);
 try{
  const r=await fetch(url(path,params),{method,redirect:'manual',signal:ctrl.signal,
   headers:{...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});
  const raw=await r.text();
  let json=null;try{json=JSON.parse(raw)}catch{}
  return {status:r.status,json,raw,contentType:r.headers.get('content-type')||''};
 }finally{clearTimeout(timeout)}
}
let count=0;
async function check(label,fn){
 try{await fn();console.log('PASS '+label);count++}
 catch(e){console.error('FAIL '+label+': '+e.message);process.exitCode=1}
}
const adminPaths=[
 '/api/admin/payment-insights/readiness',
 '/api/admin/payment-insights/case-audit-check',
 '/api/admin/payment-insights/merchants',
 '/api/admin/payment-insights/cases',
 '/api/admin/payment-insights/case-metrics',
 '/api/admin/payment-insights/case-trends',
 '/api/admin/payment-insights/case-lifecycle',
 '/api/admin/payment-insights/cases.csv'
];
for(const path of adminPaths){
 await check(`unauthenticated denied: ${path}`,async()=>{
  const r=await request(path,{params:{merchant_id:merchant}});
  assert.ok([401,403].includes(r.status),`expected 401/403, got ${r.status}`);
 });
 await check(`merchant role denied: ${path}`,async()=>{
  const r=await request(path,{cookie:merchantCookie,params:{merchant_id:merchant}});
  assert.equal(r.status,403,`expected 403, got ${r.status}`);
 });
 await check(`admin allowed or bounded: ${path}`,async()=>{
  const r=await request(path,{cookie:adminCookie,params:{merchant_id:merchant,...(path.endsWith('/case-audit-check')?{order_id:order||'staging-test-order'}:{})}});
  assert.ok([200,409].includes(r.status),`expected 200/409, got ${r.status}`);
  if(r.status===200&&path.endsWith('.csv'))assert.match(r.contentType,/text\/csv/);
 });
}
await check('schema preflight reports required columns',async()=>{
 const r=await request('/api/admin/payment-insights/readiness',{cookie:adminCookie});
 assert.equal(r.status,200);
 assert.equal(r.json?.ready,true,`missing required schema columns: ${JSON.stringify(r.json?.checks||{})}`);
});
for(const path of ['/api/merchant/payment-insights/cases','/api/merchant/payment-insights/summary']){
 await check(`merchant allowed: ${path}`,async()=>{
  const r=await request(path,{cookie:merchantCookie,params:{merchant_id:merchant,...(path.endsWith('/case-audit-check')?{order_id:order||'staging-test-order'}:{})}});
  assert.ok([200,409].includes(r.status),`expected 200/409, got ${r.status}`);
 });
 await check(`unauthenticated denied: ${path}`,async()=>{
  const r=await request(path,{params:{merchant_id:merchant}});
  assert.ok([401,403].includes(r.status),`expected 401/403, got ${r.status}`);
 });
 if(foreign)await check(`cross-merchant denied: ${path}`,async()=>{
  const r=await request(path,{cookie:merchantCookie,params:{merchant_id:foreign}});
  assert.equal(r.status,403,`expected 403, got ${r.status}`);
 });
}
if(allowWrites){
 const marker=`staging-regression-${Date.now()}`;
 let beforeAudit=null;
 await check('capture audit count before case write',async()=>{
  const r=await request('/api/admin/payment-insights/case-audit-check',{
   cookie:adminCookie,params:{merchant_id:merchant,order_id:order}});
  assert.equal(r.status,200);
  beforeAudit=r.json?.audit_count;
  assert.ok(Number.isInteger(beforeAudit),'audit count missing');
 });
 await check('opt-in case write and readback (staging ONLY)',async()=>{
  const r=await request('/api/merchant/payment-insights/cases',{cookie:merchantCookie,method:'POST',
   body:{merchant_id:merchant,order_id:order,status:'investigating',note:marker}});
  assert.equal(r.status,200,`write expected 200, got ${r.status}`);
  const list=await request('/api/merchant/payment-insights/cases',{cookie:merchantCookie,params:{merchant_id:merchant}});
  assert.equal(list.status,200);
  assert.ok(list.json?.cases?.some(c=>c.order_id===order&&c.history?.some(h=>h.note===marker)),
   'case note not persisted');
 });
 await check('audit log count increments with case note',async()=>{
  const r=await request('/api/admin/payment-insights/case-audit-check',{
   cookie:adminCookie,params:{merchant_id:merchant,order_id:order}});
  assert.equal(r.status,200);
  assert.equal(r.json?.audit_count,beforeAudit+1,'audit insert not observed');
  assert.equal(r.json?.case_exists,true);
 });
 if(process.env.OT_CASE_TEST_CONCURRENCY==='I_UNDERSTAND_PARALLEL_WRITES'){
  await check('parallel case writes retain both notes and audits (staging ONLY)',async()=>{
   const before=await request('/api/admin/payment-insights/case-audit-check',{
    cookie:adminCookie,params:{merchant_id:merchant,order_id:order}});
   assert.equal(before.status,200);
   const nonce=Date.now();
   const notes=[`staging-concurrent-A-${nonce}`,`staging-concurrent-B-${nonce}`];
   const results=await Promise.all(notes.map(note=>request('/api/merchant/payment-insights/cases',{
    cookie:merchantCookie,method:'POST',body:{merchant_id:merchant,order_id:order,status:'investigating',note}})));
   for(const result of results)assert.equal(result.status,200,`parallel write returned ${result.status}`);
   const after=await request('/api/admin/payment-insights/case-audit-check',{
    cookie:adminCookie,params:{merchant_id:merchant,order_id:order}});
   assert.equal(after.status,200);
   assert.equal(after.json?.audit_count,before.json?.audit_count+2,'audit count did not advance by two');
   assert.equal(after.json?.note_count,before.json?.note_count+2,'case history lost a concurrent note');
   const read=await request('/api/merchant/payment-insights/cases',{
    cookie:merchantCookie,params:{merchant_id:merchant}});
   assert.equal(read.status,200);
   const record=read.json?.cases?.find(c=>c.order_id===order);
   for(const note of notes)assert.ok(record?.history?.some(h=>h.note===note),`missing note ${note}`);
  });
 }else console.log('SKIP parallel mutation test (explicit opt-in required)');
}else console.log('SKIP mutation checks (read-only default)');
console.log(`RESULT ${count} staging HTTP checks passed${process.exitCode?' with failures':''}`);
