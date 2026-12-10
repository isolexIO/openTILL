import {assertDedicatedCurrencyChange} from '../merchant-currency-guard.js';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import {assertMerchantGatewaySettingsChange} from '../payment-gateway-settings.js';
import {effectiveStakingRecord} from '../staking-retirement.js';
test('generic merchant upserts preserve existing referral assignments and reject forged replacements',async()=>{
 const source=fs.readFileSync(new URL('../index.js',import.meta.url),'utf8'),start=source.indexOf('async function writeRecord('),end=source.indexOf("app.get('/api/health'",start);assert.ok(start>0&&end>start);
 let saved={id:'m1',ambassador_id:'a1',dealer_id:'a1',ambassador_assignment_version:3,north_referral_assignment:{north_agent_id:'22',provider_verified:false}},commits=0,rollbacks=0,locked=false;
 const db={beginTransaction:async()=>{},query:async(sql,v)=>{if(sql.startsWith('SELECT')){assert.ok(sql.includes('FOR UPDATE'));locked=true;return [[{record_json:JSON.stringify(saved)}]];}assert.ok(locked);saved=JSON.parse(v[2]);return [{}];},commit:async()=>{commits++;},rollback:async()=>{rollbacks++;},release:()=>{}};
 const context={pool:{getConnection:async()=>db},parseJson:x=>typeof x==='string'?JSON.parse(x):x||{},idFor:()=> 'm-new',assertMerchantGatewaySettingsChange,assertDedicatedCurrencyChange,effectiveStakingRecord};vm.createContext(context);vm.runInContext(source.slice(start,end),context);
 await context.writeRecord('Merchant',{id:'m1',business_name:'Updated'});assert.equal(saved.ambassador_id,'a1');assert.equal(saved.north_referral_assignment.north_agent_id,'22');assert.equal(commits,1);
 assert.equal(saved.duc_stake_required,false);assert.equal(saved.duc_stake_amount,0);
 for(const changed of [{ambassador_id:'other'},{dealer_id:null},{ambassador_assignment_version:0},{north_referral_assignment:{north_agent_id:'attacker',provider_verified:true}}])await assert.rejects(context.writeRecord('Merchant',{id:'m1',...changed}),e=>e.status===403);
 assert.equal(commits,1);assert.equal(rollbacks,4);assert.equal(saved.north_referral_assignment.north_agent_id,'22');assert.equal(saved.ambassador_assignment_version,3);
});
