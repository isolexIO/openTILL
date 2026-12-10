import test from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import { createAdminCustomersRouter } from '../admin-customers.js';
async function fixture(run,{failAudit=false}={}){
 const audit=[];const pool={query:async(sql,args=[])=>{
  if(sql.startsWith('INSERT INTO audit_logs')){if(failAudit)throw Error('Audit unavailable');audit.push(args);return [{affectedRows:1}];}
  if(sql.includes("entity_name='Customer' AND id=?"))return [args[0]==='customer-1'?[{id:'customer-1',record_json:{name:'Account',email:'example@example.com',merchant_id:'merchant-1',loyalty_points:42,duc_balance:'12.5',pin_hash:'SECRET_PIN',encrypted_private_key:'SECRET_KEY'}}]:[]];
  if(sql.includes("entity_name='Merchant'"))return [[{id:'merchant-1',record_json:{name:'Merchant'}}]];
  if(sql.includes('FROM signup_bonus_awards'))return [[]];
  if(sql.includes('JSON_EXTRACT'))return [[{entity_name:'DUCReward',id:'reward-1',record_json:{customer_id:'customer-1',merchant_id:'merchant-1',duc_amount:5,status:'earned',secret:'HIDDEN'}},{entity_name:'Order',id:'other-customer',record_json:{customer_id:'customer-2',total:500}}]];
  throw Error('Unexpected query');
 }};
 const app=express();app.use(createAdminCustomersRouter({pool,authenticate:(req,res,next)=>{const role=req.get('x-test-role');if(!role)return res.sendStatus(401);req.user={id:'admin-1',role};req.merchantPreview=req.get('x-preview')==='yes';next();}}));app.use((error,req,res,next)=>res.status(500).json({error:'Account unavailable'}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));try{await run('http://127.0.0.1:'+server.address().port,audit);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test('account details expose rewards and correctly linked activity, excluding secrets and other customers',()=>fixture(async(base,audit)=>{
 const response=await fetch(base+'/api/admin/customers/customer-1',{headers:{'x-test-role':'super_admin'}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const body=await response.json();assert.equal(body.customer.loyalty_points,42);assert.equal(body.customer.duc_balance,12.5);assert.equal(body.customer.duc_lifetime_earned,null);assert.equal(body.activity.length,1);assert.equal(body.activity[0].duc,5);assert.equal(/SECRET|HIDDEN|other-customer/.test(JSON.stringify(body)),false);assert.equal(audit[0][1],'admin_customer_account_view');assert.equal(audit[0][3],'customer-1');
}));
test('anonymous, merchant, staff, customer and preview sessions cannot open global customer accounts',()=>fixture(async base=>{
 for(const role of ['', 'merchant_owner','staff','customer']){const response=await fetch(base+'/api/admin/customers/customer-1',{headers:role?{'x-test-role':role}:{}});assert.equal(response.status,role?403:401);}
 const response=await fetch(base+'/api/admin/customers/customer-1',{headers:{'x-test-role':'admin','x-preview':'yes'}});assert.equal(response.status,403);
}));
test('unknown customer returns 404',()=>fixture(async base=>{const response=await fetch(base+'/api/admin/customers/missing',{headers:{'x-test-role':'root_admin'}});assert.equal(response.status,404);}));
test('account access fails closed if its audit record cannot be saved',()=>fixture(async base=>{const response=await fetch(base+'/api/admin/customers/customer-1',{headers:{'x-test-role':'admin'}});assert.equal(response.status,500);assert.equal((await response.json()).customer,undefined);},{failAudit:true}));
