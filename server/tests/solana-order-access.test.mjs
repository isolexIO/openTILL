import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import {authorizeSolanaOrder} from '../solana-order-access.js';

const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const order={id:'order-1',merchant_id:'merchant-1',station_id:'register-1',station_record_id:'station-1',status:'ready_for_payment'};
const later=()=>new Date(Date.now()+60000).toISOString();
const mock=entries=>({query:async(_sql,[entity,id])=>[entries[entity+':'+id]?[{id,record_json:entries[entity+':'+id]}]:[]]});
test('only authenticated merchant managers and platform admins can start private POS payments',async()=>{
 for(const role of ['merchant_owner','merchant_admin','merchant_manager'])assert.equal((await authorizeSolanaOrder({user:{role,profile:{merchant_id:order.merchant_id}}},order)).kind,'merchant');
 for(const role of ['super_admin','root_admin','admin'])assert.equal((await authorizeSolanaOrder({user:{role}},order)).kind,'merchant');
 for(const role of ['staff','employee','customer','ambassador'])await assert.rejects(authorizeSolanaOrder({user:{role,merchant_id:order.merchant_id}},order),{status:403});
 await assert.rejects(authorizeSolanaOrder({user:{role:'merchant_owner',merchant_id:'different'}},order),{status:403});
 for(const scope of [{merchantPreview:true},{merchantContext:{mode:'full',merchant_id:order.merchant_id}},{user:{role:'root_admin',is_impersonating:true}}])await assert.rejects(authorizeSolanaOrder(scope,order),{status:403});
 await assert.rejects(authorizeSolanaOrder({},order),{status:401});
});
test('paired display capability is restricted to a live pairing, customer screen, merchant and station',async()=>{
 const id='11111111-1111-4111-8111-111111111111',token='a'.repeat(64),req={body:{pairing_id:id},get:name=>name==='x-device-token'?token:undefined};
 const pairing={id,status:'paired',device_type:'customer_display',merchant_id:order.merchant_id,station_id:order.station_id,token_hash:digest(token),expires_at:later()};
 assert.equal((await authorizeSolanaOrder(req,order,mock({['DevicePairing:'+id]:pairing}))).kind,'display');
 for(const patch of [{status:'revoked'},{expires_at:'invalid'},{expires_at:'2020-01-01'},{token_hash:digest('b'.repeat(64))}])await assert.rejects(authorizeSolanaOrder(req,order,mock({['DevicePairing:'+id]:{...pairing,...patch}})),{status:401});
 for(const patch of [{device_type:'kitchen_display'},{merchant_id:'other'},{station_id:'register-2'}])await assert.rejects(authorizeSolanaOrder(req,order,mock({['DevicePairing:'+id]:{...pairing,...patch}})),{status:403});
 await assert.rejects(authorizeSolanaOrder(req,{...order,status:'tip_selection'},mock({['DevicePairing:'+id]:pairing})),{status:409});
 await assert.rejects(authorizeSolanaOrder({...req,user:{role:'merchant_owner',merchant_id:'other'}},order,mock({['DevicePairing:'+id]:pairing})),{status:403});
});
test('mobile cashier proof binds current station token, session version, merchant and exact station',async()=>{
 const prior=process.env.JWT_SECRET;process.env.JWT_SECRET='solana-order-access-test-key-32-characters-minimum';
 try{
  const link='c'.repeat(64),station={id:'station-1',station_id:'register-1',merchant_id:order.merchant_id,mobile_access_enabled:true,is_active:true,mobile_station_token:link,mobile_session_version:3,allow_mobile_cashier_controls:true,mobile_token_expires_at:later()};
  const claims={station_id:station.id,merchant_id:station.merchant_id,link_hash:digest(link),version:3,cashier:true};
  const request=(patch={},options={})=>({body:{mobile_access_token:jwt.sign({...claims,...patch},process.env.JWT_SECRET,{issuer:'opentill-smpf',audience:'mobile-station',expiresIn:'30m',...options})}});
  const db=mock({['Station:'+station.id]:station});assert.equal((await authorizeSolanaOrder(request(),order,db)).kind,'mobile');
  for(const patch of [{mobile_access_enabled:false},{is_active:false},{mobile_station_token:'d'.repeat(64)},{mobile_session_version:4},{mobile_token_expires_at:'invalid'},{mobile_token_expires_at:'2020-01-01'}])await assert.rejects(authorizeSolanaOrder(request(),order,mock({['Station:'+station.id]:{...station,...patch}})),{status:401});
  for(const patch of [{cashier:false},{merchant_id:'other'}])await assert.rejects(authorizeSolanaOrder(request(patch),order,db),{status:403});
  await assert.rejects(authorizeSolanaOrder(request(),{...order,station_record_id:'other'},db),{status:403});
  await assert.rejects(authorizeSolanaOrder(request(),order,mock({['Station:'+station.id]:{...station,allow_mobile_cashier_controls:false}})),{status:403});
  await assert.rejects(authorizeSolanaOrder(request({}, {audience:'different'}),order,db),{status:401});
  await assert.rejects(authorizeSolanaOrder(request({}, {expiresIn:-1}),order,db),{status:401});
 }finally{if(prior===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=prior;}
});
