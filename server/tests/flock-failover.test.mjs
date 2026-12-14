import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  autoBalance, cardsFor, effectiveEntry, issueCode, manageFlock, overview, proofFor,
} from '../flock-store.js';

// Local SQL fixture with a controlled clock. The MySQL lifecycle suite covers
// native upserts, locking and DATETIME(3) parsing.
function fixture(t, latencies=[20,30,75,81]) {
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  let now=Date.now()-10000;
  const advance=(ms=137)=>now+=ms;
  sql.function('JSON_UNQUOTE',value=>value);
  sql.function('UTC_TIMESTAMP',{varargs:true},()=>now);
  sql.exec(`CREATE TABLE flock_policy(id,enabled,rate_duc,changed_at,launched_at);
    INSERT INTO flock_policy VALUES(1,1,7,0,0);
    CREATE TABLE users(id PRIMARY KEY,email,role,profile,status);
    CREATE TABLE user_wallets(user_id,wallet_address);
    CREATE TABLE flock_nodes(id PRIMARY KEY,operator_id,status,token_hash,verified_at,approved_at,
      last_seen_at,version,served,code_hash,expires_at);
    CREATE TABLE entity_records(id PRIMARY KEY,entity_name,record_json,created_at);
    CREATE TABLE flock_assignments(merchant_id PRIMARY KEY,node_id,assigned_at);
    CREATE TABLE flock_routes(merchant_id PRIMARY KEY,node_id,assigned_at);
    CREATE TABLE flock_coverage(node_id,merchant_id,starts_at,ends_at,rate_duc,
      PRIMARY KEY(node_id,merchant_id,starts_at));
    CREATE TABLE audit_logs(user_id,action,entity_name,record_id,ip_address,details);`);
  const db={
    getConnection:async()=>db, release(){},
    beginTransaction:()=>sql.exec('BEGIN'), commit:()=>sql.exec('COMMIT'), rollback:()=>sql.exec('ROLLBACK'),
    async query(statement,params=[]) {
      if (/FOR UPDATE|^(INSERT|UPDATE)/.test(statement)) assert.ok(sql.isTransaction);
      let i=0;
      const query=statement.replace(' FOR UPDATE','')
        .replaceAll('BINARY ','')
        .replace(/ON DUPLICATE KEY UPDATE node_id=VALUES\(node_id\),assigned_at=VALUES\(assigned_at\)/,
          'ON CONFLICT(merchant_id) DO UPDATE SET node_id=excluded.node_id,assigned_at=excluded.assigned_at')
        .replaceAll('?',()=>{
          const arg=params[i++];
          if (!Array.isArray(arg)) return '?';
          return arg.map(v=>Array.isArray(v)?'('+v.map(()=>'?').join(',')+')':'?').join(',');
        });
      const args=params.flat(2).map(v=>v instanceof Date ? +v : v);
      const stmt=sql.prepare(query);
      if (!query.startsWith('SELECT')) return [{affectedRows:stmt.run(...args).changes}];
      const rows=stmt.all(...args);
      for (const row of rows) for (const key of Object.keys(row)) {
        if (row[key]!=null && /_at$|_since$|^now$/.test(key)) row[key]=new Date(row[key]);
      }
      return [rows];
    },
  };
  const relay={
    peers:new Map(),sweep(){},close(id){this.peers.delete(id);},
    live(id,hash){return this.peers.get(id)===hash;},
    latency(id){return latencies[id-2];},
  };
  const reconnect=id=>relay.peers.set(id,'mock-'+id);
  for (let id=2;id<latencies.length+2;id++) {
    sql.prepare("INSERT INTO users VALUES(?,NULL,'builder','{}','active')").run('user-'+id);
    sql.prepare("INSERT INTO user_wallets VALUES(?,?)").run('user-'+id,'wallet-'+id);
    reconnect(id);
    sql.prepare("INSERT INTO flock_nodes VALUES(?,?,'active',?,?,?,NULL,NULL,0,NULL,NULL)")
      .run(id,'user-'+id,relay.peers.get(id),now,now);
  }
  const shop=(id,home)=>{
    sql.prepare("INSERT INTO entity_records VALUES(?,'Merchant',?,?)")
      .run(id,JSON.stringify({status:'active',business_name:id,private:true}),now);
    if (home!==undefined) sql.prepare('INSERT INTO flock_assignments VALUES(?,?,?)').run(id,home,now);
  };
  const admin={user:{id:'admin',role:'super_admin',status:'active'},ip:'127.0.0.1'};
  const manage=body=>manageFlock(db,relay,{...admin,body});
  const state=()=>overview(db,relay,admin,true);
  const entry=id=>effectiveEntry(db,relay,id);
  const balance=()=>autoBalance(db,relay);
  const proof=id=>proofFor(db,{id,fingerprint:'mock-'+id,version:'1.0.0'});
  const route=id=>sql.prepare('SELECT node_id,assigned_at FROM flock_routes WHERE merchant_id=?').get(id);
  return {db,relay,sql,latencies,reconnect,shop,advance,entry,manage,state,balance,proof,route};
}

test('first lookup repairs missing routes, balances close peers and stays put until home returns',async t=>{
  const {shop,relay,entry,state,advance,reconnect,latencies,route,db}=fixture(t);
  for (const id of ['a','b','c','d']) shop(id,2);
  shop('manual',null);
  assert.deepEqual(await entry('a'),{home:2,node:2});
  relay.close(2);
  const switchTime=advance();
  assert.deepEqual(await entry('a'),{home:2,node:3});
  assert.equal(route('a').assigned_at,switchTime);
  assert.deepEqual(await entry('b'),{home:2,node:4});
  assert.deepEqual((await state()).nodes.map(n=>[n.id,n.home_count,n.merchant_count,n.temp_count]),[
    [2,4,0,0],[3,0,2,2],[4,0,2,2],[5,0,0,0],
  ]);
  assert.deepEqual((await state()).merchants.map(m=>[m.id,m.node_id,m.effective_node_id]),[
    ['a',2,3],['b',2,4],['c',2,3],['d',2,4],['manual',null,null],
  ]);
  assert.deepEqual(await cardsFor(db,2),[]);
  assert.deepEqual(await cardsFor(db,3),[{id:'a',business_name:'a'},{id:'c',business_name:'c'}]);
  latencies[3]=1;
  latencies[1]=400;
  advance();
  await state();
  assert.deepEqual(await entry('a'),{home:2,node:3});
  assert.equal(route('a').assigned_at,switchTime);
  assert.deepEqual(await entry('manual'),{home:null,node:null});
  assert.deepEqual(await entry('unknown'),{home:null,node:null});
  reconnect(2);
  const restored=advance();
  assert.deepEqual(await entry('a'),{home:2,node:2});
  assert.equal(route('b').assigned_at,restored);
  assert.deepEqual(await cardsFor(db,3),[]);
});

test('fallback uses main on total outage, honors health and ownership, and returns automatically',async t=>{
  const {shop,relay,entry,sql,advance,balance,reconnect,route}=fixture(t);
  shop('a',2);
  sql.exec("UPDATE flock_nodes SET verified_at=0 WHERE id=2; UPDATE flock_nodes SET approved_at=NULL WHERE id=3;");
  sql.exec("UPDATE users SET status='disabled' WHERE id='user-4';");
  assert.deepEqual(await entry('a'),{home:2,node:5});
  relay.peers.clear();
  advance();
  assert.equal(await balance(),0);
  assert.equal(route('a').node_id,null);
  assert.deepEqual(await entry('a'),{home:2,node:null});
  reconnect(5);
  assert.deepEqual(await entry('a'),{home:2,node:5});
  sql.exec(`UPDATE users SET profile='{"is_demo":true}' WHERE id='user-5'`);
  assert.deepEqual(await entry('a'),{home:2,node:null});
});

test('a peer lost during commit gets replaced before directing a sign-in',async t=>{
  const {db,shop,relay,entry,route}=fixture(t);
  shop('a',2);
  relay.close(2);
  const commit=db.commit;
  db.commit=()=>{commit(); relay.close(3);};
  assert.deepEqual(await entry('a'),{home:2,node:4});
  assert.equal(route('a').node_id,4);
});

test('steady authentication checks avoid writes, full fleet scans, and the policy lock',async t=>{
  const {db,shop,balance,entry,relay,sql}=fixture(t,[2,15]);
  shop('a',2);
  shop('portable',2);
  shop('manual',null);
  await balance();
  const calls=[];
  const query=db.query;
  db.query=async (q,...args)=>{calls.push(q);return query(q,...args);};
  async function steady(id,expected,count=1) {
    calls.length=0;
    assert.deepEqual(await entry(id),expected);
    assert.equal(calls.length,count);
    assert.ok(calls.every(q=>q.startsWith('SELECT') && !/FOR UPDATE|ORDER BY a.assigned_at/.test(q)));
    assert.match(calls[0],/WHERE a\.merchant_id=\?/);
  }
  await steady('a',{home:2,node:2});
  await steady('manual',{home:null,node:null});
  await steady('unknown',{home:null,node:null});
  relay.close(2);
  await entry('portable');
  await steady('a',{home:2,node:3});
  sql.exec("UPDATE flock_nodes SET status='pending' WHERE id=3");
  await entry('portable');
  await steady('a',{home:2,node:null},2);
  relay.close(3);
  await steady('a',{home:2,node:null});
});

test('temporary load counts toward capacity, more distant hosts and main take overflow',async t=>{
  const {shop,relay,balance,entry,manage,state}=fixture(t,[2,10,100]);
  for (let i=0;i<99;i++) {shop('n3-'+i,3);shop('n4-'+i,4);}
  for (const id of ['a','b','c']) shop(id,2);
  relay.close(2);
  assert.equal(await balance(),0);
  assert.deepEqual(await entry('a'),{home:2,node:3});
  assert.deepEqual(await entry('b'),{home:2,node:4});
  assert.deepEqual(await entry('c'),{home:2,node:null});
  shop('new');
  assert.equal(await balance(),0);
  await assert.rejects(manage({action:'assign',merchant_id:'new',node_id:3}),{status:409});
  assert.deepEqual((await state()).nodes.map(n=>n.merchant_count),[0,100,100]);
});

test('pausing, credential revocation and manual reassignment update service atomically',async t=>{
  const {db,shop,relay,balance,manage,entry,route,sql}=fixture(t);
  shop('new');
  assert.equal(await balance(),1);
  await manage({action:'status',node_id:2,status:'paused'});
  assert.equal(route('new').node_id,3);
  await issueCode(db,relay,{user:{id:'user-3',status:'active',role:'builder'},loginWallet:'wallet-3',ip:'127.0.0.1',body:{node_id:3}});
  assert.equal(route('new').node_id,4);
  assert.deepEqual(await entry('new'),{home:2,node:4});
  await manage({action:'assign',merchant_id:'new',node_id:null});
  assert.deepEqual(await entry('new'),{home:null,node:null});
  assert.equal(route('new').node_id,null);
  assert.equal(await balance(),0);
  sql.exec("CREATE TRIGGER block BEFORE UPDATE ON flock_routes BEGIN SELECT RAISE(ABORT,'fixture abort'); END;");
  await assert.rejects(manage({action:'assign',merchant_id:'new',node_id:4}),/fixture abort/);
  assert.deepEqual(await entry('new'),{home:null,node:null});
});

test('main never earns coverage on manual assignment or during emergency fallback',async t=>{
  const {shop,balance,proof,entry,relay,reconnect,advance,sql}=fixture(t,[15]);
  shop('a',2);
  shop('manual',null);
  await balance();
  const home=proof(2);
  const start=await home.confirm(null);
  const ids=['a','manual'];
  advance();
  const last=await home.confirm({timestamp:start,ids});
  relay.close(2);
  advance();
  assert.deepEqual(await entry('a'),{home:2,node:null});
  assert.deepEqual(await home.cards(),[]);
  advance();
  const stale=await home.confirm({timestamp:last,ids});
  assert.equal(sql.prepare('SELECT COUNT(*) AS hits FROM flock_coverage').get().hits,1);
  reconnect(2);
  const recovered=advance();
  assert.deepEqual(await entry('a'),{home:2,node:2});
  advance();
  const end=await home.confirm({timestamp:stale,ids});
  assert.deepEqual(sql.prepare('SELECT * FROM flock_coverage ORDER BY starts_at').all()
    .map(row=>[row.node_id,row.merchant_id,row.starts_at,row.ends_at]),
    [[2,'a',start,last],[2,'a',recovered,end]]);
});

test('only the effective node receives bounded proof windows after transitions',async t=>{
  const {shop,balance,proof,entry,relay,reconnect,advance,sql}=fixture(t,[15,20]);
  shop('a',2);
  await balance();
  const home=proof(2),backup=proof(3);
  const start=await home.confirm(null);
  advance();
  const last=await home.confirm({timestamp:start,ids:['a']});
  const backupStart=await backup.confirm(null);
  relay.close(2);
  const switchAt=advance();
  await entry('a');
  assert.deepEqual(await home.cards(),[]);
  assert.deepEqual(await backup.cards(),[{id:'a',business_name:'a'}]);
  advance();
  const backupEnd=await backup.confirm({timestamp:backupStart,ids:['a']});
  reconnect(2);
  const recovered=advance();
  await entry('a');
  advance();
  await backup.confirm({timestamp:backupEnd,ids:['a']});
  const end=await home.confirm({timestamp:last,ids:['a']});
  assert.deepEqual(sql.prepare('SELECT * FROM flock_coverage ORDER BY starts_at').all()
    .map(row=>[row.node_id,row.starts_at,row.ends_at]),[[2,start,last],[3,switchAt,backupEnd],[2,recovered,end]]);
});
