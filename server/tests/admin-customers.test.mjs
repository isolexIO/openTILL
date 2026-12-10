import test from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import { createAdminCustomersRouter } from '../admin-customers.js';
const records=[{entity_name:'Merchant',id:'demo-shop',record_json:{name:'Demo',is_demo:true}},{entity_name:'Customer',id:'real',record_json:{name:'Customer',email:'example@example.com',pin_hash:'secret',duc_balance:999}},{entity_name:'Customer',id:'demo',record_json:{merchant_id:'demo-shop',name:'Demo customer'}}];
async function fixture(run){
 const app=express();app.use(createAdminCustomersRouter({pool:{query:async()=>[records]},authenticate:(req,res,next)=>{const role=req.get('x-test-role');if(!role)return res.status(401).json({error:'Auth required'});req.user={role};req.merchantPreview=req.get('x-test-preview')==='yes';next();}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{await run('http://127.0.0.1:'+server.address().port);}finally{await new Promise(resolve=>server.close(resolve));}
}
test('anonymous, merchants, staff and customer accounts cannot list all customers',()=>fixture(async base=>{
 for(const role of ['', 'merchant_owner','staff','customer']){const response=await fetch(base+'/api/admin/customers',{headers:role?{'x-test-role':role}:{}});assert.equal(response.status,role?403:401);}
}));
test('administrators receive profile fields and counts, never credentials or balances',()=>fixture(async base=>{
 for(const role of ['super_admin','root_admin','admin']){
 const response=await fetch(base+'/api/admin/customers',{headers:{'x-test-role':role}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const body=await response.json();assert.equal(body.total,2);assert.equal(body.publicCount,1);assert.equal(body.customers.find(c=>c.id==='demo').counted_on_homepage,false);assert.equal(JSON.stringify(body).includes('secret'),false);assert.equal('duc_balance' in body.customers[0],false);
 }
}));
test('merchant preview is denied even with an administrator role',()=>fixture(async base=>{const response=await fetch(base+'/api/admin/customers',{headers:{'x-test-role':'admin','x-test-preview':'yes'}});assert.equal(response.status,403);}));
test('search and out-of-range pagination do not lose matching records',()=>fixture(async base=>{const body=await (await fetch(base+'/api/admin/customers?search=example%40example.com&page=999',{headers:{'x-test-role':'admin'}})).json();assert.equal(body.filteredTotal,1);assert.equal(body.customers[0].id,'real');assert.equal(body.page,1);}));
