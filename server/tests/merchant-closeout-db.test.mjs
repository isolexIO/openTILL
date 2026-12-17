import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pool from '../db.js';
import {initializeCloseouts,dayCloseout,previewCloseout} from '../merchant-closeout.js';

test('temporary MySQL closeouts are scoped, audited, versioned and reject stale totals and failed audit writes',
  {skip:process.env.CLOSEOUT_TEMP_TEST!=='1'},async()=>{
  const conn=await pool.getConnection();
  let auditUnavailable=false;
  try {
    await conn.query('CREATE TEMPORARY TABLE test_closeout_entity_records (entity_name VARCHAR(80),id VARCHAR(100),record_json JSON)');
    await conn.query('CREATE TEMPORARY TABLE test_closeout_audit_logs (user_id CHAR(36),action VARCHAR(100),entity_name VARCHAR(80),record_id VARCHAR(100),ip_address VARCHAR(45),details JSON)');
    const db={
      beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),release:()=>{},
      query(sql,args=[]){
        if(auditUnavailable&&sql.includes('INSERT INTO audit_logs'))throw Error('audit test failure');
        let count=0;
        sql=sql.replace(/^CREATE TABLE /,'CREATE TEMPORARY TABLE ').replace(/\b(FROM|INTO|TABLE(?: IF NOT EXISTS)?)\s+(\w+)/gi,(_,op,t)=>{
          assert.ok(['merchant_daily_closeouts','entity_records','audit_logs'].includes(t));count++;return op+' test_closeout_'+t;
        });
        assert.ok(count);return conn.query(sql,args);
      }
    };
    await initializeCloseouts(db);
    const add=(kind,id,record)=>conn.query('INSERT INTO test_closeout_entity_records VALUES (?,?,?)',[kind,id,JSON.stringify(record)]);
    const get=(body={},mid='a')=>dayCloseout({getConnection:async()=>db},{
      user:{id:'owner',name:'Example',profile:{merchant_id:mid},role:'merchant_owner',status:'active'},
      ip:'127.0.0.1',body:{action:'review',merchant_id:mid,zone:'America/New_York',...body}
    },()=>new Date('2026-12-16T04:10:00Z'));
    await add('Merchant','a',{status:'active'});await add('Merchant','b',{status:'active',settings:{timezone:'UTC'}});
    await add('Merchant','sandbox',{status:'active',is_demo:true});
    const cash={merchant_id:'a',total:2.12,status:'completed',payment_status:'paid',payment_method:'cash',paid_at:'2026-12-16T04:00:00Z'};
    for (const entity of ['Order','Invoice','OnlineOrder'])await add(entity,randomUUID(),cash);
    await add('Order',randomUUID(),{...cash,merchant_id:'b',total:999});
    const review=await get();
    assert.equal(review.day,'2026-12-15');assert.equal(review.totals.net,212);assert.equal(review.history.length,0);
    await assert.rejects(get({day:'2026-12-16'}),{status:400});
    await assert.rejects(get({day:'2026-02-30'}),{status:400});
    await assert.rejects(get({},'sandbox'),{status:403});
    await assert.rejects(get({merchant_id:'b'}),{status:403});
    const action={action:'save',day:review.day,review:review.review,drawer:{opening:'100',counted:'102.12'},totals:{net:999},note:'First count'};
    await assert.rejects(get({...action,drawer:null}),{status:400});
    await assert.rejects(get({...action,drawer:{opening:'0',counted:'1e5'}}),{status:400});
    const one=await get(action);
    assert.equal(one.history[0].drawer.difference,0);assert.equal(one.history[0].totals.net,212);
    await assert.rejects(get(action),{status:409});
    assert.equal((await get({...action,review:one.review})).history.length,1);
    const other=await get({},'b');
    assert.equal(other.history.length,0);assert.equal(other.recent.length,0);assert.equal(other.totals.net,99900);
    const revisit=await get({zone:'Asia/Tokyo'});assert.equal(revisit.zone,review.zone);assert.equal(revisit.changed,false);
    await add('Order',randomUUID(),{...cash,total:10,payment_method:'card'});
    await assert.rejects(get({...action,review:one.review}),{status:409});
    const late=await get();assert.equal(late.changed,true);assert.equal(late.totals.net,1212);
    auditUnavailable=true;
    await assert.rejects(get({...action,review:late.review}),/audit test failure/);
    auditUnavailable=false;
    assert.equal((await get()).history.length,1);
    const two=await get({...action,review:late.review});
    assert.equal(two.history[0].revision,2);assert.equal(two.history[1].totals.net,212);
    assert.equal((await conn.query('SELECT COUNT(*) AS n FROM test_closeout_audit_logs'))[0][0].n,2);
    assert.equal((await conn.query("SELECT COUNT(*) AS n FROM test_closeout_entity_records WHERE entity_name='Order'"))[0][0].n,3);
    const empty=await get({day:'2026-12-14'});
    assert.equal((await get({day:empty.day,action:'save',review:empty.review,drawer:null})).history[0].totals.net,0);
    const preview=(mid,demo,mode='full')=>previewCloseout({getConnection:async()=>db},{
      method:'GET',merchantPreview:true,actor:{role:'super_admin',id:'admin'},
      user:{id:'admin',role:'merchant_admin',status:'active',merchant_id:mid,is_impersonating:true},
      merchantContext:{merchant_id:mid,is_demo:demo,mode,session_id:'current'},
      query:{merchant_id:mid,day:review.day,zone:'America/New_York'}
    },()=>new Date('2026-12-16T04:10:00Z'));
    const live=await preview('a',false);
    assert.equal(live.mode,'readOnly');assert.equal(live.totals.net,1212);
    assert.deepEqual(live.history,[]);assert.deepEqual(live.recent,[]);assert.equal(live.review,undefined);
    assert.ok(!JSON.stringify(live).includes('First count'));
    await assert.rejects(preview('a',true),{status:403});
    const sample={...cash,merchant_id:'sandbox',is_demo:true,payment_status:'simulated',demo_session_id:'current'};
    await add('Order',randomUUID(),sample);
    await add('Order',randomUUID(),{...sample,demo_session_id:'previous'});
    const practice=await preview('sandbox',true);
    assert.equal(practice.mode,'practice');assert.equal(practice.totals.net,212);
    assert.equal((await preview('sandbox',true,'read_only')).mode,'readOnly');
    assert.equal((await conn.query('SELECT COUNT(*) AS n FROM test_closeout_merchant_daily_closeouts'))[0][0].n,3);
    const cashCount={opening:'100',breakdown:[{kind:'bill',value:10000,quantity:1},{kind:'bill',value:200,quantity:1},
      {kind:'coin',value:10,quantity:1},{kind:'coin',value:1,quantity:2}]};
    const saveBreakdown={...action,review:two.review,drawer:cashCount};
    await assert.rejects(get({...saveBreakdown,drawer:{...cashCount,counted:'102.12'}}),{status:400});
    await assert.rejects(get({...saveBreakdown,drawer:{opening:'0',breakdown:[]}}),{status:400});
    const three=await get(saveBreakdown);
    assert.equal(three.history[0].revision,3);assert.equal(three.history[0].drawer.difference,0);
    const again=await get({...saveBreakdown,review:three.review,drawer:{...cashCount,breakdown:cashCount.breakdown.toReversed()}});
    assert.equal(again.history.length,3);assert.equal(again.changed,false);
    const mix={...cashCount,breakdown:[{kind:'bill',value:5000,quantity:2},...cashCount.breakdown.slice(1)]};
    const four=await get({...saveBreakdown,review:again.review,drawer:mix});
    assert.equal(four.history.length,4);assert.equal(four.history[0].drawer.counted,10212);
    await add('Invoice',randomUUID(),{merchant_id:'a',amount:55,status:'paid',paid_at:cash.paid_at});
    await add('OnlineOrder',randomUUID(),{...cash,payment_method:'card',total:42});
    await assert.rejects(get({...action,review:four.review}),{status:409});
    const changed=await get();assert.equal(changed.changed,true);
    const five=await get({...action,review:changed.review});
    assert.equal(five.history[0].totals.invoices.net,5500);assert.equal(five.history[0].totals.online.net,4412);
    assert.equal(five.history[0].drawer.difference,0);assert.equal(five.history[0].drawer.breakdown,undefined);
    assert.equal(five.history[1].totals.invoices.net,0);assert.equal(five.history[1].drawer.breakdown.length,4);
    assert.equal((await preview('a',false)).totals.invoices,undefined);
    assert.equal((await get()).changed,false);
  } finally {conn.destroy();await pool.end();}
});
