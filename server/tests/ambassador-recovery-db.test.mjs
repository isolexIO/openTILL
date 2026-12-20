import test from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {initializeRecovery,saveBonusBinding,bonusSummary,acceptBonusTerms,recordRecovery,applyCredit,paymentRows,payableForTransfer} from '../ambassador-recoveries.js';
import {getSignupTerms,initializeSignupTerms,termsHash} from '../signup-terms.js';
import {initializeReferralBatches} from '../referral-batches.js';
import {bonusTerms} from '../../shared/ambassador-bonus-terms.js';

// Opt-in, synthetic data only. Use unique, connection-local temporary tables.
// Reject statements naming any unrecognized table, even if the schema changes.
test('MySQL temporary tables - opt in, prospective terms, recovery once and net USDC', {skip:process.env.BONUS_TEMP_TEST!=='1'},async()=>{
 const con=await pool.getConnection();
 try{
  const tables=new Set(['signup_terms_versions','signup_terms_current','signup_terms_acceptances','users','entity_records','audit_logs','ambassador_usd_payouts','ambassador_usdc_transfers','ambassador_bonus_acceptances','ambassador_processing_bonuses','ambassador_residual_ledger','referral_card_batches','referral_payment_sources']);
  const db={async query(sql,args=[]){
   sql=sql.replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE ');
   assert.match(sql,/^(CREATE TEMPORARY TABLE|SELECT |UPDATE |INSERT )/i);
   let hits=0;
   sql=sql.replace(/\b(FROM|JOIN|INTO|^UPDATE|TABLE(?: IF NOT EXISTS)?)\s+([a-z_]\w*)/gi,(_,op,t)=>{
    assert.ok(tables.has(t),t);hits++;return op+' test_ot_bonus_'+t;
   });
   assert.ok(hits);return con.query(sql,args);
  }};
  for(const ddl of ['users(id CHAR(36),profile JSON,status VARCHAR(20),role VARCHAR(30))','entity_records(id CHAR(36),entity_name VARCHAR(30),record_json JSON,created_at DATETIME)','audit_logs(user_id CHAR(36),action VARCHAR(80),entity_name VARCHAR(50),record_id VARCHAR(100),ip_address VARCHAR(80),details JSON)','ambassador_usd_payouts(id CHAR(36),ambassador_id CHAR(36),kind VARCHAR(40),currency CHAR(3),status VARCHAR(40),amount_cents BIGINT,transfer_id VARCHAR(100),source_reference VARCHAR(100))','ambassador_usdc_transfers(payout_id CHAR(36),status VARCHAR(30),signature VARCHAR(100),amount_units VARCHAR(30))'])await db.query('CREATE TABLE '+ddl);
  await initializeSignupTerms(db);
  const terms=await getSignupTerms(db,'ambassador');
  assert.equal(terms.version,'initial-v5-ambassador');assert.equal(terms.sha256,termsHash(terms));assert.ok(terms.content.endsWith(bonusTerms));
  await db.query("UPDATE signup_terms_current SET version_id='custom' WHERE role='ambassador'");
  await initializeSignupTerms(db);
  assert.equal((await db.query("SELECT version_id FROM signup_terms_current WHERE role='ambassador'"))[0][0].version_id,'custom');
  await db.query("UPDATE signup_terms_current SET version_id='initial-v2-ambassador' WHERE role='ambassador'");
  await initializeSignupTerms(db);
  assert.equal((await getSignupTerms(db,'ambassador')).version,terms.version);
  await initializeRecovery(db);
  await initializeReferralBatches(db);
  const a={id:'a',user_id:'owner',status:'active'},merchant={id:'m',user_id:'client',ambassador_id:'a',status:'active'};
  await db.query("INSERT INTO entity_records VALUES('a','Ambassador',?,NOW()),('m','Merchant',?,NOW())",[JSON.stringify(a),JSON.stringify(merchant)]);
  await db.query("INSERT INTO users VALUES('owner',?,'active','ambassador'),('r','{}','active','super_admin')",[JSON.stringify({ambassador_id:'a'})]);
  const req={user:{id:'r',role:'super_admin'},ip:'127.0.0.1',body:{merchant_id:'m',processing_verified:true,processing_start:'2024-01-01'}};
  const actor={user:{id:'owner',role:'ambassador'},ip:req.ip,body:{...await bonusSummary(db,a),accepted:true}};
  await assert.rejects(saveBonusBinding(db,req,a,'p','2024-01-02'));
  await assert.rejects(acceptBonusTerms(db,{...actor,actor:{}},a));
  await acceptBonusTerms(db,actor,a);
  await acceptBonusTerms(db,actor,a);
  assert.ok((await bonusSummary(db,a)).accepted);
  await db.query("UPDATE ambassador_bonus_acceptances SET accepted_at='2023-12-10' WHERE user_id='owner'");
  await assert.rejects(saveBonusBinding(db,{...req,body:{...req.body,processing_start:'2023-12-01'}},a,'p','2024-01-02'));
  await db.query("INSERT INTO referral_card_batches VALUES ('b1','m','north','first','2024-01-01',99999,'r',NOW()),('b2','other','north','other','2024-01-02',100000,'r',NOW()),('b3','m','moonpay_commerce','excluded','2024-01-01',50000,'r',NOW())");
  await assert.rejects(saveBonusBinding(db,req,a,'p','2024-01-02'),/1,000/);
  await db.query("INSERT INTO referral_card_batches VALUES ('b4','m','stripe','second','2024-01-02',1,'r',NOW())");
  await saveBonusBinding(db,req,a,'p','2024-01-02');
  await assert.rejects(saveBonusBinding(db,req,a,'again','2024-01-02'));
  await db.query("INSERT INTO ambassador_usd_payouts VALUES('p','a','north_bonus','usd','usdc_paid',40000,'test','A'),('r1','a','north_residual','usd','residual_offset',15000,NULL,'B'),('r2','a','north_residual','usd','reviewed',30000,NULL,'C')");
  req.body={confirmed:true,confirm_cents:'40000',ambassador_id:'a',payout_id:'p',reason:'inactive',reported_on:'2024-01-01',statement_ref:'jan-test',notice_ref:'notice-test'};
  const recover=()=>recordRecovery(db,req,a,'2024-05-01');
  await assert.rejects(recover());
  await db.query("INSERT INTO ambassador_usdc_transfers VALUES('p','paid','test','400000000')");
  await con.beginTransaction();assert.equal((await recover()).balance_cents,-40000);await con.rollback();
  assert.equal((await bonusSummary(db,a)).balance_cents,0);
  await recover();await assert.rejects(recover(),/already recovered/);
  req.body={balance_cents:-40000,offset_confirmed:true};
  assert.equal((await applyCredit(db,req,a,'r1',15000)).net,0);
  await assert.rejects(applyCredit(db,req,a,'r2',30000),/Refresh/);
  req.body.balance_cents=-25000;
  assert.equal((await applyCredit(db,req,a,'r2',30000)).net,5000);
  const [rows]=await db.query('SELECT * FROM ambassador_usd_payouts ORDER BY id');
  const view=await paymentRows(db,rows);
  assert.deepEqual(view.map(r=>r.amount_cents),[40000,0,5000]);
  await assert.rejects(payableForTransfer(db,rows[1]));
  assert.equal((await payableForTransfer(db,rows[2])).amount_cents,5000);
  const final=await bonusSummary(db,a);assert.equal(final.entries.length,3);assert.equal(final.balance_cents,0);
 }finally{con.destroy();await pool.end();}
});
