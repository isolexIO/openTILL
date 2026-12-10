import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import router from '../north-management-routes.js';
after(async()=>{await pool.end();await northStore.end();});
test('merchant report includes unresolved reversal states in both summary and row reconciliation flags',async()=>{
 const old={query:pool.query,nquery:northStore.query};let reads=0;
 const states=['reversal_pending','reversal_uncertain','reversal_declined'];
 pool.query=async()=>[[{id:'m1',record_json:{id:'m1',status:'active'}}]];
 northStore.query=async(sql,args)=>{
  assert.match(sql,/a\.merchant_id=\?/);assert.equal(args[1],'m1');assert.match(sql,/a\.state IN \('uncertain','reversal_pending','reversal_uncertain','reversal_declined'\)/);assert.ok(!sql.includes('token_cipher'));reads++;
  if(sql.includes('COUNT(*)'))return [[{attempts:4,approved:0,approved_cents:0,needs_reconciliation:3}]];
  return [[...states.map(state=>({id:state,merchant_id:'m1',target_key:'onlineorder:test',state,amount_cents:1000,local_paid:1,needs_reconciliation:1})),{id:'done',merchant_id:'m1',target_key:'invoice:test',state:'reversed',amount_cents:1000,local_paid:0,needs_reconciliation:0}]];
 };
 try{
  const handler=router.stack.find(l=>l.route?.path==='/api/functions/getNorthPaymentReport').route.stack.at(-1).handle;let body,status=200;
  await handler({user:{id:'owner',role:'merchant_owner',merchant_id:'m1'},body:{merchant_id:'m1'}},{status(n){status=n;return this;},json(value){body=value;}},error=>{throw error;});
  assert.equal(status,200);assert.equal(reads,2);assert.equal(body.summary.needs_reconciliation,3);assert.equal(body.items.filter(row=>row.needs_reconciliation).length,3);assert.equal(body.items[3].local_paid,false);assert.equal(body.items[3].needs_reconciliation,false);
 }finally{pool.query=old.query;northStore.query=old.nquery;}
});
