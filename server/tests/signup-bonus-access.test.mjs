import test from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import router, {actor} from '../signup-bonus-routes.js';
import pool from '../db.js';
const original=pool.query.bind(pool);pool.query=async()=>{throw Error('Unexpected database access in unauthorized request');};
test.after(async()=>{pool.query=original;await pool.end();});
async function fixture(run){const app=express();app.use(express.json());app.use((req,res,next)=>{const role=req.get('x-test-role');if(role)req.user={id:'test',role};if(req.get('x-test-preview'))req.merchantPreview=true;next();});app.use(router);app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));try{await run('http://127.0.0.1:'+server.address().port);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}}
test('bonus settings and treasury preparation require platform administrator authentication',()=>fixture(async base=>{for(const role of ['', 'customer','merchant_owner','ambassador','builder','staff']){const headers=role?{'x-test-role':role}:{};for(const [path,method] of [['/admin','GET'],['/admin','PUT'],['/admin/authorize','POST'],['/admin/authorize/submit','POST']]){const r=await fetch(base+'/api/signup-bonus'+path,{method,headers});assert.equal(r.status,role?403:401);}}}));
test('preview sessions cannot configure bonuses or claim payouts',()=>fixture(async base=>{for(const path of ['/admin/authorize','/admin/authorize/submit','/wallet/challenge','/wallet/claim']){const r=await fetch(base+'/api/signup-bonus'+path,{method:'POST',headers:{'x-test-role':'admin','x-test-preview':'1'}});assert.equal(r.status,403);}}));
test('anonymous wallet challenges and claims do not accept client supplied account identities',()=>fixture(async base=>{for(const path of ['/wallet/challenge','/wallet/claim']){const r=await fetch(base+'/api/signup-bonus'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer_id:'someone',user_id:'admin',group:'customers',amount:500,address:'fake',nonce:'a'.repeat(64)})});assert.equal(r.status,401);}}));

test('wallet eligibility comes from current server account and approved group records',async()=>{
 const request={user:{id:'user1'},get:()=>undefined,body:{group:'customers',amount:999999}};
 const db=(user,entities=[])=>({query:async(sql,args)=>{if(sql.startsWith('SELECT id,email'))return [[{id:'user1',email:'member@example.com',status:'active',profile:{},...user}]];if(sql.includes("entity_name='Merchant'"))return [[{record_json:entities[0]||{}}]];if(sql.includes('entity_name=?'))return [entities.map(record_json=>({record_json}))];throw Error('Unexpected eligibility query');}});
 await assert.rejects(actor(request,db({role:'builder'},[{status:'verified',user_id:'other'}])),e=>e.status===403);
 await assert.rejects(actor(request,db({role:'builder'},[{status:'pending',user_id:'user1'}])),e=>e.status===403);
 assert.equal((await actor(request,db({role:'builder'},[{status:'verified',user_id:'user1'}]))).group,'builders');
 await assert.rejects(actor(request,db({role:'merchant_owner',profile:{merchant_id:'merchant'}},[{status:'active',is_demo:true}])),e=>e.status===403);
 assert.equal((await actor(request,db({role:'merchant_owner',profile:{merchant_id:'merchant'}},[{status:'trial'}]))).group,'merchants');
 await assert.rejects(actor(request,db({role:'customer',status:'pending'})),e=>e.status===403);
 await assert.rejects(actor(request,db({role:'staff'})),e=>e.status===403);
});
