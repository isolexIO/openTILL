import {test} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {initializeChipCommissions,accrueChipCommission,reviewChipCommission,saveRate,chipEarnings,recheckChipCommission,currentChipRate,rateSettings} from '../chip-commissions.js';
test('MySQL temporary tables only: subscription, renewal, duplicate, review, user isolation and refund hold',{skip:process.env.BONUS_TEMP_TEST!=='1'},async()=>{
 const con=await pool.getConnection();
 try{
  const tables=new Set(['users','user_wallets','entity_records','audit_logs','signup_referrals','chip_purchase_orders','chip_commission_rates','chip_commission_earnings','ambassador_usd_payouts']);
  const db={async query(query,args=[]){
   const sql=query.replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE ').replace(/\b(FROM|JOIN|INTO|^UPDATE|TABLE(?: IF NOT EXISTS)?)\s+([a-z_]\w*)/gi,(_,op,t)=>{
    assert.ok(tables.has(t),t);return op+' test_ot_chip_comm_'+t;
   });
   assert.match(sql,/^(CREATE TEMPORARY TABLE|SELECT |UPDATE |INSERT )/i);
   assert.ok(sql.includes('test_ot_chip_comm_'));
   return con.query(sql,args);
  }};
  for(const ddl of ['users(id CHAR(36),profile JSON,status VARCHAR(20),role VARCHAR(30))','user_wallets(user_id CHAR(36),wallet_address VARCHAR(50))','entity_records(id CHAR(36),entity_name VARCHAR(30),record_json JSON,created_at DATETIME)','audit_logs(user_id CHAR(36),action VARCHAR(80),entity_name VARCHAR(50),record_id VARCHAR(100),ip_address VARCHAR(80),details JSON,created_at DATETIME)','signup_referrals(account_type VARCHAR(30),account_id VARCHAR(100),user_id CHAR(36),referrer_type VARCHAR(20),referrer_id VARCHAR(100))','chip_purchase_orders(id VARCHAR(64),merchant_id VARCHAR(100),chip_id VARCHAR(100),status VARCHAR(24),record_json JSON)','ambassador_usd_payouts(id CHAR(36) PRIMARY KEY,ambassador_id VARCHAR(100),kind VARCHAR(40),currency CHAR(3) DEFAULT "usd",status VARCHAR(30) DEFAULT "reviewed",source_key CHAR(64) UNIQUE,source_reference VARCHAR(200),amount_cents BIGINT,share_bps INT,terms_version INT,funding_reference VARCHAR(200),reviewed_by CHAR(36))'])await db.query('CREATE TABLE '+ddl);
  await initializeChipCommissions(db);
  const a={id:'a',user_id:'owner',status:'active'},m={id:'m',user_id:'client',status:'active',dealer_id:'a'};
  await db.query("INSERT INTO entity_records VALUES ('a','Ambassador',?,NOW()),('m','Merchant',?,NOW())",[JSON.stringify(a),JSON.stringify(m)]);
  await db.query("INSERT INTO users VALUES ('owner','{}','active','ambassador'),('root','{}','active','super_admin')");
  await db.query("INSERT INTO signup_referrals VALUES ('merchant_owner','m','client','Ambassador','a')");
  const req={user:{id:'root',role:'super_admin'},ip:'127.0.0.1'};
  const q={id:'p',merchant_id:'m',user_id:'client',chip_id:'paypal',name:'PayPal',billing_type:'RECURRING',recurring:true,interval:'MONTHLY',pricing_currency:'USD',usd_amount:'75.00000000',net_units:'1050',payment:{recipient:'vault',mint:'duc'},activated_at:'2026-01-01',ends_at:'2026-02-01',signature:'s1',status:'active'};
  await db.query("INSERT INTO chip_purchase_orders VALUES ('p','m','paypal','active',?)",[JSON.stringify(q)]);
  assert.equal((await rateSettings(db,req)).defaults.share_bps,1000);
  await accrueChipCommission(db,req,q);await accrueChipCommission(db,req,q);
  await assert.rejects(accrueChipCommission(db,req,{...q,id:'repeat'}),/Duplicate/);
  await saveRate(db,{...req,body:{ambassador_id:'a',version:0,percent:'12.50'}});
  await assert.rejects(saveRate(db,{...req,body:{ambassador_id:'a',version:0,percent:'99'}}),/changed/);
  await accrueChipCommission(db,req,{...q,id:'p2',signature:'s2',renewal:true});
  await saveRate(db,{...req,body:{ambassador_id:'a',version:1,percent:null}});
  assert.equal(await currentChipRate(db,'a'),1000);
  const rows=await chipEarnings(db,'a');
  assert.equal(rows.length,2);assert.equal(Number(rows.find(r=>r.purchase_id==='p2').amount_cents),937);
  assert.equal(Number(rows.find(r=>r.purchase_id==='p').amount_cents),750);
  assert.equal((await chipEarnings(db,'other')).length,0);
  assert.ok(!Object.hasOwn(rows[0],'merchant_id'));
  const body={purchase_id:'p',confirm_cents:750,earnings_verified:true,funding_verified:true,funding_reference:'fixture'};
  await assert.rejects(reviewChipCommission(db,{...req,body:{...body,confirm_cents:800}}));
  const result=await reviewChipCommission(db,{...req,body});
  await assert.rejects(reviewChipCommission(db,{...req,body}));
  const [[p]]=await db.query('SELECT * FROM ambassador_usd_payouts WHERE id=?',[result.id]);
  await recheckChipCommission(db,p);
  await db.query("UPDATE chip_purchase_orders SET status='refunded' WHERE id='p'");
  await assert.rejects(recheckChipCommission(db,p),/changed/);
 }finally{con.destroy();await pool.end();}
});
