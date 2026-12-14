import test from 'node:test';
import assert from 'node:assert/strict';
import {canManageFlock,superAdminTab,SUPER_ADMIN_TABS,insightNumber,attentionState,requestSuperAdminInsights} from './superAdminInsights.js';

const snapshot=()=>({success:true,checked_at:'2026-12-02T12:00:00Z',metrics:[],attention:[],gateways:[],health:{api:'responding',database:'reachable'}});
test('dashboard replaces legacy pending links while all existing administration destinations remain navigable',()=>{
  for(const value of [null,undefined,'','pending','unknown','https://example.com/','__proto__'])assert.equal(superAdminTab(value),'dashboard');
  for(const value of ['north-payments','ads','merchants','customers','dealers','builders','support','payouts','chips','reports'])assert.equal(superAdminTab(value),value);
  assert.ok(!SUPER_ADMIN_TABS.includes('pending'));assert.equal(new Set(SUPER_ADMIN_TABS).size,SUPER_ADMIN_TABS.length);
});
test('Flock network menu requires a direct Super Admin or root session', () => {
  assert.equal(superAdminTab('flock'), 'flock');
  for (const role of ['super_admin', 'root_admin']) {
    assert.equal(canManageFlock({ role }), true);
    for (const flag of ['is_impersonating', 'is_demo', 'demo_session']) {
      assert.equal(canManageFlock({ role, [flag]: true }), false);
    }
  }
  for (const user of [undefined, {}, { role:'admin' }, { role:'merchant_owner' }, { role:'customer' }]) {
    assert.equal(canManageFlock(user), false);
  }
});
test('unknown, missing and invalid metrics never appear as zero',()=>{
  assert.equal(insightNumber(0),'0');assert.equal(insightNumber(12),'12');
  for(const value of [null,undefined,'0','',NaN,Infinity,-1,{}])assert.equal(insightNumber(value),'—');
});
test('attention prioritizes nonempty urgent queues and reports unavailable queues separately',()=>{
  const input=[{id:'clear',count:0,severity:'critical'},{id:'warning',count:5,severity:'warning'},{id:'urgent',count:2,severity:'critical'},{id:'unknown',count:null,severity:'info'}];
  const state=attentionState(input);
  assert.deepEqual(state.rows.map(row=>row.id),['urgent','warning','unknown','clear']);
  assert.equal(state.waiting,2);assert.equal(state.unavailable,1);
  assert.equal(input[0].id,'clear','Sorting must not mutate the fetched snapshot');
});
test('dashboard request is read-only, authenticated, uncached and cancellable',async()=>{
  const controller=new AbortController();let received;
  const result=await requestSuperAdminInsights({token:'test-only-token',baseURL:'https://example.com/',signal:controller.signal,fetcher:async(url,options)=>{received={url,options};return Response.json(snapshot());}});
  assert.equal(result.success,true);assert.equal(received.url,'https://example.com/api/functions/getSuperAdminInsights');
  assert.equal(received.options.method,'POST');assert.equal(received.options.body,'{}');assert.equal(received.options.cache,'no-store');assert.equal(received.options.signal,controller.signal);assert.equal(received.options.headers.Authorization,'Bearer test-only-token');
});
test('authorization failures preserve HTTP status without reflecting raw private server details',async()=>{
  for(const status of [401,403,500])await assert.rejects(requestSuperAdminInsights({fetcher:async()=>Response.json({error:'private server detail'},{status})}),error=>error.status===status&&!error.message.includes('private server detail'));
});
test('incomplete or non-JSON snapshots fail rather than render false platform health',async()=>{
  const invalid=[{...snapshot(),success:false},{...snapshot(),metrics:null},{...snapshot(),health:null},{...snapshot(),checked_at:'invalid'}];
  for(const value of invalid)await assert.rejects(requestSuperAdminInsights({fetcher:async()=>Response.json(value)}));
  await assert.rejects(requestSuperAdminInsights({fetcher:async()=>new Response('<html>Proxy error</html>',{headers:{'content-type':'text/html'}})}));
});
