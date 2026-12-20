import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {initializeGatewayTerms,payoutTerms,reviewedTerms} from '../north-compensation.js';
import {residualCents} from '../ambassador-payout-policy.js';

test('MySQL temporary tables – independent defaults, overrides and repeatable migration',{skip:process.env.GATEWAY_TERMS_TEMP_TEST!=='1'},async()=>{
 const conn=await pool.getConnection();
 try{
  const names=new Set(['north_default_compensation','north_ambassador_compensation','card_commission_terms']);
  async function query(sql,params=[]){
   sql=sql.replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE ');
   assert.match(sql,/^(?:CREATE TEMPORARY TABLE|SELECT |INSERT INTO |UPDATE )/);
   let hits=0;
   sql=sql.replace(/\b(FROM|JOIN|INTO|^UPDATE|TABLE(?: IF NOT EXISTS)?)\s+([a-z_]\w*)/gi,(_,op,table)=>{
    assert(names.has(table));hits++;return op+' temp_ot_gateway_'+table;
   });
   assert(hits);return conn.query(sql,params);
  }
  const db={query,getConnection:async()=>({query,beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),release(){}})};
  const cols='residual_share_bps INT,upfront_bonus_cents BIGINT,upfront_bonus_duc_hundredths BIGINT,enabled BOOLEAN,version INT,updated_by CHAR(36),updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP';
  await query('CREATE TABLE north_default_compensation(id INT PRIMARY KEY,'+cols+')');
  await query('CREATE TABLE north_ambassador_compensation(ambassador_id CHAR(36) PRIMARY KEY,agreement_reference VARCHAR(250),'+cols+')');
  await query("INSERT INTO north_default_compensation VALUES(1,6750,15000,4500000,1,4,'test',CURRENT_TIMESTAMP)");
  await query("INSERT INTO north_ambassador_compensation VALUES('a','test',5050,23000,60000,1,3,'test',CURRENT_TIMESTAMP)");
  await initializeGatewayTerms(db);
  const people=[{id:'a'},{id:'b'}];
  const [a,b]=await payoutTerms(db,people);
  assert.equal(Object.keys(a.commission_terms).length,4);
  for(const t of Object.values(a.commission_terms)){
   assert.equal(t.residual_percent,'50.50');assert.equal(t.upfront_bonus_usd,'230.00');assert.equal(t.upfront_bonus_duc,'600.00');assert(!t.uses_defaults);
  }
  for(const t of Object.values(b.commission_terms))assert(t.uses_defaults&&t.residual_percent==='67.50');
  await query("UPDATE card_commission_terms SET residual_share_bps=3100,version=version+1 WHERE gateway='stripe' AND ambassador_id=''");
  await query("UPDATE card_commission_terms SET inherits=1,version=version+1 WHERE gateway='stripe' AND ambassador_id='a'");
  await initializeGatewayTerms(db);
  const [newA,newB]=await payoutTerms(db,people);
  await assert.rejects(reviewedTerms(db,'stripe','a',a.commission_terms.stripe.revision),{status:409});
  const t=await reviewedTerms(db,'stripe','a',newA.commission_terms.stripe.revision);
  assert.equal(residualCents(10000,t.residual_share_bps),3100);
  assert.equal(newA.commission_terms.north.residual_percent,'50.50');
  assert.equal(newB.commission_terms.stripe.residual_percent,'31.00');
  assert.equal(newB.commission_terms.shift4.residual_percent,'67.50');
  const [[totals]]=await query('SELECT COUNT(*) n FROM card_commission_terms');
  assert.equal(Number(totals.n),8);
 }finally{conn.destroy();await pool.end();}
});
