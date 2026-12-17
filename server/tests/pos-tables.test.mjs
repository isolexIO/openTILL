import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes} from 'node:crypto';
import {issueStripeStaffProof,revokeStripeStaffProof} from '../stripe-staff-proof.js';
import {posDiningTables} from '../pos-tables.js';
import {put,get} from '../workflow-store.js';

function memory() {
  let rows=new Map(),before;
  const db={
    getConnection:async()=>db,release(){},
    beginTransaction(){before=structuredClone(rows);},commit(){before=null;},rollback(){rows=before;},
    async query(sql,v){
      if(sql.startsWith('SELECT')) {
        const type=sql.includes("entity_name='RestaurantTable'")?'RestaurantTable':v[0];
        return [[...rows].filter(([key,row])=>key.startsWith(type+':') && (!v[1]||v[1]===row.id))
          .map(([,row])=>({id:row.id,record_json:structuredClone(row)}))];
      }
      if(sql.startsWith('INSERT INTO entity_records'))rows.set(v[0]+':'+v[1],JSON.parse(v[2]));
      else if(sql.startsWith('UPDATE entity_records'))rows.set(v[1]+':'+v[2],JSON.parse(v[0]));
      else if(!sql.startsWith('INSERT INTO audit_logs'))throw Error('Unexpected query');
      return [{}];
    }
  };
  return db;
}

async function temporary() {
  const pool=(await import('../db.js')).default;
  const conn=await pool.getConnection();
  try {
    await conn.query('CREATE TEMPORARY TABLE floor_test_entity_records (entity_name VARCHAR(100),id VARCHAR(100),record_json JSON, updated_at TIMESTAMP NULL,PRIMARY KEY (entity_name,id))');
    await conn.query('CREATE TEMPORARY TABLE floor_test_audit_logs (user_id CHAR(36),action VARCHAR(100),entity_name VARCHAR(80),record_id VARCHAR(100),ip_address VARCHAR(45),details JSON)');
    const db={getConnection:async()=>db,release(){},beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),
      close:async()=>{conn.destroy();await pool.end();},
      query(sql,params){
        let replaced=0;
        const scoped=sql.replace(/\b(FROM|INTO|UPDATE)\s+(\w+)/gi,(_,op,table)=>{
          assert.ok(['entity_records','audit_logs'].includes(table));
          replaced++;
          return op+' floor_test_'+table;
        });
        assert.ok(replaced);
        return conn.query(scoped,params);
      }
    };
    return db;
  } catch(e){conn.destroy();await pool.end();throw e;}
}

test('tables use station PIN proof, reject stale changes, filter merchant and location, and audit status only',async()=>{
  const db=process.env.CLOSEOUT_TEMP_TEST==='1'?await temporary():memory();
  const original=process.env.JWT_SECRET;
  process.env.JWT_SECRET=randomBytes(32).toString('hex');
  try{
    const originalQuery=db.query.bind(db);
    let failed=false;
    const logs=[];
    db.query=async(sql,v)=>{
      if(sql.startsWith('INSERT INTO audit_logs')){
        if(failed)throw Error('audit unavailable');
        logs.push(v);
      }
      return originalQuery(sql,v);
    };
    const req={user:{id:'owner',role:'merchant_owner',status:'active',profile:{merchant_id:'merchant'}},ip:'127.0.0.1'};
    const employee={id:'worker',merchant_id:'merchant',role:'cashier',is_active:true,permissions:['process_orders'],pin_hash:'fixture-only'};
    const station={id:'station-a',merchant_id:'merchant',location_id:'front',is_active:true};
    await put(db,'Merchant',{id:'merchant',status:'active'});
    await put(db,'Employee',employee);
    await put(db,'Station',station);
    await put(db,'Station',{...station,id:'station-b'});
    const table={id:'one',merchant_id:'merchant',name:'Patio 1',status:'available',x:2,y:6,table_number:'1',capacity:4,is_active:true};
    for(const patch of [{},{id:'local',location_id:'front'},{id:'hidden',is_active:false},{id:'other',merchant_id:'merchant-b'},{id:'back',location_id:'back'}])
      await put(db,'RestaurantTable',{...table,...patch});
    const proof=await issueStripeStaffProof(req,{merchantId:'merchant',stationId:station.id,employee:await get(db,'Employee',employee.id),db});
    const body={action:'list',merchant_id:'merchant',station_id:station.id,staff_proof:proof};
    const run=(params={},context={})=>posDiningTables(db,{...req,...context,body:{...body,...params}});
    const {tables}=await run();
    assert.deepEqual(tables.map(t=>t.id).sort(),['local','one']);
    assert.ok(tables.every(t=>!('merchant_id' in t)&&!('x' in t)));
    const change={action:'status',table_id:'one',expected_status:'available',status:'occupied'};
    for (const patch of [{merchant_id:'other'},{station_id:'station-b'},{staff_proof:null},{staff_proof:'invalid'},{location_id:'back'}])
      await assert.rejects(run({...change,...patch}),{status:403});
    for(const context of [{actor:{}},{merchantPreview:true},{demoSession:true},{user:{...req.user,role:'customer'}}])
      await assert.rejects(run(change,context),{status:403});
    for(const table_id of ['missing','hidden','other','back'])await assert.rejects(run({...change,table_id}),{status:404});
    for(const patch of [{status:'paid'},{capacity:12},{order_id:'other'},{expected_status:undefined}])
      await assert.rejects(run({...change,...patch}),{status:400});
    assert.equal(logs.length,0);
    const updated=await run(change);
    assert.equal(updated.table.status,'occupied');
    assert.equal((await get(db,'RestaurantTable','one')).x,2);
    assert.deepEqual(JSON.parse(logs[0][5]),{employee_id:'worker',merchant_id:'merchant',station_id:'station-a',from:'available',to:'occupied'});
    await assert.rejects(run({...change,status:'reserved'}),{status:409});
    assert.equal(logs.length,1);
    failed=true;
    await assert.rejects(run({...change,expected_status:'occupied',status:'cleaning'}),/audit unavailable/);
    assert.equal((await get(db,'RestaurantTable','one')).status,'occupied');
    failed=false;
    for(const [expected_status,status] of [['occupied','cleaning'],['cleaning','inactive'],['inactive','reserved'],['reserved','available']])
      assert.equal((await run({...change,expected_status,status})).table.status,status);
    await revokeStripeStaffProof({...req,body},{db});
    await assert.rejects(run(change),{status:403});
  }finally{
    if(original===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=original;
    await db.close?.();
  }
});
