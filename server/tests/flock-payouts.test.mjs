import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {checkCaps, managePayments, processFlockPayments, reservePayment, units} from '../flock-payouts.js';

// Exercise the real ledger and worker without a network, RPC, keys or disk.
// The MySQL suite exercises the full processor joins. Here one controlled
// receipt can disappear between approval, reservation and broadcast.
async function fixture(t,{amount='10', daily='5', fund=true}={}) {
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  const wallet='A'.repeat(44), admin={id:'admin',role:'super_admin',status:'active'};
  const state={day:'2026-12-14',eligible:true,results:new Map(),built:[],sent:[]};
  sql.function('utc_date',()=>state.day);
  sql.function('utc_now',()=>state.day+' 12:00:00.000');
  sql.function('if',(value,yes,no)=>value?yes:no);
  sql.exec(`
    CREATE TABLE flock_policy(id INTEGER PRIMARY KEY);
    INSERT INTO flock_policy VALUES (1);
    CREATE TABLE users(id TEXT,role TEXT,status TEXT,profile TEXT);
    CREATE TABLE user_wallets(user_id TEXT,wallet_address TEXT);
    CREATE TABLE flock_nodes(id INTEGER,operator_id TEXT,status TEXT);
    INSERT INTO flock_nodes VALUES (2,'operator','active');
    CREATE TABLE audit_logs(id INTEGER PRIMARY KEY,user_id TEXT,action TEXT,entity_name TEXT,record_id TEXT,ip_address TEXT,details TEXT);
    CREATE TABLE flock_budgets(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,status TEXT,vault TEXT,source TEXT,payer TEXT,
      cipher TEXT,policy TEXT,transaction_data TEXT,last_height INTEGER,amount TEXT,fee_sol TEXT,daily_duc TEXT,
      remaining_duc NUMERIC,remaining_lamports INTEGER,enabled INTEGER DEFAULT 0,signature TEXT UNIQUE,raw_tx TEXT);
    CREATE TABLE flock_awards(id TEXT PRIMARY KEY,budget_id TEXT,node_id INTEGER,operator_id TEXT,wallet TEXT,amount TEXT,
      status TEXT,approved_by TEXT,signature TEXT UNIQUE,gross_duc TEXT,fee_lamports INTEGER,last_height INTEGER,raw_tx TEXT,
      reserved_at TEXT,paid_at TEXT,created_at TEXT DEFAULT '2026-12-14');
  `);
  sql.prepare("INSERT INTO users VALUES ('operator','builder','active',?)").run(JSON.stringify({smpf_wallet_address:wallet}));
  sql.prepare("INSERT INTO user_wallets VALUES ('operator',?)").run(wallet);
  let tail=Promise.resolve();
  const pool={
    async getConnection() {
      const previous=tail;
      let release;
      tail=new Promise(resolve=>{release=resolve;});
      await previous;
      return {...pool,beginTransaction:()=>sql.exec('BEGIN'),commit:()=>sql.exec('COMMIT'),rollback:()=>sql.exec('ROLLBACK'),release};
    },
    async query(text,params=[]) {
      if(text.includes('FROM flock_coverage')) return [state.eligible ? [{
        merchant_id:'shop',first_start:'2026-12-12 00:00:00',last_end:'2026-12-12 00:01:00',
      }] : []];
      if(text.includes('FROM audit_logs a')) return [text.includes('JOIN stripe_merchant_payments') ? [{
        node_id:2,merchant_id:'shop',attempt_id:'test',receipt:'test',entity_name:'Order',record_id:'order',
        rate_duc:'20.0000',cents:100000,target_amount:'1000',paid_at:'2026-12-12T00:00:15.000Z',
        audit_seconds:Date.parse('2026-12-12T00:00:15Z')/1000,
      }] : []];
      const statement=sql.prepare(text.replace(/ FOR UPDATE/g,'').replace(/BINARY /g,'')
        .replaceAll('UTC_TIMESTAMP(3)','utc_now()')
        .replace('remaining_duc=remaining_duc-?', 'remaining_duc=ROUND(remaining_duc-?,4)'));
      const values=params.map(v=>typeof v==='boolean'?Number(v):v);
      return /^SELECT/.test(text) ? [statement.all(...values)] : [{affectedRows:statement.run(...values).changes}];
    },
  };
  const chain={
    prepareFlockBudget: async () => ({vault:'vault',source:'source',payer:'payer',cipher:'sealed',
      policy:'policy',transaction:'unsigned',last_height:50}),
    signFlockBudget: async () => ({signature:'signed-funding',raw:'funding-bytes'}),
    async buildFlockPayment({id,wallet:destination}) {
      state.built.push({id,destination});
      if(state.buildFailure) throw state.buildFailure;
      return {gross_duc:'1.0001',gross_raw:'10000001',token_fee_raw:'1',decimals:7,cost_lamports:5000,
        signature:'signed-'+id,raw:'payment-bytes-'+id,last_height:200,...state.payment};
    },
    async flockTxStatus(signature) {
      state.duringStatus?.();
      return state.results.get(signature) || 'pending';
    },
    async broadcastFlock(bytes) {
      if(state.broadcastFailure) throw state.broadcastFailure;
      state.sent.push(bytes);
    },
  };
  const manage=(action,body={})=>managePayments(pool,{user:admin,ip:null,body:{action,...body}},chain);
  const terms={amount,daily_duc:daily,fee_sol:'0.01',signer:'vault'};
  const prepared=await manage('prepare_budget',terms);
  const id=prepared.id;
  const tick=()=>processFlockPayments(pool,chain);
  const enable=enabled=>manage('autopay',{id,enabled});
  await manage('fund_budget',{id,signed:'funding-bytes'});
  if(fund) {
    state.results.set('signed-funding','finalized');
    await tick();
    await enable(true);
  }
  return Object.assign(state,{
    wallet,sql,tick,enable,terms,manage,
    reserve:()=>reservePayment(pool,chain),
    approve:(previous='0',extra={})=>manage('approve_reward',{node_id:2,amount:'1',payout_wallet:wallet,previous_approved:previous,...extra}),
    award:()=>sql.prepare('SELECT * FROM flock_awards ORDER BY rowid DESC LIMIT 1').get(),
    budget:()=>sql.prepare('SELECT * FROM flock_budgets ORDER BY seq DESC LIMIT 1').get(),
  });
}

test('integer units enforce token and fee boundaries and distinguish the next UTC day',()=>{
  assert.equal(units('0.0001'),1n);
  for(const value of ['-1','1e-4','1.00001','1000000.0001','NaN']) assert.throws(()=>units(value));
  const limits={gross:3n,daily:4n,spent:1n,remaining:3n,fees:10n,feeBalance:10n};
  checkCaps(limits);
  assert.throws(()=>checkCaps({...limits,spent:2n}),{code:'FLOCK_NEXT_DAY'});
  for(const changes of [{fees:11n},{gross:5n},{remaining:2n},{fees:0n},{spent:-1n},{daily:2n}])
    assert.throws(()=>checkCaps({...limits,...changes}),e=>e.status===409&&e.code!=='FLOCK_NEXT_DAY');
});

test('two workers reserve once and retries replay only the committed transaction',async t=>{
  const f=await fixture(t,{amount:'1.0001',daily:'1.0001'});
  await f.approve();
  await assert.rejects(f.approve(),{status:409});
  await Promise.all([f.reserve(),f.reserve()]);
  const a=f.award();
  assert.equal(a.status,'submitted');
  assert.equal(f.built.length,1);
  assert.equal(f.built[0].destination,f.wallet);
  assert.equal(f.budget().remaining_duc,0);
  assert.equal(f.budget().remaining_lamports,9995000);
  await assert.rejects(f.manage('prepare_budget',f.terms),{status:409});
  await f.tick();
  await f.tick();
  assert.deepEqual(f.sent,[a.raw_tx,a.raw_tx]);
  f.results.set(a.signature,'finalized');
  await f.tick();
  await f.tick();
  assert.equal(f.award().status,'paid');
  assert.equal(f.award().raw_tx,null);
  assert.equal(f.built.length,1);
});

test('fee-inclusive daily overage stays approved and is reconsidered only after UTC rollover',async t=>{
  const f=await fixture(t,{daily:'2.0001'});
  await f.approve();
  await f.tick();
  f.results.set(f.award().signature,'finalized');
  await f.tick();
  await f.approve('1');
  await f.tick();
  await f.tick();
  assert.equal(f.built.length,2);
  assert.equal(f.award().status,'approved');
  assert.equal(f.budget().remaining_duc,8.9999);
  f.day='2026-12-15';
  await f.tick();
  assert.equal(f.award().status,'submitted');
  assert.equal(f.budget().remaining_duc,7.9998);
  assert.equal(f.built.length,3);
});

test('permanent caps, invalid transfer arithmetic and non-retryable signing errors go to review without debit',async t=>{
  for(const options of [{daily:'1'}, {amount:'1',daily:'1'}, {payment:{cost_lamports:10000001}},
    {payment:{token_fee_raw:'9'}},{payment:{gross_duc:'1.0000'}},{buildFailure:{status:409}}]) {
    const f=await fixture(t,options);
    await f.approve();
    Object.assign(f,{payment:options.payment,buildFailure:options.buildFailure});
    await f.tick();
    await f.tick();
    assert.equal(f.award().status,'review');
    assert.equal(f.budget().remaining_duc,Number(options.amount||10));
    assert.equal(f.budget().remaining_lamports,10000000);
    assert.equal(f.built.length,1);
    assert.equal(f.sent.length,0);
  }
});

test('transient failures retain approval or the original reservation for retry',async t=>{
  const f=await fixture(t);
  await f.approve();
  f.buildFailure={status:503};
  await assert.rejects(f.tick(),{status:503});
  assert.equal(f.award().status,'approved');
  f.buildFailure=null;
  await f.tick();
  const signed=f.award();
  f.broadcastFailure={status:503};
  await assert.rejects(f.tick(),{status:503});
  assert.equal(f.award().status,'submitted');
  f.broadcastFailure=null;
  await f.tick();
  assert.deepEqual(f.sent,[signed.raw_tx]);
  assert.equal(f.budget().remaining_duc,8.9999);
});

test('wallet, operator, amount, eligibility, signature and ledger conflicts stop pending sends',async t=>{
  for(const change of [
    f=>f.sql.exec("DELETE FROM user_wallets"),
    f=>f.sql.exec("UPDATE users SET status='disabled'"),
    f=>f.sql.exec("UPDATE flock_nodes SET status='paused'"),
    f=>f.sql.exec("UPDATE flock_awards SET wallet='other'"),
    f=>f.sql.exec("UPDATE flock_awards SET amount='2.0000'"),
    f=>f.sql.exec("UPDATE flock_awards SET raw_tx='replaced'"),
    f=>f.sql.exec("UPDATE flock_budgets SET remaining_duc=10"),
    f=>{f.eligible=false;},
  ]) {
    const f=await fixture(t);
    await f.approve();
    await f.tick();
    f.duringStatus=()=>change(f);
    await f.tick();
    assert.equal(f.sent.length,0);
    assert.equal(f.award().status,'review');
    assert.equal(f.budget().status,'review');
    assert.equal(f.budget().enabled,0);
  }
});

test('approval conflicts prevent signing, including replacement of the linked payout wallet',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.approve('0',{payout_wallet:'other'}),{status:409});
  await f.approve();
  const replacement='B'.repeat(44);
  f.sql.prepare('UPDATE users SET profile=?').run(JSON.stringify({smpf_wallet_address:replacement}));
  f.sql.prepare('UPDATE user_wallets SET wallet_address=?').run(replacement);
  await f.tick();
  assert.equal(f.award().status,'review');
  assert.equal(f.built.length,0);
});

test('paused sends stop immediately and uncertain outcomes retain both reservations',async t=>{
  const f=await fixture(t);
  await f.approve();
  await f.tick();
  await f.enable(false);
  await f.tick();
  assert.equal(f.sent.length,0);
  f.results.set(f.award().signature,'expired');
  await f.tick();
  assert.equal(f.award().status,'review');
  assert.equal(f.budget().remaining_duc,8.9999);
  assert.equal(f.budget().remaining_lamports,9995000);
});

test('a changed signed funding transaction is held before broadcast',async t=>{
  const f=await fixture(t,{fund:false});
  f.sql.exec("UPDATE flock_budgets SET raw_tx='different'");
  await f.tick();
  assert.equal(f.budget().status,'review');
  assert.equal(f.sent.length,0);
});
