import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import express from 'express';
import { digest } from '../flock-relay.js';
import { createCache } from '../../scripts/flock-node.mjs';

// Exercise the production Express handler and real relay without a live host or database.
const dbUrl=new URL('../db.js',import.meta.url).href;
const shim=registerHooks({load(url,context,next) {
  if(url===dbUrl) return {shortCircuit:true,format:'module',source:'export default {};'};
  return next(url,context);
}});
const {default:db}=await import('../db.js');
shim.deregister();
const {agentRoutes,relay}=await import('../flock-routes.js');

async function fixture(t) {
  const token=randomBytes(32).toString('base64url');
  const fingerprint=digest(token);
  const owner={id:2,status:'active',role:'builder',profile:{}};
  const state={confirmed:0};
  Object.assign(db,{
    getConnection:async()=>db, release(){}, async beginTransaction(){}, async commit(){}, async rollback(){},
    async query(sql,params) {
      if(sql.includes('WHERE n.token_hash=?'))return [params[0]===fingerprint?[owner]:[]];
      if(sql.includes('n.id=? AND n.token_hash=?'))return [[{...owner,status:'pending',owner_status:'active'}]];
      if(sql.includes('FROM flock_policy'))return [[{enabled:false}]];
      if(sql.includes('UTC_TIMESTAMP(3) AS now'))return [[{now:new Date()}]];
      if(sql.startsWith('UPDATE flock_nodes SET verified_at=')){
        assert.ok(params[3]===2&&params[4]===fingerprint);
        state.confirmed++;
        return [{affectedRows:1}];
      }
      throw Error('Unexpected query');
    }
  });
  relay.probe=async id=>assert.equal(id,2);
  const app=express();
  app.use(express.json(),agentRoutes);
  app.use((_error,_req,res,_next)=>res.status(500).json({error:'Handler failed'}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>server.once('listening',resolve).once('error',reject));
  t.after(async()=>{
    relay.close(2);
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  });
  const poll=(reply,signal,credential=token,resources)=>fetch('http://127.0.0.1:'+server.address().port+'/api/flock/agent/poll',{
    method:'POST',signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},
    body:JSON.stringify({version:'1.0.0',reply,resources})
  });
  return {state,poll,fingerprint};
}

test('authenticated HTTP polls complete a node proof and release disconnected long polls',{timeout:8000},async t=>{
  const {state,poll,fingerprint}=await fixture(t);
  const reply=createCache();
  const sample={cpu_pct:0.03,rss_bytes:80000,uptime_s:22,cache_bytes:0,cache_items:0};
  const put=await poll(undefined,undefined,undefined,sample);
  assert.equal(put.status,200);
  const command=await put.json();
  assert.equal(command.type,'put');
  const get=await poll(reply(command));
  assert.equal(get.status,200);
  const lookup=await get.json();
  assert.equal(lookup.type,'get');
  const controller=new AbortController();
  const pending=poll(reply(lookup),controller.signal);
  for(let i=0;i<100 && !relay.live(2,fingerprint);i++)await delay(10);
  assert.equal(state.confirmed,1);
  assert.equal(relay.live(2,fingerprint),true);
  const usage=relay.resources(2,fingerprint);
  assert.deepEqual(usage.agent,sample);
  assert.ok(usage.received_bytes>0 && usage.sent_bytes>0);
  assert.equal(relay.resources(2,'replaced'),null);
  assert.equal(typeof relay.peers.get(2).wait,'function');
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  for(let i=0;i<100 && relay.peers.get(2).wait;i++)await delay(10);
  assert.equal(relay.peers.get(2).wait,null);
});

test('invalid agent credentials never create a peer or record a successful check',async t=>{
  const {state,poll}=await fixture(t);
  const response=await poll(null,undefined,randomBytes(32).toString('base64url'));
  assert.equal(response.status,401);
  assert.equal(state.confirmed,0);
  assert.equal(relay.peers.size,0);
});
