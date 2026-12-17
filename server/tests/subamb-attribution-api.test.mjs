import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import router from '../dealer-auth.js';
after(()=>pool.end());
test('recruitment link follows server terms, existing direct recruits remain visible, and cross-account/demo access fails',async()=>{
 const oldQuery=pool.query,oldSecret=process.env.JWT_SECRET;
 process.env.JWT_SECRET='sub-ambassador-local-api-test-secret-only';
 const user={id:'owner',status:'active',role:'ambassador',profile:{ambassador_id:'parent-a'}};
 const parent={id:'parent-a',user_id:'owner',status:'active',referral_commission_percent:99};
 let terms={allow_sub_ambassadors:0,enabled:1,commission_bps:750,signup_bonus_cents:100,autopay_enabled:0,version:2};
 pool.query=async(sql,args)=>{
  if(sql==='SELECT * FROM users WHERE id=? LIMIT 1')return [args[0]==='owner'?[user]:[]];
  if(sql.startsWith('SELECT id,record_json FROM entity_records'))return [[{id:'parent-a',record_json:parent}]];
  if(sql.includes('FROM ambassador_network_terms')){assert.equal(args[0],'parent-a');return [terms?[terms]:[]];}
  if(sql.includes('FROM signup_referrals r')){
    assert.match(sql,/CAST\(e.id AS BINARY\)=CAST\(r.account_id AS BINARY\)/);
    assert.match(sql,/CAST\(r.referrer_id AS BINARY\)=CAST\(\? AS BINARY\)/);
    assert.equal(args[0],'parent-a');return [[{id:'child-a',record_json:{name:'Owned child',status:'active'},created_at:'2026-12-03'}]];}
  throw Error('Unexpected fixture query: '+sql);
 };
 const app=express();app.use(express.json());app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const token=jwt.sign({sub:'owner'},process.env.JWT_SECRET,{issuer:'opentill-smpf'});
 async function post(action,extra={},bearer=token){const r=await fetch(`http://127.0.0.1:${server.address().port}/dealerAuth`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify({action,...extra})});return {status:r.status,body:await r.json()};}
 try{
  let r=await post('get_recruitment_info',{ambassador_id:'other',dealer_id:'other'});
  assert.equal(r.status,200);assert.equal(r.body.can_recruit_sub_ambassadors,false);assert.equal(r.body.share_url,null);assert.equal(r.body.referral_code,null);assert.equal(r.body.referral_commission_percent,7.5);assert.equal(r.body.total_recruits,1);
  r=await post('get_downline');assert.equal(r.body.downline[0].id,'child-a');assert.equal(r.body.can_recruit_sub_ambassadors,false);
  terms={...terms,allow_sub_ambassadors:1,enabled:0};r=await post('get_recruitment_info');assert.equal(r.body.can_recruit_sub_ambassadors,true);assert.equal(r.body.referral_code,'parent-a');assert.equal(new URL(r.body.share_url).searchParams.get('dealer_id'),'parent-a');
  terms=null;r=await post('get_recruitment_info');assert.equal(r.body.share_url,null);assert.equal(r.body.network_terms.commission_bps,0);
  user.profile.is_demo=true;assert.equal((await post('get_recruitment_info')).status,401);delete user.profile.is_demo;
  parent.status='suspended';assert.equal((await post('get_recruitment_info')).status,403);parent.status='active';
  assert.equal((await post('get_recruitment_info',{},jwt.sign({sub:'owner',typ:'merchant_preview'},process.env.JWT_SECRET,{issuer:'opentill-smpf'}))).status,401);
  assert.equal((await post('get_recruitment_info',{},'invalid')).status,401);
 }finally{pool.query=oldQuery;if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
