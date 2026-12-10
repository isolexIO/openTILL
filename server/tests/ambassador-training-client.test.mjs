import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {trainingRequest,trainingToken} from '../../src/lib/ambassadorTrainingClient.js';
const originalFetch=globalThis.fetch,originalStorage=globalThis.localStorage;
afterEach(()=>{globalThis.fetch=originalFetch;if(originalStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=originalStorage;});
const storage=values=>{globalThis.localStorage={getItem:key=>values[key]||null};};
test('ambassador-only sessions use their existing token, with no credentials in a URL',async()=>{
 storage({dealerToken:'fixture-ambassador'});let called=0;
 globalThis.fetch=async(url,options)=>{called++;assert.equal(url,'/api/ambassador-training/modules/module%2Fone');assert.equal(options.headers.Authorization,'Bearer fixture-ambassador');assert.equal(options.cache,'no-store');assert.equal(options.method,'POST');return {ok:true,json:async()=>({success:true})};};
 await trainingRequest('module/one',{version:1},'fixture-ambassador');assert.equal(called,1);
});
test('changing account before submission prevents a stale page from recording progress for the new account',async()=>{
 storage({opentill_access_token:'new-account',dealerToken:'old-account'});let called=false;
 globalThis.fetch=async()=>{called=true;throw Error('Must not call');};
 await assert.rejects(trainingRequest('first',{version:1},'old-account'),error=>error.code==='TRAINING_SESSION_CHANGED');
 assert.equal(called,false);
});
test('anonymous preview and unavailable storage never submit progress',async()=>{
 storage({});let called=false;globalThis.fetch=async()=>{called=true;};
 await assert.rejects(trainingRequest(),error=>error.status===401);assert.equal(called,false);
 globalThis.localStorage={getItem:()=>{throw Error('Storage denied');}};
 assert.equal(trainingToken(),null);await assert.rejects(trainingRequest(),error=>error.status===401);
});
test('a rejected server save cannot be mistaken for a completed module',async()=>{
 storage({opentill_access_token:'fixture'});globalThis.fetch=async()=>({ok:false,status:409,json:async()=>({error:'Course version changed'})});
 await assert.rejects(trainingRequest('first',{version:0}),error=>error.status===409&&error.message==='Course version changed');
});
