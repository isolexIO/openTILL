#!/usr/bin/env node
// Destructive-in-transaction staging probe; all writes must be rolled back.
// Never run against production. Requires existing server/db.js credentials.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

if(process.env.OT_ROLLBACK_TEST_ENABLED!=='I_UNDERSTAND_DB_WRITES'||
   process.env.OT_STAGING_CONFIRMED!=='yes'||
   !process.env.OT_EXPECTED_STAGING_DB){
 console.error('Refusing database access: set OT_ROLLBACK_TEST_ENABLED=I_UNDERSTAND_DB_WRITES, OT_STAGING_CONFIRMED=yes and OT_EXPECTED_STAGING_DB.');
 process.exit(2);
}
const {default:pool}=await import('../server/db.js');
const id='rollback_'+crypto.randomUUID().replaceAll('-','');
const entity='MigrationRollbackProbe';
let conn;
try{
 conn=await pool.getConnection();
 const [db]=await conn.query('SELECT DATABASE() AS name');
 const name=String(db[0]?.name||'');
 assert.equal(name,process.env.OT_EXPECTED_STAGING_DB,'Connected database differs from explicitly approved staging database');
 const [engines]=await conn.query(`SELECT TABLE_NAME, ENGINE FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('entity_records','audit_logs')`);
 assert.equal(engines.length,2,'Both persistence tables must exist');
 for(const t of engines)assert.equal(String(t.ENGINE).toUpperCase(),'INNODB',`${t.TABLE_NAME} must support transactions`);
 const [before]=await conn.query('SELECT COUNT(*) AS n FROM entity_records WHERE entity_name=? AND id=?',[entity,id]);
 assert.equal(Number(before[0].n),0);
 await conn.beginTransaction();
 try{
  await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',
   [entity,id,JSON.stringify({id,staging_rollback_probe:true})]);
  await conn.query(`INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details)
   VALUES (?,?,?,?,?,?)`,[null,'migration_rollback_probe',entity,id,'127.0.0.1','{}']);
  const [inside]=await conn.query('SELECT COUNT(*) AS n FROM entity_records WHERE entity_name=? AND id=?',[entity,id]);
  assert.equal(Number(inside[0].n),1,'Uncommitted entity write not visible inside transaction');
 }finally{
  await conn.rollback();
 }
 const [after]=await conn.query('SELECT COUNT(*) AS n FROM entity_records WHERE entity_name=? AND id=?',[entity,id]);
 const [audit]=await conn.query('SELECT COUNT(*) AS n FROM audit_logs WHERE entity_name=? AND record_id=?',[entity,id]);
 assert.equal(Number(after[0].n),0,'Entity row survived rollback');
 assert.equal(Number(audit[0].n),0,'Audit row survived rollback');
 console.log('PASS staging transaction rollback: both entity and audit inserts reverted');
 console.log('PASS both persistence tables use InnoDB');
 console.log('PASS database name matches approved staging target');
}catch(e){
 if(conn)await conn.rollback().catch(()=>{});
 console.error('FAIL staging rollback probe:',e.message);
 process.exitCode=1;
}finally{conn?.release()}
