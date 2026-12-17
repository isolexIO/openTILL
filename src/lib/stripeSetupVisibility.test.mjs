import test from 'node:test';
import assert from 'node:assert/strict';
import {stripeSetupVisible,stripeSetupControls} from './stripeSetupVisibility.js';

test('Stripe setup is visible for an enabled active non-demo merchant, including incomplete country setup',()=>{
  const merchant={id:'merchant',status:'active',country:'CA'};
  assert.equal(stripeSetupVisible(merchant,true),true);
  for(const enabled of [false,undefined,'true'])assert.equal(stripeSetupVisible(merchant,enabled),false);
  for(const record of [null,{...merchant,status:'pending'},{...merchant,is_demo:true},{...merchant,demo_session_id:'test'}])assert.equal(stripeSetupVisible(record,true),false);
  for(const country of ['',undefined,'invalid'])assert.equal(stripeSetupVisible({...merchant,country},true),true);
  for(const country of ['US','USA','United States'])assert.equal(stripeSetupVisible({...merchant,country},true),true);
});

test('business address country aliases use the same policy as the server',()=>{
  assert.equal(stripeSetupVisible({status:'active',business_country:'United Kingdom'},true),true);
  assert.equal(stripeSetupVisible({status:'active',address:{country:'US'}},true),true);
  assert.equal(stripeSetupVisible({status:'active',settings:{country:'AU'}},true),true);
});

test('setup controls need owner authority and provider setup; routing needs payment readiness without a Chip',()=>{
 const ready={eligible:true,enabled:true,configured:true,can_manage:true,connected:true,location_id:'tml_Test',ready:true};
 assert.deepEqual(stripeSetupControls(ready),{canConnect:true,canRegister:true,canRoute:true});
 for(const key of ['eligible','enabled','configured','can_manage'])assert.deepEqual(stripeSetupControls({...ready,[key]:false}),{canConnect:false,canRegister:false,canRoute:false});
 assert.equal(stripeSetupControls({...ready,chip_active:false}).canRoute,true);
 for(const key of ['ready','connected'])assert.equal(stripeSetupControls({...ready,[key]:false}).canRoute,false);
 assert.equal(stripeSetupControls({...ready,location_id:null}).canRegister,false);
 assert.equal(stripeSetupControls({...ready,connected:false}).canRegister,false);
 assert.deepEqual(stripeSetupControls(null),{canConnect:false,canRegister:false,canRoute:false});
});
