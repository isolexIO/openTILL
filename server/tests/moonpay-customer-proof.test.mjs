import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import nacl from 'tweetnacl';
import bcrypt from 'bcryptjs';
import express from 'express';
import {createCustomerRampProofs} from '../moonpay-customer-proof.js';
import {createCustomerAuthRouter} from '../customer-auth-routes.js';

const customer={id:'customer-1',email:'customer@example.test'};
const key=Keypair.generate(),wallet=key.publicKey.toBase58();
const issueBody={action:'wallet_ramp_challenge',customer_id:customer.id,pin:'123456',wallet_address:wallet,direction:'sell',asset:'USDC'};
const signature=c=>Array.from(nacl.sign.detached(new TextEncoder().encode(c.message),key.secretKey));
const claim=c=>({action:'wallet_ramp_prepare',customer_id:customer.id,pin:'123456',nonce:c.nonce,signature:signature(c)});

test('customer ramp proof binds customer, asset, direction and exact wallet and is single-use',()=>{
 const store=createCustomerRampProofs(),c=store.issue(customer,issueBody);
 assert.match(c.message,/does not authorize a payment or transfer/);
 assert.throws(()=>store.consume({id:'customer-2'},claim(c)),e=>e.status===401);
 assert.deepEqual(store.consume(customer,claim(c)),{walletAddress:wallet,direction:'sell',asset:'USDC'});
 assert.throws(()=>store.consume(customer,claim(c)),e=>e.status===401);
});
test('customer proof rejects expiry, changed messages, extra inputs and demo or disabled accounts',()=>{
 let time=Date.now();const store=createCustomerRampProofs({now:()=>time});
 let c=store.issue(customer,issueBody);time+=300001;
 assert.throws(()=>store.consume(customer,claim(c)),e=>e.status===401);
 c=store.issue(customer,issueBody);
 const altered={...c,message:c.message.replace('USDC','SOL')};
 assert.throws(()=>store.consume(customer,claim(altered)),e=>e.status===401);
 assert.throws(()=>store.consume(customer,claim(c)),e=>e.status===401);
 assert.throws(()=>store.issue(customer,{...issueBody,return_url:'https://example.test'}),e=>e.status===400);
 assert.throws(()=>store.issue(customer,{...issueBody,wallet_address:'bad'}),e=>e.status===400);
 for(const extra of [{is_demo:true},{demo_session:true},{demo_session_id:'demo'},{status:'disabled'}]) assert.throws(()=>store.issue({...customer,...extra},issueBody),e=>e.status===403);
});
test('customer proof store is bounded and a fresh request revokes the previous proof',()=>{
 const store=createCustomerRampProofs({limit:1}),first=store.issue(customer,issueBody),second=store.issue(customer,issueBody);
 assert.throws(()=>store.consume(customer,claim(first)),e=>e.status===401);
 assert.throws(()=>store.issue({id:'other'},issueBody),e=>e.status===429);
 assert.equal(store.consume(customer,claim(second)).walletAddress,wallet);
});

async function fixture(t,{sessionFlags={}}={}) {
 const auth={identifier_hash:'hash',customer_id:customer.id,pin_hash:await bcrypt.hash('123456',4),failures:0,locked_until:0};
 const calls=[];let held=false;
 const conn={
  async beginTransaction(){held=true;},async commit(){held=false;},async rollback(){held=false;},release(){held=false;},
  async query(sql,args){
   if(sql.startsWith('SELECT * FROM customer_portal_auth'))return [[args[0]===customer.id?{...auth}:undefined].filter(Boolean)];
   if(sql.startsWith('UPDATE customer_portal_auth SET failures=0')){auth.failures=0;auth.locked_until=0;return [{}];}
   if(sql.startsWith('UPDATE customer_portal_auth SET failures=?')){auth.failures=args[0];auth.locked_until=args[1];return [{}];}
   if(sql.startsWith("SELECT id,record_json FROM entity_records WHERE entity_name='Customer'"))return [[{id:customer.id,record_json:JSON.stringify(customer)}]];
   throw new Error('Unexpected query in customer ramp test');
  },
 };
 const app=express();app.use(express.json());app.use((req,res,next)=>{Object.assign(req,sessionFlags);next();});
 app.use(createCustomerAuthRouter({pool:{getConnection:async()=>conn},prepareCustomerRamp:async(req,address)=>{assert.equal(held,false,'provider request cannot hold customer PIN row lock');calls.push({body:req.body,address});return {success:true,provider:'moonpay_ramps',wallet_address:address};}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 const post=async body=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/manageCustomerPortal`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
 return {post,calls,auth};
}
test('customer route requires the PIN for challenge and prepare; only a verified selection reaches MoonPay',async t=>{
 const f=await fixture(t);
 assert.equal((await f.post({...issueBody,pin:'000000'})).status,401);
 const issued=await f.post(issueBody);assert.equal(issued.status,200);
 assert.equal((await f.post({...claim(issued.body),pin:'000000'})).status,401);assert.equal(f.calls.length,0);
 const result=await f.post(claim(issued.body));assert.equal(result.status,200);
 assert.deepEqual(f.calls,[{body:{direction:'sell',asset:'USDC'},address:wallet}]);
 assert.equal((await f.post(claim(issued.body))).status,401);assert.equal(f.calls.length,1);
});
test('customer PIN lockout persists for ramp attempts and preview/impersonation remains forbidden',async t=>{
 const f=await fixture(t);
 for(let i=0;i<5;i++)assert.equal((await f.post({...issueBody,pin:'000000'})).status,401);
 assert.equal((await f.post(issueBody)).status,429);assert.equal(f.auth.failures,5);assert.equal(f.calls.length,0);
 for(const flags of [{merchantPreview:{}},{demoSession:{}},{user:{is_impersonating:true}}]){
  const blocked=await fixture(t,{sessionFlags:flags});assert.equal((await blocked.post(issueBody)).status,403);assert.equal(blocked.calls.length,0);
 }
});
