import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoIntegrationService } from '../demo-integration-service.js';
import { DEMO_PROVIDERS, demoAmount, demoNorthInput, northTestReceipt } from '../demo-integration-policy.js';

const requestId = 'a1000000-0000-4000-8000-000000000001';
function request(extra = {}) {
  return { user:{id:'admin',role:'merchant_admin'},actor:{id:'admin',role:'root_admin'},merchantPreview:true,ip:'127.0.0.1',
    merchantContext:{merchant_id:'demo-merchant',mode:'full',is_demo:true,session_id:'session-1'},
    body:{merchant_id:'demo-merchant',...extra} };
}
const simulation = extra => request({provider:'north',channel:'online',scenario:'approved',amount_usd:'2.16',request_id:requestId,...extra});

function fixture() {
  const f = { merchant:{id:'demo-merchant',business_name:'Testing',status:'active',is_demo:true},designated:'demo-merchant',
    simulations:new Map(),orders:new Map(),audit:[],northCalls:[],queries:[],failAudit:false,northStatus:'pending' };
  const query = async (sql, values = []) => {
    f.queries.push({sql,values});
    if (sql.startsWith('SELECT id,record_json')) {
      assert.ok(['Merchant','NorthDemoOnlineOrder'].includes(values[0]), 'Never access live orders, money, wallets or stock');
      const record = values[0] === 'Merchant' ? f.merchant : f.orders.get(values[1]);
      return [[...(record?.id === values[1] ? [{id:record.id,record_json:structuredClone(record)}] : [])]];
    }
    if (sql.startsWith('SELECT * FROM demo_integration_tests')) return [[...(f.simulations.has(values[0])?[structuredClone(f.simulations.get(values[0]))]:[])]];
    if (sql.startsWith('INSERT INTO demo_integration_tests')) {
      const [id,merchant_id,actor_id,demo_session_id,provider,channel,scenario,amount_cents,created_at] = values;
      assert.equal(f.simulations.has(id),false); f.simulations.set(id,{id,merchant_id,actor_id,demo_session_id,provider,channel,scenario,amount_cents,created_at});return [{}];
    }
    if (sql.startsWith('INSERT INTO entity_records')) {
      assert.equal(values[0],'NorthDemoOnlineOrder'); assert.equal(f.orders.has(values[1]),false);
      f.orders.set(values[1],JSON.parse(values[2]));return [{}];
    }
    if (sql.startsWith('INSERT INTO audit_logs')) { if(f.failAudit)throw Error('Audit unavailable');f.audit.push(values);return [{}]; }
    if (sql.startsWith('SELECT id,provider,channel')) return [[...f.simulations.values()].filter(row=>row.merchant_id===values[0]&&row.actor_id===values[1]&&row.demo_session_id===values[2]).map(row=>structuredClone(row))];
    if (sql.startsWith('SELECT e.id,e.record_json')) {
      assert.deepEqual(values.slice(0,3),values.slice(3));
      return [[...f.orders.values()].filter(row=>row.merchant_id===values[0]&&row.demo_actor_id===values[1]&&row.demo_session_id===values[2]).map(row=>({id:row.id,record_json:structuredClone(row),attempt_state:'open'}))];
    }
    assert.fail('Unexpected DB access: '+sql);
  };
  f.db={query,getConnection:async()=>{
    let before;
    return {query,beginTransaction:async()=>{before=structuredClone({simulations:f.simulations,orders:f.orders,audit:f.audit});},commit:async()=>{},rollback:async()=>Object.assign(f,before),release(){}};
  }};
  f.service=createDemoIntegrationService({db:f.db,loadDemoMerchant:async()=>f.designated,northService:{
    status:async()=>({success:true,configured:true,can_test:true,sandbox:true,max_amount:1000}),
    create:async req=>{f.northCalls.push({operation:'create',body:structuredClone(req.body)});if(f.failNorth)throw Object.assign(Error('Provider unavailable'),{status:503});return {success:true,provider:'north_sandbox',sandbox:true,session_id:'attempt',north_session:{id:'attempt',token:'fixture-token',sandbox:true}};},
    confirm:async req=>{f.northCalls.push({operation:'confirm',body:structuredClone(req.body)});return {success:true,provider:'north_sandbox',sandbox:true,status:f.northStatus,order_id:req.body.order_id,session_id:req.body.session_id};},
  }});
  return f;
}

test('lab rejects non-admin, read-only, forged, revoked merchant and other designated demo contexts', async()=>{
  for(const modify of [r=>{delete r.user;},r=>{r.actor.role='merchant_owner';},r=>{r.user.id='other';},r=>{r.merchantPreview=false;},r=>{r.merchantContext.mode='read_only';},r=>{r.merchantContext.is_demo=false;},r=>{r.body.merchant_id='another';}]){
    const f=fixture(),req=request();modify(req);await assert.rejects(f.service.status(req),{status:403});assert.equal(f.northCalls.length,0);
  }
  for(const mutate of [f=>{f.designated='different-demo';},f=>{f.merchant.is_demo=false;},f=>{f.merchant.status='disabled';}]){
    const f=fixture();mutate(f);await assert.rejects(f.service.simulate(simulation()),{status:403});assert.equal(f.simulations.size,0);
  }
});

test('all simulator providers and outcomes produce isolated clearly labelled receipts without provider calls', async()=>{
  for(const provider of DEMO_PROVIDERS)for(const channel of provider.channels)for(const scenario of ['approved','declined','cancelled']){
    const f=fixture(),result=await f.service.simulate(simulation({provider:provider.id,channel,scenario}));
    assert.equal(result.receipt.status,scenario);assert.equal(result.receipt.mode,'simulator');assert.equal(result.receipt.provider_verified,false);
    assert.equal(result.receipt.amount_usd,'2.16');assert.equal(result.receipt.no_funds_moved,true);assert.equal(result.receipt.simulated,true);
    assert.equal(f.northCalls.length,0);assert.equal(f.orders.size,0);assert.equal(f.audit.length,1);
  }
});

test('simulation request id retries are idempotent and cannot change the scenario, provider, channel or price', async()=>{
  const f=fixture(),first=await f.service.simulate(simulation()),second=await f.service.simulate(simulation());
  assert.equal(first.receipt.id,second.receipt.id);assert.equal(f.simulations.size,1);assert.equal(f.audit.length,1);
  for(const change of [{scenario:'declined'},{provider:'paypal'},{channel:'invoice'},{amount_usd:'2.17'}])await assert.rejects(f.service.simulate(simulation(change)),{status:409});
});

test('amounts, unexpected payment fields and unsupported channel combinations are rejected before writes', async()=>{
  for(const value of ['0.49','1000.01','1.001','1e2','NaN',NaN,Infinity,-1,{},null,'',true])assert.throws(()=>demoAmount(value),{status:400});
  assert.equal(demoAmount('0.50'),50);assert.equal(demoAmount(1000),100000);
  for(const change of [{provider:'unknown'},{provider:'moonpay_commerce',channel:'in_person'},{scenario:'paid'},{request_id:'abc'},{payment_status:'paid'},{token:'secret'}]){
    const f=fixture();await assert.rejects(f.service.simulate(simulation(change)),{status:400});assert.equal(f.simulations.size,0);
  }
  assert.throws(()=>demoNorthInput({merchant_id:'demo',channel:'in_person',amount_usd:'1',request_id:requestId}),{code:'POS_TERMINAL_REQUIRED'});
});

test('audit failure rolls back simulator and online test creation before provider access', async()=>{
  for(const kind of ['simulation','north']){
    const f=fixture();f.failAudit=true;
    const action=kind==='north'?f.service.createNorth(request({channel:'online',amount_usd:'2.16',request_id:requestId})):f.service.simulate(simulation());
    await assert.rejects(action,/Audit unavailable/);assert.equal(f.simulations.size,0);assert.equal(f.orders.size,0);assert.equal(f.northCalls.length,0);
  }
});

test('North online and invoice create server-owned records and retry the same protected order', async()=>{
  for(const channel of ['online','invoice']){
    const f=fixture(),req=request({channel,amount_usd:'2.16',request_id:requestId});
    const one=await f.service.createNorth(req),two=await f.service.createNorth(req);
    assert.equal(one.order_id,two.order_id);assert.equal(one.north_session.sandbox,true);assert.equal(f.orders.size,1);assert.equal(f.audit.length,1);
    const order=f.orders.get(one.order_id);assert.equal(order.server_owned,true);assert.equal(order.demo_actor_id,'admin');assert.equal(order.demo_session_id,'session-1');assert.equal(order.test_channel,channel);assert.equal(order.total,2.16);
    assert.deepEqual(f.northCalls[0].body,{merchant_id:'demo-merchant',order_id:one.order_id});
    await assert.rejects(f.service.createNorth({...req,body:{...req.body,amount_usd:'3'}}),{status:409});
    await assert.rejects(f.service.createNorth({...req,body:{...req.body,channel:channel==='online'?'invoice':'online'}}),{status:409});
  }
});

test('uncertain North creation retains its single server-owned test for safe same-id retry', async()=>{
  const f=fixture(),req=request({channel:'online',amount_usd:'2.16',request_id:requestId});f.failNorth=true;
  await assert.rejects(f.service.createNorth(req),{status:503});assert.equal(f.orders.size,1);
  f.failNorth=false;await f.service.createNorth(req);assert.equal(f.orders.size,1);assert.equal(f.audit.length,1);
  assert.deepEqual(f.northCalls[0].body,f.northCalls[1].body);
});

test('North confirmation cannot use another actor/session, a POS entity or an unowned order', async()=>{
  const f=fixture(),created=await f.service.createNorth(request({channel:'online',amount_usd:'2.16',request_id:requestId}));
  const req=request({order_id:created.order_id,session_id:'attempt'}),calls=f.northCalls.length;
  for(const mutate of [o=>{o.server_owned=false;},o=>{o.demo_actor_id='another';},o=>{o.demo_session_id='other';},o=>{o.merchant_id='other';},o=>{o.test_channel='in_person';}]){
    const original=structuredClone(f.orders.get(created.order_id));mutate(f.orders.get(created.order_id));await assert.rejects(f.service.confirmNorth(req),{status:403});f.orders.set(created.order_id,original);
  }
  await assert.rejects(f.service.confirmNorth(request({order_id:'ordinary-pos-order',session_id:'attempt'})),{status:403});assert.equal(f.northCalls.length,calls);
  for(const status of ['pending','declined','simulated']){f.northStatus=status;const result=await f.service.confirmNorth(req);assert.equal(result.receipt.status,status==='simulated'?'approved':status);assert.equal(result.receipt.provider_verified,status==='simulated');}
});

test('lab report is current merchant, actor and session scoped and contains no hosted token', async()=>{
  const f=fixture();await f.service.simulate(simulation());await f.service.createNorth(request({channel:'invoice',amount_usd:'2.16',request_id:requestId}));
  const result=await f.service.status(request());assert.equal(result.tests.length,2);assert.equal(result.all_features_enabled,true);assert.ok(result.features.includes('online_orders'));
  assert.equal(result.providers.every(p=>p.simulator&&!p.live_ready),true);assert.equal(result.north_sandbox.can_test,true);assert.doesNotMatch(JSON.stringify(result),/fixture-token|token_cipher/);
  const another=request();another.merchantContext.session_id='other-session';assert.equal((await f.service.status(another)).tests.length,0);
});

test('North report never labels a reversed or adjusting sandbox attempt approved',()=>{
  const order={id:'test',total:1,test_channel:'online',payment_status:'simulated'};
  assert.equal(northTestReceipt(order,'reversed').status,'reversed');assert.equal(northTestReceipt(order,'reversal_uncertain').status,'pending');
});
