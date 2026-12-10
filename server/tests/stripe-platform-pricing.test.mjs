import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createStripePlatformPricingResolver} from '../stripe-platform-pricing.js';

const publicationSnapshot=JSON.parse(fs.readFileSync(new URL('../config/stripe-platform-pricing.json',import.meta.url),'utf8'));
const snapshot={platform_account_id:'acct_SyntheticPlatform',source:'stripe_connect_pricing',checked_at:'2026-01-01T00:00:00Z',enabled:true,default_fee_percent:0.8,fixed_fee:null,scope:'default'};
const expected={configured:true,platform_fee_percent:0.8,source:'stripe_connect_pricing',verified_at:snapshot.checked_at,scope:'default',processing_rate_percent:null,processing_flat_fee:null,currency:null};

test('verified Dashboard snapshot is allowlisted and displayed only for its actual live platform',async()=>{
  const calls=[];
  const resolve=createStripePlatformPricingResolver({snapshot,env:()=>({STRIPE_SECRET_KEY:'sk_live_fixtureA'}),api:async(path,options)=>{calls.push({path,options});return {id:snapshot.platform_account_id,email:'private@example.test',settings:{private:'not returned'}};}});
  const result=await resolve();assert.deepEqual(result,expected);
  assert.equal(calls.length,1);assert.equal(calls[0].path,'account');assert.equal(calls[0].options.account,undefined);assert.equal(calls[0].options.method,undefined);
  assert.doesNotMatch(JSON.stringify(result),/acct_|sk_live_|private|accounts|custom/);
  result.platform_fee_percent=99;assert.deepEqual(await resolve(),expected);
});

test('platform identity is cached for five minutes and invalidated immediately when the runtime key changes',async()=>{
  let key='sk_live_fixtureA',now=0;const calls=[];
  const resolve=createStripePlatformPricingResolver({snapshot,env:()=>({STRIPE_SECRET_KEY:key}),clock:()=>now,api:async(path,{env})=>{calls.push(path);return {id:env.STRIPE_SECRET_KEY==='sk_live_fixtureA'?snapshot.platform_account_id:'acct_Unrelated'};}});
  assert.deepEqual(await resolve(),expected);now=299999;assert.deepEqual(await resolve(),expected);assert.equal(calls.length,1);
  now=300000;assert.deepEqual(await resolve(),expected);assert.equal(calls.length,2);
  key='sk_live_fixtureB';const wrong=await resolve();assert.equal(wrong.configured,false);assert.equal(wrong.platform_fee_percent,null);assert.equal(wrong.verified_at,null);assert.equal(calls.length,3);
  key='sk_live_fixtureA';assert.deepEqual(await resolve(),expected);assert.equal(calls.length,4);
});

test('test or missing credentials and invalid or disabled snapshots never request or display live pricing',async()=>{
  const api=async()=>{assert.fail('No provider call should occur');};
  for(const key of ['',undefined,'sk_test_fixture']){
    const resolve=createStripePlatformPricingResolver({snapshot,api,env:()=>({STRIPE_SECRET_KEY:key})});assert.equal((await resolve()).configured,false);
  }
  for(const patch of [{enabled:false},{platform_account_id:'invalid'},{source:'merchant_settings'},{scope:'custom'},{default_fee_percent:NaN},{default_fee_percent:-1},{default_fee_percent:101},{default_fee_percent:'0.8'},{fixed_fee:0.3},{checked_at:'unverified'}]){
    const resolve=createStripePlatformPricingResolver({api,env:()=>({STRIPE_SECRET_KEY:'sk_live_fixture'}),snapshot:{...snapshot,...patch}});
    const result=await resolve();assert.equal(result.configured,false);assert.equal(result.platform_fee_percent,null);
  }
});

test('expired identity checks fail closed on API errors without returning stale pricing or error details',async()=>{
  let now=0,fail=false,calls=0;
  const resolve=createStripePlatformPricingResolver({snapshot,env:()=>({STRIPE_SECRET_KEY:'sk_live_fixture'}),clock:()=>now,api:async()=>{calls++;if(fail)throw Error('private provider diagnostics');return {id:snapshot.platform_account_id};}});
  assert.deepEqual(await resolve(),expected);fail=true;now=300000;
  const failed=await resolve();assert.equal(failed.configured,false);assert.equal(failed.platform_fee_percent,null);assert.doesNotMatch(JSON.stringify(failed),/private/);
  now=300001;assert.equal((await resolve()).configured,false);assert.equal(calls,2);
  fail=false;now=600000;assert.deepEqual(await resolve(),expected);assert.equal(calls,3);
});

test('concurrent callers share one identity read and an in-flight old key cannot approve the new key',async()=>{
  let key='sk_live_fixtureA';const pending=new Map(),calls=[];
  const resolve=createStripePlatformPricingResolver({snapshot,env:()=>({STRIPE_SECRET_KEY:key}),api:async(path,{env})=>{calls.push(path);return new Promise(done=>pending.set(env.STRIPE_SECRET_KEY,done));}});
  const first=resolve(),same=resolve();assert.equal(calls.length,1);
  key='sk_live_fixtureB';const replacement=resolve();assert.equal(calls.length,2);
  pending.get('sk_live_fixtureA')({id:snapshot.platform_account_id});
  assert.equal((await first).configured,false);assert.equal((await same).configured,false);
  pending.get('sk_live_fixtureB')({id:snapshot.platform_account_id});assert.deepEqual(await replacement,expected);
  assert.deepEqual(await resolve(),expected);assert.equal(calls.length,2);
});

test('reviewed zero pricing remains explicit and caller mutation cannot change a verified snapshot',async()=>{
  const reviewed={...snapshot,default_fee_percent:0};
  const resolve=createStripePlatformPricingResolver({snapshot:reviewed,env:()=>({STRIPE_SECRET_KEY:'sk_live_fixture'}),api:async()=>({id:snapshot.platform_account_id})});
  reviewed.default_fee_percent=100;
  const result=await resolve();assert.equal(result.configured,true);assert.equal(result.platform_fee_percent,0);assert.equal(result.processing_rate_percent,null);assert.equal(result.processing_flat_fee,null);assert.equal(result.currency,null);
});

test('published defaults neither disclose an account nor enable platform pricing',async()=>{
  assert.equal(publicationSnapshot.enabled,false);assert.equal(publicationSnapshot.platform_account_id,null);assert.equal(publicationSnapshot.checked_at,null);assert.equal(publicationSnapshot.default_fee_percent,null);
  const resolve=createStripePlatformPricingResolver({env:()=>({STRIPE_SECRET_KEY:'sk_live_fixture'}),api:async()=>assert.fail('Disabled pricing must not access Stripe')});
  assert.equal((await resolve()).configured,false);
});
