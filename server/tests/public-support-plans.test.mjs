import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router,{publicSupportPlans} from '../public-support-plans.js';
after(()=>pool.end());
test('public support catalog contains only active, valid marketing fields and live-market DUC estimates',()=>{const plans=publicSupportPlans([{id:'internal',plan_id:'pro',name:'Pro',price_monthly:10,is_active:true,sort_order:2,private_key:'must-not-publish',stripe_price_id_monthly:'private-legacy',features:[{text:'Help desk',included:true}]},{plan_id:'inactive',name:'Hidden',price_monthly:10,is_active:false},{plan_id:'free',name:'Free',price_monthly:0,is_active:true,sort_order:1},{plan_id:'bad',name:'Invalid',price_monthly:-1,is_active:true}],{usd_per_duc:'0.002'});assert.deepEqual(plans.map(p=>p.plan_id),['free','pro']);assert.equal(plans[1].duc_estimate,'5000.000000');assert.equal(plans[0].price_monthly,0);assert.ok(!JSON.stringify(plans).includes('private'));assert.ok(!Object.hasOwn(plans[1],'id'));});
test('missing market price never produces a made-up DUC price',()=>{assert.equal(publicSupportPlans([{plan_id:'pro',name:'Pro',price_monthly:10,is_active:true}],undefined)[0].duc_estimate,null);});
test('public endpoint works without authentication and bypasses cache for current USD plans',async()=>{
 const old=pool.query,nativeFetch=globalThis.fetch,mint='HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
 pool.query=async sql=>{assert.ok(!sql.includes('duc_dispenser_config'));return [[{record_json:JSON.stringify({plan_id:'support',name:'Support',price_monthly:5,is_active:true,customer_email:'never-public'})}]];};
 globalThis.fetch=async()=>({ok:true,json:async()=>({data:{type:'simple_token_price',attributes:{token_prices:{[mint]:'0.01'}}}})});
 const app=express();app.use(router);const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{const r=await nativeFetch(`http://127.0.0.1:${server.address().port}/api/public/support-plans`);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');const body=await r.json();assert.equal(body.plans[0].duc_estimate,'500.000000');assert.equal(body.plans[0].price_monthly,5);assert.equal(body.payment_token,'DUC');assert.equal(body.rate_source,'coingecko_onchain');assert.ok(!JSON.stringify(body).includes('never-public'));}finally{pool.query=old;globalThis.fetch=nativeFetch;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
