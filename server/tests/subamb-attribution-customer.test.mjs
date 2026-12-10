import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import {createCustomerAuthRouter} from '../customer-auth-routes.js';
after(()=>pool.end());

function database(){
 let state={auth:[],refs:[],entities:[
  {entity_name:'Ambassador',id:'amb-a',record_json:{name:'Referrer A',status:'active',slug:'amb-a',referral_code:'JOINA',owner_email:'owner-a@example.invalid'}},
  {entity_name:'Ambassador',id:'amb-b',record_json:{name:'Referrer B',status:'active',slug:'amb-b',referral_code:'JOINB'}},
  {entity_name:'Customer',id:'customer-ref',record_json:{name:'Friend',email:'friend@example.invalid',referral_code:'FRIEND',status:'active',ref_conversions:0}},
 ]};
 const db={getConnection:async()=>{
  let snapshot;
  return {beginTransaction:async()=>{snapshot=structuredClone(state);},commit:async()=>{},rollback:async()=>{state=snapshot;},release(){},query:async(sql,v=[])=>{
   if(sql==='SELECT id,record_json FROM entity_records WHERE entity_name=?')return [state.entities.filter(e=>e.entity_name===v[0])];
   if(sql==="SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador'")return [state.entities.filter(e=>e.entity_name==='Ambassador')];
   if(sql.startsWith('SELECT entity_name,id,record_json'))return [state.entities.filter(e=>e.record_json.referral_code?.toLowerCase()===v[0].toLowerCase())];
   if(sql==='SELECT id,record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE')return [state.entities.filter(e=>e.entity_name===v[0]&&e.id===v[1])];
   if(sql.startsWith('SELECT * FROM customer_portal_auth WHERE identifier_hash'))return [state.auth.filter(a=>a.identifier_hash===v[0]||(v[1]&&a.customer_id===v[1]))];
   if(sql.startsWith('INSERT INTO customer_portal_auth')){state.auth.push({identifier_hash:v[0],customer_id:v[1],pending_json:v[2]?JSON.parse(v[2]):null,pin_hash:v[3],failures:0,locked_until:0,last_sent:0,verification_expires:0});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE customer_portal_auth SET verification_hash')){Object.assign(state.auth.find(a=>a.identifier_hash===v[3]),{verification_hash:v[0],verification_expires:v[1],last_sent:v[2]});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE customer_portal_auth SET failures=?')){Object.assign(state.auth.find(a=>a.identifier_hash===v[2]),{failures:v[0],locked_until:v[1]});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE customer_portal_auth SET failures=0')){Object.assign(state.auth.find(a=>a.identifier_hash===v[0]),{failures:0,locked_until:0});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE customer_portal_auth SET customer_id')){Object.assign(state.auth.find(a=>a.identifier_hash===v[2]),{customer_id:v[0],pin_hash:v[1],pending_json:null,verification_hash:null,verification_expires:0,failures:0,locked_until:0});return [{affectedRows:1}];}
   if(sql.startsWith('SELECT user_id,account_type,account_id'))return [state.refs.filter(r=>r.user_id===v[0]||(r.account_type===v[1]&&r.account_id===v[2]))];
   if(sql.startsWith('INSERT INTO signup_referrals')){state.refs.push(Object.fromEntries(['user_id','account_type','account_id','referrer_type','referrer_id'].map((k,i)=>[k,v[i]])));return [{affectedRows:1}];}
   if(sql.startsWith('INSERT INTO entity_records')){state.entities.push({entity_name:v[0],id:v[1],record_json:JSON.parse(v[2])});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE entity_records SET record_json=JSON_SET')){state.entities.find(e=>e.entity_name==='Customer'&&e.id===v[0]).record_json.ref_conversions++;return [{affectedRows:1}];}
   if(sql.startsWith("UPDATE entity_records SET record_json=? WHERE entity_name='Customer'")){state.entities.find(e=>e.entity_name==='Customer'&&e.id===v[1]).record_json=JSON.parse(v[0]);return [{affectedRows:1}];}
   throw Error('Unexpected fixture query: '+sql);
  }};
 }};
 return {db,get state(){return state;}};
}
test('PIN customer referral is server-bound to emailed verification, cannot be swapped at set_pin/login, and is recorded once',async()=>{
 const fixture=database(),sent=[];let time=Date.now();
 const app=express();app.use(express.json());app.use(createCustomerAuthRouter({pool:fixture.db,now:()=>time,sendCode:async m=>sent.push(m)}));app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function call(body){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/customerAuth`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 const details={identifier:'new@example.invalid',name:'New Customer',pin:'1234'};
 try{
  let r=await call({action:'register',...details,dealer_id:'amb-a',referral_code:'JOINA'});assert.equal(r.status,200);assert.equal(r.body.verification_code_sent,true);assert.equal(sent.length,1);assert.equal(fixture.state.refs.length,0);
  assert.deepEqual(fixture.state.auth[0].pending_json.referrer,{type:'Ambassador',id:'amb-a'});assert.equal(JSON.stringify(r.body).includes(sent[0].code),false);
  r=await call({action:'register',...details,dealer_id:'amb-b'});assert.equal(r.status,409);assert.equal(sent.length,1);assert.equal(fixture.state.auth[0].pending_json.referrer.id,'amb-a');
  r=await call({action:'set_pin',...details,verification_code:sent[0].code==='000000'?'111111':'000000',dealer_id:'amb-b'});assert.equal(r.status,401);assert.equal(fixture.state.refs.length,0);
  r=await call({action:'set_pin',...details,verification_code:sent[0].code,dealer_id:'amb-b',referrer:{type:'Ambassador',id:'amb-b'}});assert.equal(r.status,200);const id=r.body.customer.id;
  assert.deepEqual(fixture.state.refs,[{user_id:id,account_type:'customer',account_id:id,referrer_type:'Ambassador',referrer_id:'amb-a'}]);
  assert.equal(fixture.state.auth[0].verification_hash,null);assert.match(fixture.state.auth[0].pin_hash,/^\$2/);assert.equal(r.body.customer.pin_hash,undefined);
  r=await call({action:'set_pin',...details,verification_code:sent[0].code,dealer_id:'amb-b'});assert.equal(r.status,409);
  r=await call({action:'login',...details,dealer_id:'amb-b'});assert.equal(r.status,200);assert.equal(fixture.state.refs.length,1);assert.equal(fixture.state.refs[0].referrer_id,'amb-a');
  const friend={identifier:'friend-recruit@example.invalid',name:'Friend recruit',pin:'5678'};
  r=await call({action:'register',...friend,referral_code:'FRIEND'});assert.equal(r.status,200);
  r=await call({action:'set_pin',...friend,verification_code:sent.at(-1).code});assert.equal(r.status,200);assert.equal(fixture.state.entities.find(e=>e.id==='customer-ref').record_json.ref_conversions,1);
  r=await call({action:'set_pin',...friend,verification_code:sent.at(-1).code});assert.equal(r.status,409);assert.equal(fixture.state.entities.find(e=>e.id==='customer-ref').record_json.ref_conversions,1);
  const late={identifier:'late@example.invalid',name:'Late',pin:'9012'};
  r=await call({action:'register',...late,dealer_id:'amb-a'});assert.equal(r.status,200);
  fixture.state.entities.find(e=>e.id==='amb-a').record_json.status='suspended';const before=fixture.state.refs.length;
  r=await call({action:'set_pin',...late,verification_code:sent.at(-1).code});assert.equal(r.status,409);assert.equal(fixture.state.refs.length,before);
  fixture.state.entities.find(e=>e.id==='amb-a').record_json.status='active';
  r=await call({action:'register',identifier:'owner-a@example.invalid',name:'Self',pin:'1234',dealer_id:'amb-a'});assert.equal(r.status,409);assert.match(r.body.error,/own customer account/);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
