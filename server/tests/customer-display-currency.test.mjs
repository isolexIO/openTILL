import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../index.js',import.meta.url),'utf8');
const start=source.indexOf("app.post('/api/functions/getDisplayOrders'");
const end=source.indexOf('app.use(merchantPaymentReportRoutes)',start);
assert.ok(start>0&&end>start,'Locate the real display order handler');
const fixtures=[
  {id:'eur-order',merchant_id:'merchant-a',station_id:'station-a',currency:'EUR',total:10.75,status:'approval',sent_to_customer_display:false,created_date:'2026-12-03T13:00:00Z'},
  {id:'historic-order',merchant_id:'merchant-a',station_id:'station-a',total:5,status:'completed',sent_to_customer_display:true},
  {id:'foreign-order',merchant_id:'merchant-b',station_id:'station-b',currency:'GBP',total:999,status:'approval',sent_to_customer_display:false,created_date:'2026-12-03T14:00:00Z'},
];
async function request(body,user={role:'merchant_owner',merchant_id:'merchant-a'}){
  let handler,reads=0,response,status=200;
  vm.runInNewContext(source.slice(start,end),{
    app:{post:(_path,_limit,callback)=>{handler=callback;}},rateLimit:()=>()=>{},
    parseJson:value=>value&&typeof value==='object'?value:{},adminRoles:new Set(['admin','super_admin']),
    recordsFor:async()=>{reads++;return fixtures.map(row=>({...row}));},console,
  });
  await handler({body,user,get:()=>''},{status(code){status=code;return this;},json(value){response=value;return this;}},error=>{throw error;});
  return {status,response,reads};
}

test('real customer-display read preserves recorded currency on pending and current orders',async()=>{
  const pending=await request({merchant_id:'merchant-a',station_id:'station-a',mode:'customer'});
  assert.equal(pending.response.pendingOrder.id,'eur-order');assert.equal(pending.response.pendingOrder.currency,'EUR');
  const current=await request({merchant_id:'merchant-a',station_id:'station-a',mode:'customer',current_order_id:'eur-order'});
  assert.equal(current.response.currentOrder.currency,'EUR');assert.equal(current.response.currentOrder.total,10.75);
  const historical=await request({merchant_id:'merchant-a',mode:'customer',current_order_id:'historic-order'});
  assert.equal(historical.response.currentOrder.currency,undefined,'The read handler must not relabel an old order with a merchant current currency');
});

test('currency data remains behind existing merchant ownership and pairing requirements',async()=>{
  const mismatch=await request({merchant_id:'merchant-b',mode:'customer'});assert.equal(mismatch.status,403);assert.equal(mismatch.reads,0);
  const foreign=await request({merchant_id:'merchant-a',mode:'customer',current_order_id:'foreign-order'});assert.equal(foreign.response.currentOrder,null);
  const anonymous=await request({merchant_id:'merchant-a',mode:'customer'},null);assert.equal(anonymous.status,401);assert.equal(anonymous.reads,0);
});
