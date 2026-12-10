import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {seal} from '../north-core.js';
import {directNorthPayment} from '../north-direct.js';
import channelRouter from '../north-channel-routes.js';
import cardRouter from '../card-processing-routes.js';

after(async()=>{await pool.end();await northStore.end();});

test('terminal dispatch is blocked before any configuration read, reservation or provider call',async()=>{
 const old={query:northStore.query,fetch:globalThis.fetch};let reads=0,calls=0;
 northStore.query=async()=>{reads++;throw Error('No terminal configuration may enable the unsupported bridge');};
 globalThis.fetch=async()=>{calls++;throw Error('No terminal request permitted');};
 try{
  for(const amount of [10,0,-1])await assert.rejects(directNorthPayment({kind:'order',id:'o1',merchantId:'m1',amount,mode:'terminal'}),error=>error.status===503&&error.code==='NORTH_TERMINAL_INTEGRATION_REQUIRED');
  assert.equal(reads,0);assert.equal(calls,0);
 }finally{northStore.query=old.query;globalThis.fetch=old.fetch;}
});

test('online certification and stored terminal approval never advertise a usable POS terminal',async()=>{
 const old={query:northStore.query,poolQuery:pool.query,conn:northStore.getConnection,secret:process.env.JWT_SECRET,storageFile:process.env.NORTH_STORAGE_CONFIG_FILE};
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'north-terminal-storage-')),file=path.join(dir,'storage.json');
 await fs.writeFile(file,JSON.stringify({merchants:{m1:{merchantId:'m1',mid:'mid-test',checkoutId:'dedicated-storage',profileId:'storage-profile',privateKey:'fake-storage-secret',primaryCheckoutId:'checkout-test',primaryProfileId:'profile-test',type:'fields',currency:'USD',environment:'production',certified:true,enabled:true,approvalReference:'North-Fields-storage-approval'}}}));
 process.env.JWT_SECRET='isolated-north-terminal-readiness-test-secret';
 let storage=false,writes=0;const approvals=[];
 const query=async(sql,args)=>{
  if(sql.startsWith('SELECT id,record_json'))return [[{id:args[1],record_json:{id:args[1],status:'active'}}]];
  if(sql.includes('FROM card_gateway_availability'))return [[{provider:'north',enabled:1,version:1}]];
  if(sql.includes('FROM card_terminal_preferences'))return [[{provider:'north'}]];
  if(sql.includes('FROM payment_availability_settings'))return [[{card_status:'available',ebt_status:'coming_soon',version:1}]];
  if(sql.includes('FROM north_merchant_configs'))return [[{scope_key:'m1',merchant_mid:'mid-test',checkout_id:'checkout-test',profile_id:'profile-test',private_key_cipher:seal('fake-private-key',process.env.JWT_SECRET,'credential'),environment:'production',currency:'USD',enabled:1,certified:1,onboarding_status:'approved',approval_reference:'North-online-approval'}]];
  if(sql.includes('FROM north_service_settings'))return [[{recurring_approved:1,storage_approved:storage,terminal_approved:1,terminal_device_id:'legacy-device',approval_reference:'legacy-approval'}]];
  if(sql.startsWith('INSERT INTO north_service_settings')){writes++;approvals.push(args);return [{}];}
  if(sql.startsWith('INSERT INTO audit_logs'))return [{}];
  throw Error('Unexpected query: '+sql);
 };
 northStore.query=query;pool.query=query;
 northStore.getConnection=async()=>({query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}});
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-role'])req.user={id:'fixture',role:req.headers['x-role'],merchant_id:'m1',profile:{merchant_id:'m1'}};next();});app.use(channelRouter);app.use(cardRouter);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const post=async(name,body={merchant_id:'m1'},role='merchant_owner')=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(role?{'x-role':role}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 try{
  for(const configured of [false,true])for(const savedStorageApproval of [false,true]){
   process.env.NORTH_STORAGE_CONFIG_FILE=configured?file:path.join(dir,'missing.json');
   storage=savedStorageApproval;
   const channels=await post('getNorthChannels');assert.equal(channels.status,200);assert.equal(channels.body.online_payments,true);assert.equal(channels.body.storage_configuration_ready,configured);assert.equal(channels.body.recurring_ready,storage&&configured);assert.equal(channels.body.storage_ready,storage&&configured);assert.equal(channels.body.terminal_ready,false);assert.equal(channels.body.terminal_status,'integration_required');assert.match(channels.body.terminal_reason,/direct Ingenico SI Cloud/);assert.ok(!JSON.stringify(channels.body).includes('fake-storage-secret'));assert.equal(channels.body.privateKey,undefined);
   const routing=await post('getMerchantCardRouting',{merchant_id:'m1'},null);assert.equal(routing.status,200);assert.equal(routing.body.north_ready,true);assert.equal(routing.body.terminal_ready,false);assert.equal(routing.body.terminal_provider,null);assert.equal(routing.body.terminal_device_id,undefined);assert.equal(routing.body.requested_terminal_provider,'north');
  }
  const enableTerminal={merchant_id:'m1',terminal_approved:true,terminal_device_id:'new-device',approval_reference:'North-online-approval'};
  assert.equal((await post('saveNorthChannels',enableTerminal,'merchant_owner')).status,403);
  const blocked=await post('saveNorthChannels',enableTerminal,'super_admin');assert.equal(blocked.status,503);assert.equal(blocked.body.code,'NORTH_TERMINAL_INTEGRATION_REQUIRED');assert.equal(writes,0);
  assert.equal((await post('saveNorthChannels',{merchant_id:'m1',storage_approved:true,recurring_approved:false},'super_admin')).status,400);assert.equal(writes,0);
  assert.equal((await post('saveNorthChannels',{merchant_id:'m1',storage_approved:true,recurring_approved:true,approval_reference:''},'super_admin')).status,400);assert.equal(writes,0);
  process.env.NORTH_STORAGE_CONFIG_FILE=path.join(dir,'missing.json');
  const missing=await post('saveNorthChannels',{merchant_id:'m1',storage_approved:true,recurring_approved:true,approval_reference:'North-recurring-and-storage-approval'},'super_admin');assert.equal(missing.status,409);assert.equal(missing.body.code,'NORTH_STORAGE_NOT_CONFIGURED');assert.equal(writes,0);
  process.env.NORTH_STORAGE_CONFIG_FILE=file;
  assert.equal((await post('saveNorthChannels',{merchant_id:'m1',storage_approved:true,recurring_approved:true,approval_reference:'North-recurring-and-storage-approval'},'super_admin')).status,200);
  assert.deepEqual(approvals[0],['m1',true,true,false,null,'North-recurring-and-storage-approval']);
 }finally{northStore.query=old.query;pool.query=old.poolQuery;northStore.getConnection=old.conn;if(old.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old.secret;if(old.storageFile===undefined)delete process.env.NORTH_STORAGE_CONFIG_FILE;else process.env.NORTH_STORAGE_CONFIG_FILE=old.storageFile;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.unlink(file);await fs.rmdir(dir);}
});
