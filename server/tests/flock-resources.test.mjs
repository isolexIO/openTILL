import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resourceSample, trackPoll, usageView } from '../flock-resources.js';
import { resourceOverview } from '../flock-store.js';

const agent={cpu_pct:123.45,rss_bytes:123000,uptime_s:90,cache_bytes:42,cache_items:1};
const host={cpu_pct:8.5,ram_used_bytes:22,ram_total_bytes:100,disk_used_bytes:510,disk_total_bytes:1024};
const peer=()=>({seen:100_000,fingerprint:'current',rtt:52.3,proved:100_000});
const sample=(p,resources,version='1.1.0')=>trackPoll(p,{resources,version,sent:10});
const read=p=>usageView(p,p.fingerprint,p.seen);

test('only aggregate, bounded resource fields survive the agent boundary',()=>{
  assert.deepEqual(resourceSample({...agent,path:'/fake',host:{...host,hostname:'private'}}),{...agent,host});
  for(const bad of [null,[],true,{}, {...agent,cpu_pct:'4'}, {...agent,rss_bytes:-1},
    {...agent,cpu_pct:Infinity},{...agent,cache_items:4097},{...agent,cache_bytes:32*1024*1024+1},
    {...agent,uptime_s:1.2}]) assert.equal(resourceSample(bad),null);
  for(const invalid of [{cpu_pct:101},{ram_total_bytes:21},{ram_used_bytes:-1}])
    assert.deepEqual(resourceSample({...agent,host:{...host,...invalid}}),agent);
  assert.deepEqual(resourceSample({...agent,host:{...host,disk_used_bytes:2048}}).host,
    {...host,disk_total_bytes:null,disk_used_bytes:null});
});

test('accept first CPU warmup, discard host after opt-out and expire reports independently of polls',()=>{
  const p=peer();
  sample(p,{...agent,cpu_pct:null,host});
  assert.deepEqual(read(p).history,[]);
  assert.equal(read(p).latency_ms,52);
  assert.deepEqual(read(p).agent.host,host);
  p.seen+=10_000;
  sample(p,agent);
  const at=read(p).reported_at;
  assert.deepEqual(read(p).agent,agent);
  for(let i=0;i<3;i++){
    p.seen+=14_000;
    sample(p,i?undefined:{cpu_pct:'bad'});
  }
  assert.equal(read(p).reported_at,at);
  assert.equal(read(p).sent_bytes,50);
  p.seen+=3000;
  sample(p);
  assert.equal(read(p).agent,null);
  assert.equal(read(p).reported_at,null);
  assert.deepEqual(read(p).history,[]);
  assert.equal(usageView(p,'wrong',p.seen),null);
  assert.equal(usageView(p,null,p.seen),null);
  assert.equal(usageView(p,'current',p.seen+45_000),null);
  sample(p,{...agent,cpu_pct:1});
  assert.deepEqual(read(p).history,[1]);
});

test('bound CPU history and separate restart, version and inactivity sessions',()=>{
  const p=peer();
  for(let i=0;i<25;i++){
    p.seen+=10_000;
    sample(p,{...agent,cpu_pct:i});
    sample(p);
  }
  assert.deepEqual(read(p).history,Array.from({length:20},(_,i)=>i+5));
  assert.equal(read(p).latency_ms,null);
  assert.equal(read(p).sent_bytes,500);
  sample(p,{...agent,uptime_s:1,cpu_pct:null});
  assert.equal(read(p).session_s,0);
  assert.equal(read(p).sent_bytes,10);
  assert.deepEqual(read(p).history,[]);
  sample(p,agent);
  sample(p,undefined,'1.0.0');
  assert.equal(read(p).agent,null);
  assert.equal(read(p).sent_bytes,10);
  p.proved=p.seen;
  p.seen+=45_000;
  sample(p,undefined,'1.0.0');
  assert.equal(read(p).latency_ms,null);
  assert.equal(read(p).sent_bytes,10);
  assert.equal(read(p).session_s,0);
});

test('resource refresh only returns authorized node readings and never returns credentials',async()=>{
  const rows=[{id:2,operator_id:'one',token_hash:'hash2'},{id:3,operator_id:'two',token_hash:'hash3'}];
  const db={async query(sql,params){
    if(sql==='SELECT id,token_hash FROM flock_nodes ORDER BY id'){
      assert.deepEqual(params,[]);
      return [rows];
    }
    assert.equal(sql,'SELECT id,token_hash FROM flock_nodes WHERE operator_id=? ORDER BY id');
    assert.deepEqual(params,['one']);
    return [rows.filter(r=>r.operator_id===params[0])];
  }};
  const relay={resources(id,hash){assert.equal(hash,'hash'+id);return {sent_bytes:id};}};
  const op={user:{id:'one',role:'builder',status:'active',profile:{}}};
  const admin={user:{...op.user,role:'super_admin'}};
  const result=id=>({id,resources:{sent_bytes:id}});
  assert.deepEqual(await resourceOverview(db,relay,op,false),{success:true,nodes:[result(2)]});
  assert.deepEqual(await resourceOverview(db,relay,admin,true),{success:true,nodes:[result(2),result(3)]});
  await assert.rejects(resourceOverview(db,relay,op,true),{status:403});
  for (const req of [{},{...op,actor:{}},{...op,demoSession:true},{...op,merchantPreview:true},
    {user:{...op.user,role:'customer'}},{user:{...op.user,status:'disabled'}}])
    await assert.rejects(resourceOverview(db,relay,req,false),{status:403});
});
