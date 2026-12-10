import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {CARD_GATEWAYS,PAYMENT_GATEWAYS,validateApplication,validateGatewayChange} from '../../shared/card-gateway-policy.js';
import {getCardGateways,requireCardGateway,saveCardGateway} from '../card-gateways.js';
import {submitCardApplication,listCardApplications,reviewCardApplication,updateCardApplication,getCardTerminalSetup,saveCardTerminalSetup} from '../card-processing.js';
import {runNorthRecurring} from '../north-recurring-worker.js';
import {createNorthSession} from '../north-payments.js';
import {seal} from '../north-core.js';
after(async()=>{await pool.end();await northStore.end();});
const details={legal_name:'Test Shop',contact_name:'Test Owner',email:'owner@example.test',phone:'+1 555 010 1234',city:'Columbus',state:'OH',country:'US',business_type:'Retail'};
const appBody=(more={})=>({provider:'shift4',kind:'merchant_processing',merchant_id:'m1',details,contact_consent:true,...more});
const req=(role='merchant_owner',body={},extra={})=>({user:{id:role==='ambassador'?'amb-user':role==='super_admin'?'super':'owner',role,status:'active',profile:{merchant_id:'m1',ambassador_id:'a1'}},ip:'127.0.0.1',body,...extra});
function fixture(){
 const f={gateways:PAYMENT_GATEWAYS.map(p=>({provider:p.id,enabled:1,version:0})),apps:[],preferences:[],audits:[],failAudit:false,actor:null};
 const merchants=[{id:'m1',status:'active',ambassador_id:'a1'},{id:'m2',status:'active',ambassador_id:'a2'},{id:'demo',status:'active',is_demo:true}];
 const ambassadors=[{id:'a1',status:'approved',user_id:'amb-user',legacy_dealer_id:'legacy-a1'},{id:'a2',status:'active',user_id:'other-user'}];
 let snapshot;
 const db={async beginTransaction(){snapshot=structuredClone({gateways:f.gateways,apps:f.apps,preferences:f.preferences,audits:f.audits});},async commit(){snapshot=null;},async rollback(){if(snapshot)Object.assign(f,snapshot);snapshot=null;},release(){},async getConnection(){return db;},async query(sql,v=[]){
  if(sql.startsWith('SELECT id,role,status,profile FROM users'))return [[structuredClone(f.actor)]];
  if(sql.startsWith('SELECT provider,enabled,version FROM card_gateway_availability'))return [structuredClone(f.gateways)];
  if(sql.startsWith('SELECT enabled,version FROM card_gateway_availability'))return [f.gateways.filter(g=>g.provider===v[0]).map(g=>({...g}))];
  if(sql.startsWith('UPDATE card_gateway_availability')){const g=f.gateways.find(g=>g.provider===v[2]);g.enabled=+v[0];g.version++;return [{}];}
  if(sql.includes('FROM entity_records')){
   if(sql.includes("entity_name='Ambassador'")){
    const rows=sql.includes('id=?')?ambassadors.filter(a=>a.id===v[0]):sql.includes('user_id')?ambassadors.filter(a=>a.user_id===v[0]):sql.includes('legacy_dealer_id')?ambassadors.filter(a=>a.legacy_dealer_id===v[0]):ambassadors;
    return [rows.map(a=>({id:a.id,record_json:structuredClone(a)}))];
   }
   if(sql.startsWith('SELECT id,record_json'))return [merchants.filter(m=>m.id===v[1]).map(m=>({id:m.id,record_json:structuredClone(m)}))];
  }
  if(sql.startsWith('SELECT * FROM card_processing_applications')){
   let rows=f.apps;if(sql.includes('active_key=?'))rows=rows.filter(a=>a.active_key===v[0]);
   else if(sql.includes('WHERE id=?'))rows=rows.filter(a=>a.id===v[0]);
   else {let i=0;if(sql.includes('merchant_id=?')){const id=v[i++];rows=rows.filter(a=>a.merchant_id===id);}if(sql.includes('submitted_by=?')){const id=v[i++];rows=rows.filter(a=>a.submitted_by===id);}if(sql.includes('status=?')){const status=v[i++];rows=rows.filter(a=>a.status===status);}}
   return [structuredClone(rows)];
  }
  if(sql.startsWith('INSERT INTO card_processing_applications')){f.apps.push({id:v[0],provider:v[1],kind:v[2],merchant_id:v[3],ambassador_id:v[4],submitted_by:v[5],details:JSON.parse(v[6]),active_key:v[7],status:'submitted',version:1});return [{}];}
  if(sql.startsWith('UPDATE card_processing_applications SET status=')){const a=f.apps.find(a=>a.id===v[3]);a.status=v[0];a.review_note=v[1];a.version++;if(a.status==='closed')a.active_key=null;return [{}];}
  if(sql.startsWith('UPDATE card_processing_applications SET details=')){const a=f.apps.find(a=>a.id===v[2]);a.details=JSON.parse(v[0]);a.active_key=v[1];a.status='submitted';a.version++;return [{}];}
  if(sql.startsWith('SELECT provider,version FROM card_terminal_preferences'))return [f.preferences.filter(p=>p.merchant_id===v[0]).map(p=>({...p}))];
  if(sql.startsWith('INSERT INTO card_terminal_preferences')){const p=f.preferences.find(p=>p.merchant_id===v[0]);if(p){p.provider=v[1];p.version++;}else f.preferences.push({merchant_id:v[0],provider:v[1],version:1});return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs')){if(f.failAudit)throw Error('Audit unavailable');f.audits.push(v);return [{}];}
  throw Error('Unexpected test query: '+sql);
 }};
 return {...f,db,state:f,as(r){f.actor=structuredClone(r.user);return r;}};
}
test('intake rejects injected referral, approval, credential and sensitive fields',()=>{
 const good=validateApplication(appBody());assert.equal(good.details.country,'US');
 for(const b of [appBody({ambassador_id:'a2'}),appBody({status:'approved'}),appBody({details:{...details,ssn:'secret'}}),appBody({details:{...details,api_key:'secret'}}),appBody({contact_consent:false}),appBody({provider:'unknown'}),appBody({provider:'cardpointe',kind:'ambassador_dealer'}),appBody({details:{...details,website:'javascript:alert(1)'}}),appBody({details:{...details,phone:'bad'}})])assert.throws(()=>validateApplication(b),{status:400});
 assert.throws(()=>validateGatewayChange({provider:'north',enabled:true,version:0,certified:true}),{status:400});
});
test('only active unimpersonated Super Admin can change gateway availability',async()=>{
 const f=fixture(),body={provider:'shift4',enabled:false,version:0};
 for(const role of ['admin','merchant_owner','merchant_admin','ambassador','customer'])await assert.rejects(saveCardGateway(req(role,body),f.db),{status:403});
 for(const extra of [{merchantPreview:true},{actor:{id:'real-admin'}},{merchantContext:{}},{user:{id:'super',role:'super_admin',status:'active',is_impersonating:true}}])await assert.rejects(saveCardGateway(req('super_admin',body,extra),f.db),{status:403});
 const saved=await saveCardGateway(req('super_admin',body),f.db);assert.equal(saved.enabled,false);assert.equal(saved.version,1);
 await assert.rejects(requireCardGateway('shift4',f.db),{code:'CARD_GATEWAY_DISABLED'});
 await assert.rejects(saveCardGateway(req('super_admin',body),f.db),{status:409});
 f.state.failAudit=true;await assert.rejects(saveCardGateway(req('super_admin',{...body,enabled:true,version:1}),f.db),/Audit unavailable/);await assert.rejects(requireCardGateway('shift4',f.db),{status:409});
 assert.equal((await getCardGateways(f.db)).gateways.length,PAYMENT_GATEWAYS.length);
 f.state.gateways=[];await assert.rejects(requireCardGateway('north',f.db),{status:409});
});
test('merchant intake derives attribution, is idempotent and audit failure rolls back',async()=>{
 const f=fixture(),r=f.as(req('merchant_owner',appBody()));
 const first=await submitCardApplication(r,f.db),second=await submitCardApplication(r,f.db);
 assert.equal(first.application.ambassador_id,'a1');assert.equal(first.application.merchant_id,'m1');assert.equal(first.provider_submitted,false);assert.equal(second.already_submitted,true);assert.equal(f.state.apps.length,1);assert.equal(f.state.audits.length,1);
 assert.ok(!JSON.stringify(f.state.audits).includes(details.email));
 const other=fixture();other.state.failAudit=true;await assert.rejects(submitCardApplication(other.as(r),other.db),/Audit unavailable/);assert.equal(other.state.apps.length,0);
});
test('merchant, ambassador and preview scope cannot be bypassed with another ID',async()=>{
 const f=fixture();
 for(const r of [req('merchant_owner',appBody({merchant_id:'m2'})),req('merchant_manager',appBody()),req('customer',appBody()),req('ambassador',appBody({merchant_id:'m2'})),req('merchant_owner',appBody(),{merchantPreview:true})])await assert.rejects(submitCardApplication(f.as(r),f.db),e=>[403,404].includes(e.status));
 const r=req('merchant_owner',appBody());f.as(r);f.state.actor.status='suspended';await assert.rejects(submitCardApplication(r,f.db),{status:401});assert.equal(f.state.apps.length,0);
});
test('ambassadors can request dealer signup or refer prospects, with immutable ownership',async()=>{
 const f=fixture();
 const signup=await submitCardApplication(f.as(req('ambassador',appBody({kind:'ambassador_dealer',merchant_id:null}))),f.db);assert.equal(signup.application.ambassador_id,'a1');assert.equal(signup.application.merchant_id,null);
 const prospect=await submitCardApplication(f.as(req('ambassador',appBody({merchant_id:null}))),f.db);assert.equal(prospect.application.ambassador_id,'a1');assert.equal(f.state.apps.length,2);
 const list=await listCardApplications(f.as(req('ambassador',{})),f.db);assert.equal(list.applications.length,2);assert.equal(list.applications[0].can_edit,true);
 const outsider=req('ambassador',{});outsider.user.id='other-user';outsider.user.profile={ambassador_id:'a2'};assert.equal((await listCardApplications(f.as(outsider),f.db)).applications.length,0);
 await assert.rejects(listCardApplications(f.as(req('merchant_owner',{merchant_id:'m2'})),f.db),{status:403});
});
test('review is versioned and audited; applicant revisions retain referral and merchant scope',async()=>{
 const f=fixture(),owner=req('merchant_owner',appBody()),{application:a}=await submitCardApplication(f.as(owner),f.db);
 await assert.rejects(reviewCardApplication(f.as(req('merchant_owner',{id:a.id,version:1,status:'handed_off'})),f.db),{status:403});
 const review=await reviewCardApplication(f.as(req('super_admin',{id:a.id,version:1,status:'needs_information',note:'Please update your phone.'})),f.db);assert.equal(review.application.version,2);
 await assert.rejects(reviewCardApplication(f.as(req('super_admin',{id:a.id,version:1,status:'closed'})),f.db),{status:409});
 const revised=await updateCardApplication(f.as(req('merchant_owner',{id:a.id,version:2,details:{...details,phone:'555-010-9876'},contact_consent:true})),f.db);assert.equal(revised.application.ambassador_id,'a1');assert.equal(revised.application.merchant_id,'m1');assert.equal(revised.application.status,'submitted');assert.equal(revised.application.version,3);
 const outsider=req('merchant_owner',{id:a.id,version:3,details,contact_consent:true});outsider.user.id='different';await assert.rejects(updateCardApplication(f.as(outsider),f.db),{status:404});
 f.state.failAudit=true;await assert.rejects(reviewCardApplication(f.as(req('super_admin',{id:a.id,version:3,status:'closed'})),f.db),/Audit unavailable/);assert.equal(f.state.apps[0].status,'submitted');
});
test('editing a prospect identity updates duplicate prevention without changing attribution',async()=>{
 const f=fixture(),original=appBody({merchant_id:null}),r=req('ambassador',original);
 const {application:a}=await submitCardApplication(f.as(r),f.db);
 const revised={...details,legal_name:'Renamed Shop',email:'revised@example.test'};
 await updateCardApplication(f.as(req('ambassador',{id:a.id,version:1,details:revised,contact_consent:true})),f.db);
 const retry=await submitCardApplication(f.as(req('ambassador',{...original,details:revised})),f.db);
 assert.equal(retry.already_submitted,true);assert.equal(retry.application.id,a.id);assert.equal(f.state.apps.length,1);assert.equal(retry.application.ambassador_id,'a1');
});
test('terminal preference is scoped and versioned without claiming payment readiness',async()=>{
 const f=fixture(),body={merchant_id:'m1',provider:'shift4',version:0};
 const saved=await saveCardTerminalSetup(f.as(req('merchant_owner',body)),f.db);assert.equal(saved.provider,'shift4');assert.equal(saved.ready,undefined);
 const view=await getCardTerminalSetup(f.as(req('merchant_owner',{merchant_id:'m1'})),f.db);assert.equal(view.provider,'shift4');assert.equal(view.can_manage,true);
 await assert.rejects(saveCardTerminalSetup(f.as(req('merchant_owner',body)),f.db),{status:409});
 for(const r of [req('merchant_manager',{...body,version:1}),req('merchant_owner',{...body,merchant_id:'m2'}),req('ambassador',body)])await assert.rejects(saveCardTerminalSetup(f.as(r),f.db),{status:403});
 f.state.gateways.find(g=>g.provider==='cardpointe').enabled=0;await assert.rejects(saveCardTerminalSetup(f.as(req('merchant_owner',{...body,provider:'cardpointe',version:1})),f.db),{code:'CARD_GATEWAY_DISABLED'});
 assert.equal(f.state.preferences[0].provider,'shift4');
});
test('disabled North blocks session creation and recurring work before claiming cycles or contacting the provider',async()=>{
 const old={query:northStore.query,conn:pool.getConnection,fetch:globalThis.fetch,secret:process.env.JWT_SECRET};
 process.env.JWT_SECRET='card-gateway-test-secret'.repeat(3);
 northStore.query=async sql=>{
  if(sql.includes('payment_availability_settings'))return [[{card_status:'available',version:1}]];
  if(sql.includes('card_gateway_availability'))return [[{provider:'north',enabled:0,version:2}]];
  if(sql.includes('north_merchant_configs'))return [[{scope_key:'m1',checkout_id:'c',profile_id:'p',private_key_cipher:seal('fake-key',process.env.JWT_SECRET,'credential'),environment:'production',currency:'USD',enabled:1,certified:1}]];
  throw Error('No payment attempt may be created');
 };
 pool.getConnection=async()=>{throw Error('No recurring cycle may be claimed');};globalThis.fetch=async()=>{throw Error('No provider calls allowed');};
 try{await assert.rejects(createNorthSession({kind:'order',id:'o1',merchantId:'m1',amount:10}),{code:'CARD_GATEWAY_DISABLED'});await runNorthRecurring();}
 finally{northStore.query=old.query;pool.getConnection=old.conn;globalThis.fetch=old.fetch;if(old.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old.secret;}
});

test('Super Admin can pause and resume Solana Pay independently',async()=>{
 const f=fixture();
 for(const provider of ['solana_pay']){
  await saveCardGateway(req('super_admin',{provider,enabled:false,version:0}),f.db);
  await assert.rejects(requireCardGateway(provider,f.db),{code:'CARD_GATEWAY_DISABLED'});
  await requireCardGateway('north',f.db);
  await saveCardGateway(req('super_admin',{provider,enabled:true,version:1}),f.db);
  await requireCardGateway(provider,f.db);
 }
 assert.equal(CARD_GATEWAYS.some(g=>g.id==='solana_pay'),false);
});

test('retired external terminal cannot return through a stale enabled row or direct admin write',async()=>{
 const f=fixture(),legacy={provider:'non_integrated_terminal',enabled:1,version:7};
 f.state.gateways.push({...legacy});
 const before=structuredClone(f.state.gateways);
 assert.equal((await getCardGateways(f.db)).gateways.some(g=>g.id===legacy.provider),false);
 await assert.rejects(requireCardGateway(legacy.provider,f.db),{code:'CARD_GATEWAY_DISABLED'});
 for(const enabled of [true,false]){
  const body={provider:legacy.provider,enabled,version:legacy.version};
  assert.throws(()=>validateGatewayChange(body),{status:400});
  await assert.rejects(saveCardGateway(req('super_admin',body),f.db),{status:400});
 }
 assert.deepEqual(f.state.gateways,before,'retirement preserves historical gateway rows without modifying availability');
 assert.deepEqual(f.state.audits,[],'rejected writes perform no mutation');
 await requireCardGateway('north',f.db);
});
