import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import pool from '../db.js';
import {northSessionOperation,northSessionMiddleware} from '../north-session-policy.js';
const request=(path,body={},mode='full')=>({method:'POST',path,body:{merchant_id:'m1',...body},merchantPreview:true,actor:{id:'root',role:'super_admin'},merchantContext:{merchant_id:'m1',mode,session_id:'session',is_demo:false},ip:'127.0.0.1'});
test('North sessions permit only scoped reads and internal onboarding requests',()=>{
 for(const path of ['/functions/getNorthPaymentStatus','/functions/getNorthChannels','/functions/getNorthPaymentReport'])assert.equal(northSessionOperation(request(path,{},'read_only')).denied,undefined);
 assert.equal(northSessionOperation(request('/functions/manageNorthRecurring',{action:'list'})).denied,undefined);
 assert.equal(northSessionOperation(request('/functions/requestNorthOnboarding')).setup,true);
 assert.equal(northSessionOperation(request('/functions/requestNorthOnboarding',{},'read_only')).denied,true);
 for(const path of ['/functions/saveNorthMerchantConfig','/functions/saveNorthChannels','/functions/startNorthTerminalPayment','/functions/createWalletCheckoutSession','/functions/createNorthInvoice','/functions/sendNorthInvoice','/functions/createBuilderStripeConnect'])assert.equal(northSessionOperation(request(path)),null,path+' must stay with the existing authorization guard');
 assert.equal(northSessionOperation(request('/functions/manageNorthRecurring',{action:'cancel'})),null);
 for(const target of ['m2','platform','all',''])assert.equal(northSessionOperation(request('/functions/getNorthPaymentReport',{merchant_id:target})).denied,true);
 const forged=request('/functions/getNorthChannels');forged.actor.role='merchant_owner';assert.equal(northSessionOperation(forged).denied,true);
 const demo=request('/functions/requestNorthOnboarding');demo.merchantContext.is_demo=true;assert.equal(northSessionOperation(demo).denied,true);
});
test('North session authorization is granted only after an audit succeeds',async()=>{
 let writes=0,nextError;const req=request('/functions/requestNorthOnboarding'),res=new EventEmitter();res.statusCode=200;res.status=()=>res;res.json=()=>{};
 await northSessionMiddleware({query:async(sql,v)=>{writes++;assert.equal(v[0],'root');assert.equal(v[3],'m1');assert.ok(v[5].includes('session'));}})(req,res,e=>{nextError=e;});
 assert.equal(nextError,undefined);assert.equal(req.northMerchantSessionAuthorized,true);assert.equal(writes,1);res.emit('finish');await new Promise(r=>setImmediate(r));assert.equal(writes,2);
 const denied=request('/functions/getNorthChannels');await northSessionMiddleware({query:async()=>{throw Error('Audit unavailable');}})(denied,res,e=>{nextError=e;});assert.equal(nextError.message,'Audit unavailable');assert.equal(denied.northMerchantSessionAuthorized,undefined);await pool.end();
});
