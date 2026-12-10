import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {createCustomerAuthRouter} from '../customer-auth-routes.js';
import {authorizeAdActor} from '../ad-commerce-auth.js';
process.env.JWT_SECRET='isolated-ad-customer-session-test-secret-abcdefghijklmnopqrstuvwxyz';
async function fixture(){
  const auth={customer_id:'customer-a',identifier_hash:'fixture-hash',pin_hash:await bcrypt.hash('1357',4),failures:0,locked_until:0};
  const customer={id:'customer-a',name:'Customer',status:'active'};
  let commits=0,queries=0;
  const conn={beginTransaction:async()=>{},commit:async()=>{commits++;},rollback:async()=>{},release(){},query:async(sql,args)=>{
    queries++;
    if(sql.startsWith('SELECT * FROM customer_portal_auth'))return [args[0]===auth.customer_id?[auth]:[]];
    if(sql.includes("entity_name='Customer'"))return [[{id:customer.id,record_json:customer}]];
    if(sql.includes('SET failures=0')){auth.failures=0;auth.locked_until=0;return [{affectedRows:1}];}
    if(sql.includes('SET failures=?')){auth.failures=args[0];auth.locked_until=args[1];return [{affectedRows:1}];}
    throw Error('Unexpected test database operation');
  }};
  const router=createCustomerAuthRouter({pool:{getConnection:async()=>conn}});
  const handlers=router.stack.find(layer=>layer.route?.path==='/api/functions/manageCustomerPortal').route.stack.map(layer=>layer.handle);
  async function call(body,extra={}){
    const req={body,ip:'127.0.0.1',...extra},res={code:200,headers:{},status(code){this.code=code;return this;},set(key,value){this.headers[key]=value;return this;},json(value){this.body=value;return this;}};
    let allowed=false;await handlers[0](req,res,()=>{allowed=true;});
    if(allowed)await handlers[1](req,res,error=>{throw error;});
    return res;
  }
  return {auth,customer,call,commits:()=>commits,queries:()=>queries};
}
test('PIN advertising session is issued only after real PIN verification and has scoped customer authority',async()=>{
  const f=await fixture(),response=await f.call({action:'advertising_session',customer_id:'customer-a',pin:'1357'});
  assert.equal(response.code,200);assert.equal(response.body.success,true);assert.equal(f.commits(),1);
  const actor=authorizeAdActor({headers:{'x-ads-customer-session':response.body.ad_session}});
  assert.equal(actor.ownerKey,'customer:customer-a');assert.equal(actor.isAdmin,false);
  assert.match(response.headers['Cache-Control'],/no-store/);
  assert.doesNotMatch(JSON.stringify(response.body),/pin_hash|identifier_hash|1357/);
});
test('wrong PIN increments and commits lockout; unknown, locked and inactive customers never get sessions',async()=>{
  const f=await fixture();f.auth.failures=4;
  let response=await f.call({action:'advertising_session',customer_id:'customer-a',pin:'9999'});
  assert.equal(response.code,401);assert.equal(response.body.ad_session,undefined);assert.equal(f.auth.failures,5);assert.equal(f.commits(),1);
  response=await f.call({action:'advertising_session',customer_id:'customer-a',pin:'1357'});assert.equal(response.code,429);assert.equal(response.body.ad_session,undefined);
  response=await f.call({action:'advertising_session',customer_id:'other',pin:'1357'});assert.equal(response.code,401);
  f.auth.locked_until=0;f.customer.status='disabled';response=await f.call({action:'advertising_session',customer_id:'customer-a',pin:'1357'});assert.equal(response.code,403);assert.equal(response.body.ad_session,undefined);
});
test('preview session cannot request customer advertising authority',async()=>{
  const f=await fixture();const response=await f.call({action:'advertising_session',customer_id:'customer-a',pin:'1357'},{merchantPreview:{}});
  assert.equal(response.code,403);assert.equal(f.queries(),0);assert.equal(response.body.ad_session,undefined);
});
