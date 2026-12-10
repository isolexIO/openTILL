import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import pool from '../db.js';
import pinRouter from '../staff-pin-routes.js';
import {issueStripeStaffProof,requireStripeStaffProof,revokeStripeStaffProof,STRIPE_STAFF_TTL_SECONDS} from '../stripe-staff-proof.js';
const now=Date.parse('2026-12-03T12:00:00Z');
after(()=>pool.end());
function fixture(){
 const records=new Map(),employee={id:'e1',merchant_id:'m1',is_active:true,role:'cashier',permissions:['process_orders'],pin_hash:'bcrypt-test-fixture-not-an-actual-pin',pin_version:1};
 const add=(kind,row)=>records.set(kind+':'+row.id,structuredClone(row));
 add('Merchant',{id:'m1',status:'active'});add('Employee',employee);add('Station',{id:'station-record',station_id:'front',merchant_id:'m1',is_active:true});
 const db={getConnection:async()=>db,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},query:async(sql,v)=>{
  if(sql.includes('FROM users')){const user=records.get('User:'+v[0]);return [user?[structuredClone(user)]:[]];}
  if(sql.startsWith('SELECT'))return [[...records.entries()].filter(([key,row])=>key.startsWith(v[0]+':')&&(!v[1]||row.id===v[1])).map(([,row])=>({id:row.id,record_json:structuredClone(row)}))];
  if(sql.startsWith('INSERT INTO entity_records')){add(v[0],JSON.parse(v[2]));return [{}];}
  if(sql.startsWith('UPDATE entity_records')){add(v[1],JSON.parse(v[0]));return [{}];}
  throw Error('Unexpected mutation');
 }};
 const req={user:{id:'owner',status:'active',role:'merchant_owner',profile:{merchant_id:'m1'}},body:{}};
 const options={merchantId:'m1',stationId:'front',employee,db,now};
 return {req,options,employee,records,add};
}
const secret='stripe-staff-proof-unit-test-secret-32-bytes';
async function isolated(work){const before=process.env.JWT_SECRET;process.env.JWT_SECRET=secret;try{await work();}finally{if(before===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=before;}}

test('cashier proof binds signed actor, merchant, canonical station and existing active employee without exposing PIN hash',()=>isolated(async()=>{
 const f=fixture(),proof=await issueStripeStaffProof(f.req,f.options);
 const claims=jwt.decode(proof);assert.equal(claims.sub,'owner');assert.equal(claims.mid,'m1');assert.equal(claims.station,'station-record');assert.equal(claims.exp-claims.iat,STRIPE_STAFF_TTL_SECONDS);
 assert.ok(!JSON.stringify(claims).includes(f.employee.pin_hash));
 assert.deepEqual(await requireStripeStaffProof({...f.req,body:{staff_proof:proof}},f.options),{employeeId:'e1',stationId:'station-record',role:'cashier',permissions:['process_orders'],canApplyDiscounts:false,canOpenItems:false});
 assert.equal([...f.records.keys()].filter(key=>key.startsWith('StripeStaffSession:')).length,1);
}));
test('forged, expired, wrong-user, cross-merchant and cross-station proofs cannot authorize payment',()=>isolated(async()=>{
 const f=fixture(),proof=await issueStripeStaffProof(f.req,f.options),req={...f.req,body:{staff_proof:proof}};
 const claims=jwt.decode(proof),forged=jwt.sign({...claims,station:'other'},'different-test-secret');
 await assert.rejects(requireStripeStaffProof({...req,body:{staff_proof:forged}},f.options),{status:403});
 await assert.rejects(requireStripeStaffProof({...req,body:{}},f.options),{status:403});
 await assert.rejects(requireStripeStaffProof(req,{...f.options,now:now+STRIPE_STAFF_TTL_SECONDS*1000}),{status:403});
 await assert.rejects(requireStripeStaffProof({...req,user:{...req.user,id:'different-owner'}},f.options),{status:403});
 await assert.rejects(requireStripeStaffProof(req,{...f.options,merchantId:'other'}),{status:403});
 f.add('Station',{id:'other-station',merchant_id:'m1',is_active:true});
 await assert.rejects(requireStripeStaffProof(req,{...f.options,stationId:'other-station'}),{status:403});
}));
test('locking revokes server proof; a later PIN unlock rotates the nonce and cannot be revoked by an older proof',()=>isolated(async()=>{
 const f=fixture(),old=await issueStripeStaffProof(f.req,f.options),req=proof=>({...f.req,body:{staff_proof:proof}});
 await revokeStripeStaffProof(req(old),f.options);await assert.rejects(requireStripeStaffProof(req(old),f.options),{status:403});
 const fresh=await issueStripeStaffProof(f.req,f.options);await revokeStripeStaffProof(req(old),f.options);
 await requireStripeStaffProof(req(fresh),f.options);
 const newer=await issueStripeStaffProof(f.req,f.options);await assert.rejects(requireStripeStaffProof(req(fresh),f.options),{status:403});await requireStripeStaffProof(req(newer),f.options);
}));
test('employee deactivation, role or PIN changes and station/merchant suspension revoke authorization immediately',()=>isolated(async()=>{
 for(const [kind,id,patch] of [['Employee','e1',{is_active:false}],['Employee','e1',{role:'viewer'}],['Employee','e1',{pin_hash:'changed'}],['Employee','e1',{pin_version:2}],['Station','station-record',{is_active:false}],['Merchant','m1',{status:'suspended'}]]){
  const f=fixture(),proof=await issueStripeStaffProof(f.req,f.options);f.add(kind,{...f.records.get(kind+':'+id),...patch});
  await assert.rejects(requireStripeStaffProof({...f.req,body:{staff_proof:proof}},f.options),{status:403});
 }
}));
test('proof never elevates cashier-only bearer, preview, demo, inactive or foreign merchant account',()=>isolated(async()=>{
 for(const patch of [{user:{id:'staff',status:'active',role:'cashier',profile:{merchant_id:'m1'}}},{merchantPreview:true},{merchantContext:{}},{demoSession:true},{user:{id:'owner',status:'disabled',role:'merchant_owner'}},{user:{id:'owner',status:'active',role:'merchant_owner',profile:{merchant_id:'other'}}}]){
  const f=fixture();await assert.rejects(issueStripeStaffProof({...f.req,...patch},f.options));assert.equal([...f.records.keys()].some(key=>key.startsWith('StripeStaffSession:')),false);
 }
 const f=fixture();for(const role of ['kitchen','delivery','viewer'])assert.equal(await issueStripeStaffProof(f.req,{...f.options,employee:{...f.employee,role}}),null);
}));
test('cashier permissions and linked user status remain authoritative on every payment',()=>isolated(async()=>{
 const f=fixture();
 for(const role of ['cashier','manager'])assert.equal(await issueStripeStaffProof(f.req,{...f.options,employee:{...f.employee,role,permissions:[]}}),null);
 const employee={...f.employee,user_id:'staff-user',permissions:['process_orders','apply_discounts']};
 f.add('Employee',employee);f.add('User',{id:'staff-user',status:'active',profile:{merchant_id:'m1'}});
 const proof=await issueStripeStaffProof(f.req,{...f.options,employee}),req={...f.req,body:{staff_proof:proof}};
 const verified=await requireStripeStaffProof(req,f.options);assert.equal(verified.canApplyDiscounts,true);assert.equal(verified.canOpenItems,false);
 f.add('User',{id:'staff-user',status:'disabled',profile:{merchant_id:'m1'}});await assert.rejects(requireStripeStaffProof(req,f.options),{status:403});
 f.add('User',{id:'staff-user',status:'active',profile:{merchant_id:'other'}});await assert.rejects(requireStripeStaffProof(req,f.options),{status:403});
 f.add('User',{id:'staff-user',status:'active',profile:{merchant_id:'m1'}});f.add('Employee',{...employee,permissions:[]});await assert.rejects(requireStripeStaffProof(req,f.options),{status:403});
}));
test('PIN endpoint issues no proof until real bcrypt verification succeeds and keeps the secret out of responses and audits',()=>isolated(async()=>{
 const f=fixture(),pin='374829',employee={...f.employee,pin_hash:await bcrypt.hash(pin,4)};f.add('Employee',employee);
 const priorQuery=pool.query,priorConnection=pool.getConnection,audits=[];
 const db={...f.options.db,query:async(sql,v)=>{
  if(sql.includes('INSERT INTO audit_logs')){audits.push(v);return [{}];}
  if(sql.includes("entity_name='Employee'"))return [[{id:employee.id,record_json:employee}]];
  return f.options.db.query(sql,v);
 }};db.getConnection=async()=>db;pool.query=db.query;pool.getConnection=db.getConnection;
 const handler=pinRouter.stack.find(layer=>layer.route?.path==='/api/functions/authenticatePinUser').route.stack.at(-1).handle;
 async function call(pinValue){const req={...f.req,ip:'proof-unit-test',body:{merchant_id:'m1',station_id:'front',pin:pinValue}},response={statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};await handler(req,response,error=>{throw error;});return response;}
 try{
  const wrong=await call('000000');assert.equal(wrong.statusCode,401);assert.equal(wrong.body.stripe_staff_proof,undefined);assert.equal([...f.records.keys()].some(key=>key.startsWith('StripeStaffSession:')),false);
  const good=await call(pin);assert.equal(good.statusCode,200);assert.equal(typeof good.body.stripe_staff_proof,'string');assert.equal(good.body.session_token,null);assert.equal(good.body.user.pin_hash,undefined);
  await requireStripeStaffProof({...f.req,body:{staff_proof:good.body.stripe_staff_proof}},{...f.options,now:Date.now()});
  assert.ok(!JSON.stringify(audits).includes(pin));assert.ok(!JSON.stringify(audits).includes(employee.pin_hash));assert.ok(!JSON.stringify(good.body.user).includes(pin));
 }finally{pool.query=priorQuery;pool.getConnection=priorConnection;}
}));
