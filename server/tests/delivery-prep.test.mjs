import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {loadDeliverySetup,emptyDraft,scopedCatalog,validateSetup} from '../delivery-prep.js';
import {reportingClient} from '../doordash-reporting.js';

const row=(id,rest={})=>({id,merchant_id:'one',name:id,sku:id,price:'3.99',is_active:true,stock_quantity:8,...rest});
const rows=[row('apple'),row('melon',{location_id:'east'}),row('bread',{location_id:'west'}),row('other',{merchant_id:'two'})];
const owner={id:'owner1',role:'merchant_owner',status:'active',profile:JSON.stringify({merchant_id:'one'})};
const draft=()=>({...emptyDraft(),zone:'America/New_York'});
const offer={item:'apple',start:'2026-12-15',end:'2026-12-21',percent:20};
test('catalog matches shared and independent locations and never includes another merchant',()=>{
  assert.deepEqual(scopedCatalog(rows,'one',{id:'west'}).map(r=>r.sku),['apple','bread']);
  assert.deepEqual(scopedCatalog(rows,'one',{id:'east',catalog_mode:'standalone'}).map(r=>r.sku),['melon']);
  assert.deepEqual(scopedCatalog(rows,'one').map(r=>r.sku),['apple']);
});
test('no stock, duplicate or restricted products appear as available',()=>{
  const p=scopedCatalog([row('a'),row('A'),row('b',{price:''}),row('c',{age_restricted:true}),row('d',{stock_quantity:0}),row('e',{is_available:false}),row('f',{sku:''}),row('g',{pricing_type:'weight'}),row('h',{stock_quantity:-1})],'one');
  assert.ok(p.every(x=>!x.available));assert.equal(p[0].issues[0],'Duplicate SKU');
  assert.equal(scopedCatalog(rows,'one')[0].available,true);
});
test('validate schedules, promotions and reporting options server side',()=>{
  const d={...draft(),reports:['ORDER_DETAIL'],closures:['2026-12-24'],offers:[offer]};
  d.week[2]={open:'09:00',close:'17:00'};
  const items=scopedCatalog(rows,'one');
  assert.deepEqual(validateSetup(d,items),d);
  for(const bad of [{week:[]},{zone:'Unknown/zone'},{week:Array(7).fill({open:'22:00',close:'06:00'})},
    {week:Array(7).fill({open:'24:01',close:'25:00'})},{closures:['2026-02-29']},{closures:['2026-10-10','2026-10-10']},
    {reserve:-1},{reports:['customer']},{driveInterest:1},{prepMinutes:0},{connected:true},{store_id:1},{merchant_id:'two'},{reports:['__proto__']},
    {offers:[offer,{...offer,start:offer.end}]},{offers:[{...offer,item:'other'}]},{offers:[{...offer,item:'bread'}]},
    {offers:[{...offer,percent:100}]},{offers:[{...offer,percent:0.5}]},{offers:[{...offer,start:'2026-12-31'}]}]){
    assert.throws(()=>validateSetup({...d,...bad},items),{status:400});
  }
});
test('reject staff, impersonation, admins, demo, inactive owners and merchant overrides before accessing data',async()=>{
  for(const r of [{user:{...owner,role:'merchant_manager'}},{user:{...owner,role:'super_admin'}},{user:owner,merchantPreview:true},
    {user:{...owner,is_impersonating:true}},{user:{...owner,demo_session:true}},{user:{...owner,status:'inactive'}},{}]){
    await assert.rejects(loadDeliverySetup(null,{query:{},...r}),{status:403});
  }
  await assert.rejects(loadDeliverySetup(null,{user:owner,query:{merchant_id:'two'}}),{status:400});
  await assert.rejects(loadDeliverySetup(null,{user:owner,body:{merchant_id:'two',location:'',version:0,draft:draft()}},true),{status:400});
});
test('merchant draft writes are scoped, audited, versioned and separate from the live catalog',async()=>{
  const saved=new Map(),logs=[];
  const merchant={id:'one',status:'active',business_name:'Shop'};
  const db={async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(q,p){
    if(q.startsWith('SELECT id,record_json')){
      if(p[0]==='Merchant')return [[{id:'one',record_json:merchant}]];
      return [(p[0]==='Location'?[row('east'),row('west'),row('outside',{merchant_id:'two'})]:rows).map(r=>({id:r.id,record_json:r}))];
    }
    if(q.startsWith('SELECT revision'))return [[saved.get(p.join(':'))].filter(Boolean)];
    if(/^(INSERT INTO|UPDATE) merchant_delivery_drafts/.test(q)){
      const [draft,revision,id,loc]=p;saved.set(id+':'+loc,{revision,draft});return [{}];
    }
    if(q.startsWith('INSERT INTO audit_logs')){logs.push(p);return [{}];}
    throw Error('Unexpected SQL');
  }};
  const pool={async query(q){assert.match(q,/^CREATE TABLE IF NOT EXISTS merchant_delivery_drafts/);},async getConnection(){return db;}};
  const load=location=>loadDeliverySetup(pool,{user:owner,query:{location}});
  const save=(location,version)=>loadDeliverySetup(pool,{user:owner,body:{location,version,draft:{...draft(),offers:[offer]}}},true);
  await assert.rejects(load('outside'),{status:404});
  await assert.rejects(save('outside',0),{status:404});
  assert.equal((await save('west',0)).connected,false);
  assert.equal((await load('west')).draft.offers[0].percent,20);
  assert.deepEqual((await load('east')).draft.offers,[]);
  await assert.rejects(save('west',0),{status:409});
  assert.equal((await save('west',1)).version,2);
  assert.equal(logs.length,2);assert.equal(saved.size,1);
  merchant.is_demo=true;await assert.rejects(load('west'),{status:403});
});
test('Reporting never asks for every store or accepts a substituted credential',async()=>{
  const grant={merchantId:'one',location:'west',product:'reporting',storeId:41,approved:true,storeAuthorized:true,developer_id:crypto.randomUUID(),key_id:crypto.randomUUID(),signing_secret:crypto.randomBytes(32).toString('base64url')};
  let current=grant,calls=0;
  const report_id=crypto.randomUUID();
  const client=reportingClient({resolveGrant:async()=>current,now:()=>Date.parse('2026-12-15'),transport:async(url,options)=>{
    calls++;assert.equal(options.redirect,'error');
    assert.match(options.headers.Authorization,/^Bearer /);
    if(options.method==='POST'){
      assert.equal(url,'https://openapi.doordash.com/dataexchange/v1/reports');
      assert.deepEqual(JSON.parse(options.body),{store_ids:[41],report_type:'ORDER_DETAIL',start_date:'2026-12-01',end_date:'2026-12-02'});
    }else assert.ok(url.endsWith('/'+report_id+'/reportlink'));
    return {ok:true,json:async()=>({report_id,report_status:'SUCCEEDED',report_link:'https://example.test/download'})};
  }});
  const request=()=>client.request('one','west','ORDER_DETAIL','2026-12-01','2026-12-02');
  for(const bad of [{storeId:0},{approved:false},{storeAuthorized:false},{product:'marketplace'},{merchantId:'two'},{location:'east'}]){
    current={...grant,...bad};await assert.rejects(request(),{status:503});
  }
  current=grant;
  await assert.rejects(client.request('one','west','ORDER_DETAIL','2026-12-03','2026-12-01'),{status:400});
  assert.equal(calls,0);
  const poll=await request();
  current=null;await assert.rejects(poll(),{status:503});assert.equal(calls,1);
  current=grant;assert.equal((await poll()).status,'SUCCEEDED');assert.equal(calls,2);
});
