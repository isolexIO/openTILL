import test from 'node:test';
import assert from 'node:assert/strict';
import {allocate,eligibleMerchant,hostname,lastNode,merchantCard,requireFlockUser,validateRate} from '../flock-store.js';

const req=role=>({user:{status:'active',role,profile:{}}});
const denied=fn=>assert.throws(fn, e=>e.status===403);

test('Flock does not turn operators, station logins or ordinary admins into network managers',()=>{
  for(const role of ['customer','merchant_admin','builder','dealer_admin','admin','ambassador','staff','validator']){
    denied(()=>requireFlockUser({...req(role),walletAuth:'linked'},true));
  }
  for(const role of ['root_admin','super_admin']){
    requireFlockUser(req(role),true);
    for(const flag of ['merchantPreview','demoSession','merchantContext','actor']) denied(()=>requireFlockUser({...req(role),[flag]:true},true));
  }
  denied(()=>requireFlockUser(req('customer')));
  requireFlockUser({...req('customer'),walletAuth:'linked'});
  for(const prop of ['is_demo','demo_session','demo_session_id']){
    const demo=req('merchant_owner');
    demo.user.profile=JSON.stringify({[prop]:true});
    denied(()=>requireFlockUser(demo));
  }
  denied(()=>requireFlockUser({user:{status:'suspended',role:'ambassador'}}));
});

test('only publicly displayable merchant names reach the hosting challenge',()=>{
  const m={id:'shop',business_name:'Bakery',display_name:'Breads',status:'active',owner:'private',settings:{},processor_id:'private'};
  assert.deepEqual(merchantCard(m),{id:'shop',business_name:'Bakery',display_name:'Breads'});
  for(const extra of [{is_demo:true},{is_deleted:true},{status:'inactive'},{demo_session:true}]) assert.ok(!eligibleMerchant({...m,...extra}));
});

test('least-loaded allocation uses only healthy approved nodes, deterministic ties, no overbooking',()=>{
  const host=(id,merchant_count,status='active',healthy=true)=>({id,merchant_count,status,healthy});
  const nodes=[host(2,99),host(3,97),host(4,0,'pending'),host(5,0,'paused'),host(6,0,'active',false)];
  assert.deepEqual(allocate(nodes,['a','b','c','d','e'].map(id=>({id}))),[['a',3],['b',3],['c',2],['d',3]]);
  assert.equal(hostname(2),'node2.opentill.io');
  assert.equal(hostname(lastNode),'node20.opentill.io');
});

test('review-only rates reject coercion, negative amounts and silent rounding',()=>{
  for(const rate_duc of [0,'10',1e9,-1,true,NaN,null,0.00001,Infinity])assert.throws(()=>validateRate({enabled:true,rate_duc}));
  assert.equal(validateRate({enabled:false,rate_duc:0}),'0.0000');
  assert.equal(validateRate({enabled:true,rate_duc:10.0002}),'10.0002');
});
