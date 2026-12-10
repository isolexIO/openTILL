import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import pool from '../db.js';
import router from '../forum-routes.js';
import {rewardRisk,ducHundredths,validateForumSettings,contentHash,formsRewardCycle} from '../forum-policy.js';
import {validateSignedForumPayment} from '../forum-payments.js';
after(()=>pool.end());
const clean={asker:{id:'asker',affiliation:'merchant:m1'},helper:{id:'helper',affiliation:'merchant:m2'},wallet:'wallet2',askerWallets:['wallet1'],ageDays:30};
test('rewards reject self, same-business, shared wallet, immature, repeat, reciprocal and circular activity',()=>{
 assert.deepEqual(rewardRisk(clean),{blocked:[],flags:[]});
 for(const patch of [{helper:{...clean.helper,id:'asker'}},{helper:{...clean.helper,affiliation:'merchant:m1'}},{wallet:'wallet1'},{wallet:null},{ageDays:2},{pairCount:1},{reciprocal:true},{cycle:true}])assert.ok(rewardRisk({...clean,...patch}).blocked.length);
 assert.equal(rewardRisk({...clean,sharedNetwork:true,reports:1}).flags.length,2);
 const edges=[{asker_id:'b',user_id:'c'},{asker_id:'c',user_id:'d'},{asker_id:'d',user_id:'a'}];assert.equal(formsRewardCycle(edges,'a','b'),true);assert.equal(formsRewardCycle(edges,'z','b'),false);
});
test('admin limits cannot disable mandatory age/cooldown safeguards or accept fractional atomic amounts',()=>{
 const valid={enabled:true,answer_reward:'1.25',result_reward:'5',daily_budget:'100',user_monthly_cap:'50',minimum_age_days:7,cooldown_hours:24,max_rewarded_answers:2};assert.equal(validateForumSettings(valid).answer_reward,125);
 for(const patch of [{minimum_age_days:0},{cooldown_hours:0},{daily_budget:'0'},{max_rewarded_answers:99},{answer_reward:'1.001'}])assert.throws(()=>validateForumSettings({...valid,...patch}));
 for(const amount of ['-1','1e6',Infinity,'9999999999999999'])assert.throws(()=>ducHundredths(amount));assert.equal(contentHash('Same  ANSWER'),contentHash(' same answer '));
});
test('signed rewards must preserve the exact message, signer and configured vault',()=>{
 const payer=Keypair.generate(),dest=Keypair.generate().publicKey,hash=Keypair.generate().publicKey.toBase58();
 const tx=new Transaction({feePayer:payer.publicKey,recentBlockhash:hash}).add(SystemProgram.transfer({fromPubkey:payer.publicKey,toPubkey:dest,lamports:1}));
 const unsigned=tx.serialize({requireAllSignatures:false}).toString('base64');assert.throws(()=>validateSignedForumPayment(unsigned,unsigned));tx.sign(payer);const signed=tx.serialize().toString('base64');assert.ok(validateSignedForumPayment(unsigned,signed).signature);
 const changed=Transaction.from(Buffer.from(unsigned,'base64'));changed.instructions[0].data[4]=2;changed.sign(payer);assert.throws(()=>validateSignedForumPayment(unsigned,changed.serialize().toString('base64')));
 assert.throws(()=>validateSignedForumPayment(unsigned,signed,{vault:dest.toBase58(),source:payer.publicKey.toBase58()}));
});
test('only the question owner may accept one answer; reward review is independent and budget locked',async()=>{
 const original={query:pool.query,conn:pool.getConnection};let queries=[],topic={id:'t',user_id:'asker',alias:'Fixture',affiliation:'merchant:m1',merchant_id:'m1',status:'open',network_hash:'n1',accepted_answer_id:null,answer_reward:100,result_reward:500,max_rewarded_answers:2},answer={id:'answer',topic_id:'t',user_id:'helper',affiliation:'merchant:m2',network_hash:'n2',hidden:false,body:'Fixture solution with complete steps.'},award={id:'award',topic_id:'t',answer_id:'answer',asker_id:'asker',user_id:'helper',kind:'result',amount_hundredths:500,status:'pending_review',created_at:'2020-01-01'},budget=10000,day=0,month=0,awardCount=0,failAudit=false;
 const s=()=>({id:1,enabled:true,answer_reward:100,result_reward:500,daily_budget:budget,user_monthly_cap:10000,minimum_age_days:7,cooldown_hours:24,max_rewarded_answers:2,version:1});
 async function query(sql,v=[]){queries.push(sql);
  if(sql.includes('FROM forum_settings'))return [[s()]];
  if(sql.includes('FROM users'))return [[{id:v[0],name:'Fixture',role:'merchant_owner',status:'active',profile:{merchant_id:v[0]==='asker'?'m1':'m2',smpf_wallet_address:'wallet2'},created_at:'2020-01-01'}]];
  if(sql.includes('FROM entity_records'))return [[{id:v[1],record_json:{status:'active'}}]];
  if(sql.includes('FROM forum_topics'))return [[{...topic}]];
  if(sql.includes('FROM forum_answers'))return [[{...answer}]];
  if(sql.includes('FROM user_wallets'))return [[{wallet_address:v[0]==='asker'?'wallet1':'wallet2'}]];
  if(sql.includes('FROM forum_reports'))return [[{n:0}]];
  if(sql.startsWith('SELECT DISTINCT'))return [[]];
  if(sql.includes('SUM(amount_hundredths)'))return [[{n:sql.includes('user_id=?')?month:day}]];
  if(sql.includes('COUNT(*)')&&sql.includes('forum_awards'))return [[{n:awardCount}]];
  if(sql.includes('FROM forum_awards'))return [[{...award}]];
  if(sql.startsWith('UPDATE forum_topics')){topic.status='resolved';topic.accepted_answer_id=v[0];return [{}];}
  if(sql.startsWith('INSERT INTO forum_awards')){awardCount++;return [{}];}
  if(sql.startsWith('UPDATE forum_awards SET status=?')){Object.assign(award,{status:v[0],wallet_address:v[1],risk_snapshot:v[3]});return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){if(failAudit)throw Error('fixture audit unavailable');return [{}];}
  throw Error('Unexpected SQL: '+sql);
 }
 pool.query=query;pool.getConnection=async()=>{let saved;return {query,beginTransaction:async()=>{saved={topic:{...topic},award:{...award},awardCount};},commit:async()=>{},rollback:async()=>{topic=saved.topic;award=saved.award;awardCount=saved.awardCount;},release(){}};};
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-id'])req.user={id:req.headers['x-id'],role:req.headers['x-role']||'merchant_owner',profile:{}};if(req.headers['x-preview'])req.merchantPreview=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:'fixture error'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const post=async(path,body,id,role,preview=false)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api/forum/${path}`,{method:'POST',headers:{'content-type':'application/json',...(id?{'x-id':id}:{}),...(role?{'x-role':role}:{}),...(preview?{'x-preview':'1'}:{})},body:JSON.stringify(body)});return r.status;};
 const worked={topic_id:'t',answer_id:'answer',evidence:'I tested the exact steps on my terminal and verified the customer display updates again.'},review={id:'award',action:'approve',note:'Independently verified the merchant issue and reproduced the proposed working solution.'};
 try{
  assert.equal(await post('worked',worked),401);assert.equal(await post('worked',worked,'helper'),403);assert.equal(await post('worked',worked,'asker',undefined,true),403);
  assert.equal(await post('worked',worked,'asker'),200);assert.equal(await post('worked',worked,'asker'),409);assert.equal(awardCount,1);
  assert.equal(await post('review',review,'helper'),403);assert.equal(await post('review',review,'helper','super_admin'),403);assert.equal(await post('review',review,'asker','super_admin'),403);
  awardCount=0;budget=100;assert.equal(await post('review',review,'reviewer','super_admin'),409);assert.equal(award.status,'pending_review');
  budget=10000;failAudit=true;assert.equal(await post('review',review,'reviewer','super_admin'),500);assert.equal(award.status,'pending_review');failAudit=false;
  assert.equal(await post('review',review,'reviewer','super_admin'),200);assert.equal(award.status,'approved');assert.ok(queries.some(q=>q.includes('forum_settings')&&q.includes('FOR UPDATE')));
  assert.equal(await post('review',review,'reviewer','super_admin'),409);
  award.status='submitted';assert.equal(await post('submit',{id:'award',transaction:'invalid'},'reviewer','super_admin'),409);
 }finally{pool.query=original.query;pool.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
