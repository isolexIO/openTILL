import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router from '../north-subagent-routes.js';
import {payoutTerms,reviewedTerms,validateNorthCompensation} from '../north-compensation.js';
after(()=>pool.end());
const terms={gateway:'stripe',default_version:1,residual_percent:'25.50',upfront_bonus_usd:'150.25',upfront_bonus_duc:'500.75',enabled:true,version:0,agreement_reference:'fixture agreement'};
test('North compensation uses exact cents and basis points and rejects malformed financial inputs',()=>{
 const v=validateNorthCompensation(terms);assert.equal(v.residual_share_bps,2550);assert.equal(v.upfront_bonus_cents,15025);assert.equal(v.upfront_bonus_duc_hundredths,50075);for(const x of [-1,'1.001','1e3',null,true,'1000000000.01'])assert.throws(()=>validateNorthCompensation({...terms,upfront_bonus_duc:x}));
 for(const x of [-1,'-0.01','100.01','NaN','Infinity','1e2','1.001',' 1',null,true])assert.throws(()=>validateNorthCompensation({...terms,residual_percent:x}));
 for(const x of [-1,'-0.01','1000000.01','1.001','NaN',null,true])assert.throws(()=>validateNorthCompensation({...terms,upfront_bonus_usd:x}));
 for(const x of ['true',1,null])assert.throws(()=>validateNorthCompensation({...terms,enabled:x}));
 assert.throws(()=>validateNorthCompensation({...terms,version:'0'}));assert.throws(()=>validateNorthCompensation({...terms,agreement_reference:'x'.repeat(251)}));
 assert.equal(validateNorthCompensation({...terms,residual_percent:'100',upfront_bonus_usd:'0'}).residual_share_bps,10000);
});
test('compensation endpoints enforce admin writes, own-account reads, concurrency and atomic audit without payouts',async()=>{
 const original={query:pool.query,conn:pool.getConnection};let rows=new Map(),audits=[],failAudit=false,defaults={id:1,residual_share_bps:0,upfront_bonus_cents:0,upfront_bonus_duc_hundredths:0,enabled:false,version:0,updated_by:'private-actor'};
 const ambassadors=[{id:'a1',legacy_dealer_id:'d1',name:'Fixture One',status:'active'},{id:'a2',legacy_dealer_id:'d2',name:'Fixture Two',status:'active'},{id:'demo',name:'Demo',is_demo:true},{id:'inactive',status:'suspended'}];
 const initial={...defaults};
 const other=new Map(['north','shift4','cardpointe'].map(g=>[g,{...initial,gateway:g,ambassador_id:''}]));
 let role='';
 async function query(sql,v=[]){
  if(sql.startsWith('SELECT id,role,status,profile FROM users'))return [[{id:'fixture-user',role,status:'active',profile:{dealer_id:'d1'}}]];
  if(sql.startsWith('SELECT * FROM card_commission_terms')){
   const all=[{...defaults,gateway:'stripe',ambassador_id:''},...other.values(),...rows.values()];
   if(sql.includes("gateway=? AND ambassador_id IN"))return [all.filter(r=>r.gateway===v[0]&&(!r.ambassador_id||r.ambassador_id===v[1]))];
   if(sql.includes("WHERE gateway=?"))return [all.filter(r=>r.gateway===v[0])];
   if(sql.includes("WHERE ambassador_id=''"))return [all.filter(r=>!r.ambassador_id)];
   return [all];
  }
  if(sql.startsWith('INSERT INTO card_commission_terms')){
   const [gateway,ambassador_id,residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,agreement_reference,version,updated_by,inherits]=v;
   const row={gateway,ambassador_id,residual_share_bps,upfront_bonus_cents,upfront_bonus_duc_hundredths,enabled,agreement_reference,version,updated_by,inherits};
   if(ambassador_id)rows.set(gateway+':'+ambassador_id,row);
   else if(gateway==='stripe')defaults=row;
   else other.set(gateway,row);
   return [{}];
  }
  if(sql.startsWith('SELECT id,record_json'))return [ambassadors.filter(a=>v.length===1||a.id===v[1]).map(a=>({id:a.id,record_json:JSON.stringify(a)}))];
  if(sql.includes('INSERT INTO audit_logs')){if(failAudit)throw Error('audit unavailable');audits.push(v);return [{}];}
  throw Error('Unexpected SQL; no payment or entitlement writes allowed: '+sql);
 }
 pool.query=query;pool.getConnection=async()=>{let saved;return {query,beginTransaction:async()=>{saved={rows:structuredClone(rows),audits:structuredClone(audits),defaults:structuredClone(defaults)};},commit:async()=>{},rollback:async()=>{rows=saved.rows;audits=saved.audits;defaults=saved.defaults;},release:()=>{}};};
 const app=express();app.use(express.json());app.use((req,res,next)=>{role=req.headers['x-role'];if(role)req.user={id:'fixture-user',role:req.headers['x-role'],profile:{dealer_id:'d1'}};for(const flag of ['merchantPreview','merchantContext','demoSession'])if(req.headers['x-mode']===flag)req[flag]=true;next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.status?e.message:'fixture error'}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body={},role,mode){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{}),...(mode?{'x-mode':mode}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{
  for(const n of ['getNorthAmbassadorCompensation','getMyNorthCompensation','saveNorthAmbassadorCompensation','saveNorthDefaultCompensation'])assert.equal((await post(n)).status,401);
  for(const role of ['ambassador','dealer_admin','dealer_staff','merchant_owner','builder','admin'])for(const n of ['getNorthAmbassadorCompensation','saveNorthAmbassadorCompensation','saveNorthDefaultCompensation'])assert.equal((await post(n,{},role)).status,403);
  for(const mode of ['merchantPreview','merchantContext','demoSession'])assert.equal((await post('saveNorthAmbassadorCompensation',{},'super_admin',mode)).status,403);
  for(const mode of ['merchantPreview','merchantContext','demoSession'])assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin',mode)).status,403);
  let publicResponse=await fetch(`http://127.0.0.1:${server.address().port}/api/public/north-ambassador-offer`);let publicData=await publicResponse.json();assert.equal(publicData.offer.enabled,false);assert.equal(publicData.offer.residual_percent,null);assert.equal(JSON.stringify(publicData).includes('private-actor'),false);
  failAudit=true;assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin')).status,500);assert.equal(defaults.version,0);failAudit=false;
  assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin')).status,200);assert.equal(defaults.version,1);
  assert.equal((await post('saveNorthDefaultCompensation',terms,'super_admin')).status,409);
  publicResponse=await fetch(`http://127.0.0.1:${server.address().port}/api/public/north-ambassador-offer`);publicData=await publicResponse.json();assert.equal(publicData.offer.enabled,false);assert.deepEqual(publicData.offers.map(o=>o.gateway),['stripe']);assert.ok(!JSON.stringify(publicData).includes('fixture agreement'));assert.deepEqual([publicData.offers[0].residual_percent,publicData.offers[0].upfront_bonus_usd,publicData.offers[0].upfront_bonus_duc],['25.50','150.25','500.75']);assert.equal(publicData.offer.agreement_reference,undefined);assert.equal(publicData.offer.updated_by,undefined);
  const inherited=await post('getMyNorthCompensation',{ambassador_id:'a1'},'ambassador');assert.equal(inherited.body.schedules[0].uses_defaults,true);assert.equal(inherited.body.schedules[0].upfront_bonus_duc,'500.75');
  assert.equal((await post('getMyNorthCompensation',{ambassador_id:'a2'},'ambassador')).status,403);
  assert.equal((await post('getMyNorthCompensation',{ambassador_id:'a1'},'merchant_owner')).status,403);
  const overview=await post('getNorthAmbassadorCompensation',{gateway:'stripe'},'super_admin');assert.equal(overview.body.ambassadors.length,2);assert.equal(overview.body.ambassadors[0].terms.configured,false);
  for(const id of ['demo','inactive','missing'])assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:id},'super_admin')).status,403);
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1',residual_percent:'101'},'super_admin')).status,400);
  failAudit=true;assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1'},'super_admin')).status,500);assert.equal(rows.size,0);failAudit=false;
  const [originalPreview]=await payoutTerms(pool,[{id:'a1'}]);
  const rev=originalPreview.commission_terms.stripe.revision;
  assert.equal((await reviewedTerms(pool,'stripe','a1',rev)).upfront_bonus_cents,15025);
  for(const gateway of ['paypal','moonpay_commerce','other','solana_pay',undefined,null]){
   assert.equal((await post('saveNorthDefaultCompensation',{...terms,gateway},'super_admin')).status,400);
   assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,gateway,ambassador_id:'a1'},'super_admin')).status,400);
   await assert.rejects(reviewedTerms(pool,gateway,'a1',rev),{status:400});
  }
  const saved=await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1'},'super_admin');assert.equal(saved.status,200);assert.equal(saved.body.terms.version,1);assert.equal(saved.body.terms.payment_executed,false);
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1'},'super_admin')).status,409);
  const own=await post('getMyNorthCompensation',{ambassador_id:'a1'},'ambassador');assert.equal(own.body.schedules[0].residual_percent,'25.50');assert.equal(own.body.schedules[0].upfront_bonus_usd,'150.25');assert.equal(rows.has('stripe:a2'),false);
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,ambassador_id:'a1',version:1,enabled:false},'root_admin')).status,200);assert.equal(rows.get('stripe:a1').version,2);assert.equal(rows.get('stripe:a1').enabled,false);assert.equal(audits.length,3);assert.equal((await post('getMyNorthCompensation',{ambassador_id:'a1'},'ambassador' )).body.schedules[0].enabled,false);assert.equal(defaults.enabled,true);assert.equal((await post('saveNorthDefaultCompensation',{...terms,version:1,enabled:false},'super_admin')).status,200);publicResponse=await fetch(`http://127.0.0.1:${server.address().port}/api/public/north-ambassador-offer`);publicData=await publicResponse.json();assert.equal(publicData.offer.upfront_bonus_duc,null);
  await assert.rejects(reviewedTerms(pool,'stripe','a1',rev),{status:409});
  for(const gateway of ['north','cardpointe','shift4']){
   assert.equal((await post('saveNorthDefaultCompensation',{...terms,gateway,residual_percent:'60',upfront_bonus_usd:'800'},'super_admin')).status,200);
  }
  const [preview]=await payoutTerms(pool,[{id:'a1'}]);
  await assert.rejects(reviewedTerms(pool,'stripe','a1',preview.commission_terms.stripe.revision),{status:409});
  const north=await reviewedTerms(pool,'north','a1',preview.commission_terms.north.revision);
  assert.equal(north.residual_share_bps,6000);assert.equal(north.upfront_bonus_cents,80000);assert(north.uses_defaults);
  await assert.rejects(reviewedTerms(pool,'shift4','a1',preview.commission_terms.north.revision),{status:409});
  assert.equal((await post('saveNorthAmbassadorCompensation',{...terms,gateway:'north',ambassador_id:'a1',upfront_bonus_duc:'25'},'super_admin')).status,200);
  const [adjusted]=await payoutTerms(pool,[{id:'a1'}]);
  assert.equal(adjusted.commission_terms.north.upfront_bonus_duc,'25.00');
  assert.equal(adjusted.commission_terms.shift4.upfront_bonus_duc,'500.75');
  assert.equal(adjusted.commission_terms.cardpointe.residual_percent,'60.00');
  assert.equal(adjusted.commission_terms.stripe.enabled,false);
  const reset={ambassador_id:'a1',gateway:'north',inherit:true,version:1,default_version:1};
  assert.equal((await post('saveNorthAmbassadorCompensation',reset,'super_admin')).status,200);
  assert.equal((await post('saveNorthAmbassadorCompensation',reset,'super_admin')).status,409);
  const [restored]=await payoutTerms(pool,[{id:'a1'}]);
  assert(restored.commission_terms.north.uses_defaults);
  assert.equal(restored.commission_terms.north.upfront_bonus_duc,'500.75');
  assert.notEqual(restored.commission_terms.north.revision,preview.commission_terms.north.revision);
  assert.equal(JSON.parse(audits.at(-1)[5]).gateway,'north');
  assert.equal(JSON.parse(audits.at(-1)[5]).inherits,true);
 }finally{pool.query=original.query;pool.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});



test('payout review uses the selected gateway and snapshot, verifies volume and blocks a second merchant bonus',async()=>{
 const {default:router}=await import('../ambassador-stripe-routes.js');
 const original={query:pool.query,conn:pool.getConnection};
 const a={id:'a',user_id:'operator',status:'active'},m={id:'m',user_id:'buyer',status:'active',ambassador_id:'a'};
 const schedules=['stripe','north','shift4','cardpointe'].map((gateway,i)=>({gateway,ambassador_id:'',version:4,enabled:1,residual_share_bps:2000+i*500,upfront_bonus_cents:30000+i*500,upfront_bonus_duc_hundredths:100000+i*100}));
 const entry={...schedules[0],ambassador_id:'a',residual_share_bps:4550,version:1,upfront_bonus_cents:14500,upfront_bonus_duc_hundredths:250000};
 const rows=[...schedules,entry],today=new Date().toISOString().slice(0,10);
 let state={payouts:[],audits:[],bound:false},seen;
 async function query(sql,v=[]){
  if(sql.includes('FROM users WHERE id='))return [[{id:'admin',role:'super_admin',status:'active',profile:{}}]];
  if(sql.includes('FROM entity_records'))return [[{id:v[0]==='Merchant'?m.id:a.id,record_json:v[0]==='Merchant'?m:a}]];
  if(sql.includes('FROM card_commission_terms'))return [rows.filter(t=>Array.isArray(v[0])||t.gateway===v[0])];
  if(sql.includes('FROM referral_card_batches'))return [[{gateway:'stripe',net_cents:60500},{gateway:'shift4',net_cents:39500}]];
  if(sql.includes('FROM ambassador_residual_ledger')||sql.includes('FROM signup_terms_acceptances'))return [[]];
  if(sql.includes('FROM ambassador_bonus_acceptances'))return [[{accepted:today}]];
  if(sql.includes('MAX(processing_start)'))return [[{latest:null}]];
  if(sql.includes('INSERT INTO ambassador_processing_bonuses')){
   if(state.bound)throw Object.assign(Error('duplicate'),{code:'ER_DUP_ENTRY'});
   state.bound=true;return [{}];
  }
  if(sql.includes('INSERT INTO ambassador_usd_payouts')){state.payouts.push(v);return [{}];}
  if(sql.includes('INSERT INTO referral_payment_sources'))return [{}];
  if(sql.includes('INSERT INTO audit_logs')){state.audits.push(JSON.parse(v[5]));return [{}];}
  throw Error('Unexpected SQL in review fixture');
 }
 pool.query=query;
 pool.getConnection=async()=>({query,beginTransaction:async()=>{seen=structuredClone(state);},rollback:async()=>{state=seen;},commit:async()=>{},release(){}});
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:'admin',role:'super_admin',status:'active'};next();});app.use(router);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
  const [preview]=await payoutTerms(pool,[a]);
  async function post(gateway,kind='card_residual',extra={}){
   const body={gateway,kind,terms_revision:preview.commission_terms[gateway]?.revision,ambassador_id:'a',merchant_id:'m',earnings_verified:true,funding_verified:true,card_verified:true,merchant_approved:true,processing_verified:true,processing_start:today,agency_net_usd:'100',source_reference:gateway+kind,funding_reference:'TEST',balance_cents:0,amount_usd:'9900',residual_percent:'99',...extra};
   const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/ambassador-payments/review',{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
   return {status:r.status,...await r.json()};
  }
  assert.equal((await post('paypal')).status,400);
  assert.equal((await post('stripe','card_residual',{terms_revision:preview.commission_terms.shift4.revision})).status,409);
  assert.equal((await post('cardpointe')).status,409);
  assert.equal((await post('stripe')).amount_cents,4550);
  assert.equal((await post('shift4')).amount_cents,3000);
  assert.equal((await post('stripe','card_bonus')).amount_cents,14500);
  assert.equal(state.audits.at(-1).commission.upfront_bonus_duc_hundredths,250000);
  assert.equal((await post('shift4','card_bonus')).status,409);
  assert.equal(state.payouts.length,3);
  entry.version++;entry.upfront_bonus_cents=6700;
  assert.equal((await post('stripe')).status,409);
  assert.equal(state.payouts[2][5],14500);
 }finally{pool.query=original.query;pool.getConnection=original.conn;server.closeAllConnections();await new Promise(r=>server.close(r));}
});


