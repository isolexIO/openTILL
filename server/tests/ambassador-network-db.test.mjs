import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pool from '../db.js';
import {initializeAmbassadorNetwork,createAmbassadorNetwork,buildNetworkBatch,assertNetworkPayable} from '../ambassador-network.js';

// Opt-in MySQL integration: every table is CONNECTION-LOCAL TEMPORARY, shadowing
// schema only. No existing user, referral, payment or signing key is read/copied.
test('MySQL temporary-table network accrual, versioning, retry, rollback and payment guards',{skip:process.env.NETWORK_DB_TEST!=='1'},async()=>{
 const conn=await pool.getConnection(), adminId=randomUUID(),parentId=randomUUID(),childId=randomUUID(),parentUser=randomUUID(),childUser=randomUUID();
 const base=['users','entity_records','signup_referrals','user_wallets','ambassador_usd_payouts','ambassador_usdc_config','ambassador_usdc_wallets','audit_logs'];
 // MySQL cannot open the same TEMPORARY table twice in a self-join. A second
 // empty temporary copy provides the independent comparison side in this test.
 const query=(sql,args)=>conn.query(sql.replace('JOIN user_wallets b ','JOIN network_test_user_wallets b ').replace('JOIN ambassador_usdc_wallets b ','JOIN network_test_usdc_wallets b '),args);
 const created=[];const wrapper={query,getConnection:async()=>({query,beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),release(){}})};
 try{
  for(const name of base){const [[ddl]]=await conn.query(`SHOW CREATE TABLE ${name}`);await conn.query(ddl['Create Table'].replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE '));created.push(name);}
  await conn.query('CREATE TEMPORARY TABLE network_test_user_wallets LIKE user_wallets');created.push('network_test_user_wallets');
  await conn.query('CREATE TEMPORARY TABLE network_test_usdc_wallets LIKE ambassador_usdc_wallets');created.push('network_test_usdc_wallets');
  const schema={query:async(sql,args)=>{if(sql.startsWith('CREATE TABLE IF NOT EXISTS')){sql=sql.replace('CREATE TABLE IF NOT EXISTS','CREATE TEMPORARY TABLE IF NOT EXISTS');created.push(sql.match(/EXISTS (\w+)/)[1]);}return conn.query(sql,args);}};
  await initializeAmbassadorNetwork(schema);
  await conn.query('INSERT INTO ambassador_usdc_config(id) VALUES(1)');
  for(const [id,role,ambassadorId]of[[adminId,'super_admin',null],[parentUser,'ambassador',parentId],[childUser,'ambassador',childId]])await conn.query('INSERT INTO users(id,name,email,password_hash,role,status,profile) VALUES(?,?,?,?,?,?,?)',[id,'Integration test',id+'@example.invalid','!test',role,'active',JSON.stringify(ambassadorId?{ambassador_id:ambassadorId}:{})]);
  for(const [id,user_id]of[[parentId,parentUser],[childId,childUser]])await conn.query("INSERT INTO entity_records(entity_name,id,record_json) VALUES('Ambassador',?,?)",[id,JSON.stringify({id,user_id,name:'Network test',status:'active'})]);
  await conn.query("INSERT INTO signup_referrals(user_id,account_type,account_id,referrer_type,referrer_id) VALUES(?,'ambassador',?,'Ambassador',?)",[childUser,childId,parentId]);
  const service=createAmbassadorNetwork({db:wrapper}),request=body=>({user:{id:adminId,role:'super_admin',profile:{}},ip:null,body});
  const body={ambassador_id:parentId,allow_sub_ambassadors:true,enabled:true,commission_percent:'12.50',signup_bonus_usd:'25.00',autopay_enabled:false,agreement_reference:'Test agreement',expected_version:0};
  assert.equal((await service.saveTerms(request(body))).terms.version,1);
  await assert.rejects(service.saveTerms(request(body)),e=>e.status===409);
  // Force exact microsecond same-second ordering without wall-clock sleeps.
  await conn.query("UPDATE ambassador_network_program SET started_at='2026-12-03 10:00:00.000001'");
  await conn.query("UPDATE ambassador_network_terms_history SET effective_at='2026-12-03 10:00:00.000002'");
  const source1=randomUUID(),source2=randomUUID(),source3=randomUUID();
  const source=async(id,amount,stamp)=>conn.query("INSERT INTO ambassador_usd_payouts(id,ambassador_id,kind,source_key,source_reference,amount_cents,currency,funding_reference,reviewed_by,created_at) VALUES(?,?,'north_residual',?,?,?,'usd','funds-verified',?,?)",[id,childId,id.padEnd(64,'0'),id,amount,adminId,stamp]);
  await source(source1,10005,'2026-12-03 10:00:00.000003');
  const first=await buildNetworkBatch({db:wrapper});assert.equal(first.awards_count,2);assert.equal(first.total_cents,3750);
  assert.equal((await buildNetworkBatch({db:wrapper})).awards_count,0);
  let [awards]=await conn.query('SELECT * FROM ambassador_network_awards');assert.equal(awards.length,2);
  const [[childPayout]]=await conn.query('SELECT * FROM ambassador_usd_payouts WHERE id=?',[source1]);assert.equal(Number(childPayout.amount_cents),10005);
  const [[parentPayout]]=await conn.query('SELECT * FROM ambassador_usd_payouts WHERE id=?',[awards[0].payout_id]);
  await assert.rejects(assertNetworkPayable(wrapper,parentPayout),e=>e.status===409);
  await conn.query("UPDATE ambassador_usd_payouts SET status='usdc_paid' WHERE id=?",[source1]);await assertNetworkPayable(wrapper,parentPayout);
  await source(source2,20000,'2026-12-03 10:00:00.000004');
  await conn.query("UPDATE users SET status='suspended' WHERE id=?",[parentUser]);assert.equal((await buildNetworkBatch({db:wrapper})).awards_count,0);
  await conn.query("UPDATE users SET status='active' WHERE id=?",[parentUser]);const resumed=await buildNetworkBatch({db:wrapper});assert.equal(resumed.awards_count,1);assert.equal(resumed.total_cents,2500);
  // A later agreement cannot reprice old sources or pay the referral bonus twice.
  await service.saveTerms(request({...body,expected_version:1,commission_percent:'20.00'}));
  await conn.query("UPDATE ambassador_network_terms_history SET effective_at='2026-12-03 10:00:00.000005' WHERE version=2");
  await source(source3,30000,'2026-12-03 10:00:00.000006');const changed=await buildNetworkBatch({db:wrapper});assert.equal(changed.awards_count,1);assert.equal(changed.total_cents,6000);
  const [[bonus]]=await conn.query("SELECT COUNT(*) AS total FROM ambassador_network_awards WHERE kind='sub_ambassador_bonus'");assert.equal(Number(bonus.total),1);
  const summary=await service.admin(request({}));assert.equal(summary.batches.length,3);assert.equal(summary.awards.length,4);
  const own=await service.status({user:{id:parentUser,role:'ambassador',profile:{ambassador_id:parentId}}});assert.equal(own.awards.length,4);
  const other=await service.status({user:{id:childUser,role:'ambassador',profile:{ambassador_id:childId}}});assert.equal(other.awards.length,0);
  // Audit failure rolls back both payable and award, and a retry is safe.
  const source4=randomUUID();await source(source4,40000,'2026-12-03 10:00:00.000007');
  const broken={getConnection:async()=>{const c=await wrapper.getConnection();return {...c,query:async(sql,args)=>{if(sql.startsWith('INSERT INTO audit_logs'))throw Error('audit outage');return c.query(sql,args);}};}};
  await assert.rejects(buildNetworkBatch({db:broken}),/audit outage/);assert.equal((await buildNetworkBatch({db:wrapper})).awards_count,1);
  assert.equal((await buildNetworkBatch({db:wrapper})).awards_count,0);
 }finally{
  await conn.rollback().catch(()=>{});
  for(const name of created.reverse())await conn.query(`DROP TEMPORARY TABLE IF EXISTS ${name}`).catch(()=>{});
  conn.release();await pool.end();
 }
});
