import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {northStore} from '../north-store.js';
import {initializeCheckoutRegistry,registerCheckout,merchantCipher,persistNorthMerchant,checkoutSecret,listCheckouts} from '../north-certified-checkouts.js';

// Only temporary tables, sharing the deployed empty table structure for MID/profile uniqueness.
test('MySQL temporary merchant fixtures reject duplicate profiles and MIDs without changing the original row',{skip:process.env.NORTH_TEMP_TEST!=='1'},async()=>{
 delete process.env.NORTH_DEMO_CONFIG_FILE;
 const con=await northStore.getConnection();
 try{
  await con.query('CREATE TEMPORARY TABLE test_ot_north_merchant_configs LIKE north_merchant_configs');
  await con.query('CREATE TEMPORARY TABLE test_ot_users(id CHAR(36),role VARCHAR(30),status VARCHAR(20),profile JSON)');
  await con.query('CREATE TEMPORARY TABLE test_ot_audit_logs(user_id CHAR(36),action VARCHAR(90),entity_name VARCHAR(50),record_id VARCHAR(100),ip_address VARCHAR(80),details JSON)');
  const db={async query(sql,args=[]){
   sql=sql.replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE ');
   let hits=0;
   sql=sql.replace(/\b(FROM|JOIN|INTO|^UPDATE|TABLE(?: IF NOT EXISTS)?)\s+([a-z_]\w*)/gi,(_,op,t)=>{
    assert.ok(['north_merchant_configs','north_certified_checkouts','audit_logs','users'].includes(t));hits++;return op+' test_ot_'+t;
   });
   assert.ok(hits);return con.query(sql,args);
  }};
  await initializeCheckoutRegistry(db);
  const actor=randomUUID(),checkoutId=randomUUID(),secret=randomUUID(),key=randomUUID(),profileId=randomUUID();
  const req={ip:'127.0.0.1',user:{id:actor,role:'super_admin',status:'active'},body:{checkoutId,privateKey:key,approvalReference:'fixture',version:0,confirmProduction:true}};
  await db.query("INSERT INTO users VALUES(?,'super_admin','active','{}')",[actor]);
  await con.beginTransaction();
  await registerCheckout(db,req,secret);
  const registered=await listCheckouts(db);assert.equal(registered.length,1);assert.ok(!JSON.stringify(registered).includes(key));
  const c={mid:'test-first',profileId,checkoutId,environment:'production',enabled:false,certified:true,approvalReference:'fixture',onboardingStatus:'approved',onboardingUrl:null};
  const add=async(id,c,prev=null)=>{
    const cipher=await merchantCipher(db,id,c,prev,{useCertifiedCheckout:true,checkoutVersion:1,productionProfileConfirmed:true},secret);
    await persistNorthMerchant(db,id,c,cipher,prev,actor);
  };
  await add('first',c);
  await assert.rejects(add('second',{...c,profileId:randomUUID()}),{code:'ER_DUP_ENTRY'});
  await assert.rejects(add('second',{...c,mid:'test-second'}),{code:'ER_DUP_ENTRY'});
  const other={...c,mid:'test-second',profileId:randomUUID()};
  await add('second',other);
  await assert.rejects(add('second',{...other,mid:c.mid},{version:1}),{code:'ER_DUP_ENTRY'});
  await add('second',{...other,approvalReference:'review'},{version:1});
  const [rows]=await db.query('SELECT * FROM north_merchant_configs ORDER BY scope_key');
  assert.equal(rows.length,2);assert.equal(rows[0].merchant_mid,c.mid);assert.equal(rows[0].version,1);assert.equal(rows[1].version,2);
  assert.equal(await checkoutSecret(db,rows[0],c,secret),key);
  await assert.rejects(checkoutSecret(db,rows[1],c,secret));
  await con.rollback();
  assert.equal((await listCheckouts(db)).length,0);
 }finally{con.destroy();await northStore.end();}
});
