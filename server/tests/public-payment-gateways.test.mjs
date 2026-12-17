import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {publicPaymentGateways} from '../public-payment-gateways.js';
import availabilityRoutes from '../payment-availability-routes.js';
import pool from '../db.js';
import {northStore} from '../north-store.js';

after(async()=>{await pool.end();await northStore.end();});
const now = Date.parse('2026-11-23T20:00:00Z');
const enabledGateways = {gateways:['paypal','north','moonpay_commerce','solana_pay','non_integrated_terminal'].map(id=>({id,enabled:true}))};
const approved = {
  MOONPAY_COMMERCE_API_KEY: 'fixture-api-key-only',
  MOONPAY_COMMERCE_API_SECRET: 'fixture-private-secret-only',
  MOONPAY_COMMERCE_PLATFORM_APPROVED: 'true',
  MOONPAY_COMMERCE_ENABLED: 'true',
  MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED: 'true',
};

test('public output is allowlisted and never claims an individual merchant is connected',()=>{
  const result = publicPaymentGateways({card:'available',ebt:'available',merchant_id:'hidden-merchant'},approved,now,enabledGateways);
  assert.deepEqual(result,{
    success:true,
    gateways:{solana_pay:{status:'available'},paypal:{status:'available'},stripe_payments:{status:'coming_soon'},moonpay_commerce:{merchant_setup:true,status:'available'},north_payments:{status:'setup_required'}},
    ebt:{status:'setup_required'},updated_at:'2026-11-23T20:00:00.000Z',
  });
  assert.doesNotMatch(JSON.stringify(result),/fixture|hidden-merchant|credential|secret|api_key|connected/i);
});

test('every Commerce approval and configuration gate is required for public availability',()=>{
  for(const field of Object.keys(approved)) {
    const missing={...approved};delete missing[field];
    assert.deepEqual(publicPaymentGateways({},missing,now,enabledGateways).gateways.moonpay_commerce,{merchant_setup:true,status:'coming_soon'},field);
  }
  for(const changes of [{MOONPAY_COMMERCE_ENABLED:'false'},{MOONPAY_COMMERCE_PLATFORM_APPROVED:'yes'},{MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED:'false'},{MOONPAY_COMMERCE_API_SECRET:'contains whitespace'},{MOONPAY_COMMERCE_API_KEY:'short'}]) {
    assert.equal(publicPaymentGateways({},{...approved,...changes},now,enabledGateways).gateways.moonpay_commerce.status,'coming_soon');
  }
  assert.equal(publicPaymentGateways({},approved,now,enabledGateways).gateways.moonpay_commerce.status,'available');
});

test('pending, missing and unexpected North and EBT statuses fail closed',()=>{
  for(const input of [null,{}, {card:'coming_soon',ebt:'coming_soon'},{card:'connected',ebt:'approved'}]) {
    const result=publicPaymentGateways(input,{},now,enabledGateways);
    assert.equal(result.gateways.north_payments.status,'coming_soon');
    assert.equal(result.ebt.status,'coming_soon');
  }
});

test('missing, disabled and non-boolean gateway switches never advertise availability',()=>{
  for(const configuration of [{},{gateways:[]},...['false',1,false,null].map(enabled=>({gateways:enabledGateways.gateways.map(g=>({...g,enabled}))}))]) {
    const result=publicPaymentGateways({card:'available',ebt:'available'},approved,now,configuration);
    for(const provider of ['paypal','north_payments','moonpay_commerce'])assert.equal(result.gateways[provider].status,'coming_soon',provider);
    assert.equal(result.gateways.moonpay_commerce.merchant_setup,false);
    assert.equal(result.gateways.solana_pay.status,'coming_soon');
    assert.equal(Object.hasOwn(result.gateways,'non_integrated_terminal'),false);
  }
});

test('retired external terminal is absent even when a stale caller reports it enabled',()=>{
 const result=publicPaymentGateways({card:'available'},approved,now,enabledGateways);
 assert.equal(Object.hasOwn(result.gateways,'non_integrated_terminal'),false);
 assert.equal(result.gateways.paypal.status,'available');
});

test('anonymous status route reads current settings on every request and never caches or mutates accounts',async()=>{
  const original=northStore.query;let card='coming_soon',reads=0,gatewayReads=0,gatewayEnabled=1;
  northStore.query=async sql=>{
    if(sql==='SELECT provider,enabled,version FROM card_gateway_availability'){
      gatewayReads++;
      return [[{provider:'north',enabled:gatewayEnabled,version:1},{provider:'paypal',enabled:gatewayEnabled,version:1},{provider:'moonpay_commerce',enabled:gatewayEnabled,version:1}]];
    }
    assert.match(sql,/^SELECT .*FROM payment_availability_settings/);
    reads++;
    return [[{card_status:card,ebt_status:'available',version:3}]];
  };
  const app=express();app.use(availabilityRoutes);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  try {
    const url=`http://127.0.0.1:${server.address().port}/api/public/payment-gateways`;
    const first=await fetch(url);
    assert.equal(first.status,200);assert.equal(first.headers.get('cache-control'),'no-store');
    assert.equal((await first.json()).gateways.north_payments.status,'coming_soon');
    card='available';
    const second=await(await fetch(url)).json();
    assert.equal(second.gateways.north_payments.status,'setup_required');
    assert.equal(second.ebt.status,'setup_required');
    assert.equal(second.gateways.moonpay_commerce.merchant_setup,true);
    gatewayEnabled=0;
    const third=await(await fetch(url)).json();
    assert.equal(third.gateways.north_payments.status,'coming_soon');
    assert.equal(third.gateways.paypal.status,'coming_soon');
    assert.deepEqual(third.gateways.moonpay_commerce,{merchant_setup:false,status:'coming_soon'});
    assert.equal(reads,3);assert.equal(gatewayReads,3);
  } finally {northStore.query=original;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
