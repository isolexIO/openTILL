import test from 'node:test';
import assert from 'node:assert/strict';
import {put} from '../workflow-store.js';
import {orderCurrency} from '../../shared/currency.js';

function fixture(merchant) {
 const writes=[];
 return {writes,db:{query:async(sql,args)=>{
  if(sql.startsWith('SELECT id,record_json'))return [merchant?[{id:merchant.id,record_json:JSON.stringify(merchant)}]:[]];
  writes.push({sql,args});return [{affectedRows:1}];
 }}};
}
test('new orders retain the authoritative merchant catalog currency',async()=>{
 for(const entity of ['Order','OnlineOrder']){
  const f=fixture({id:'m1',settings:{currency:'CAD'}});
  const record=await put(f.db,entity,{merchant_id:'m1',total:12.34});
  assert.equal(record.currency,'CAD');assert.equal(record.total,12.34);
  assert.equal(JSON.parse(f.writes[0].args[2]).currency,'CAD');
 }
});
test('legacy merchant catalogs default to USD and cannot be relabeled by checkout input',async()=>{
 const f=fixture({id:'m1',settings:{}});
 assert.equal((await put(f.db,'Order',{merchant_id:'m1',total:5})).currency,'USD');
 await assert.rejects(put(f.db,'Order',{merchant_id:'m1',currency:'EUR',total:5}),{status:409});
 assert.equal(f.writes.length,1);
});
test('orphan and unsupported-currency orders fail before persistence',async()=>{
 for(const merchant of [null,{id:'m1',currency:'INVALID'}]){
  const f=fixture(merchant);await assert.rejects(put(f.db,'Order',{merchant_id:'m1',total:5}));assert.equal(f.writes.length,0);
 }
});
test('reconciliation preserves old transaction units after the merchant changes currency',async()=>{
 const f=fixture({id:'m1',currency:'EUR'});
 const legacy=await put(f.db,'Order',{id:'old-order',merchant_id:'m1',total:12.34,payment_status:'paid'},true);
 assert.equal(legacy.currency,undefined);assert.equal(orderCurrency(legacy),'USD');
 const saved=await put(f.db,'OnlineOrder',{id:'old-cad',merchant_id:'m1',currency:'CAD',total:5},true);
 assert.equal(saved.currency,'CAD');
});
