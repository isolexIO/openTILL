import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import pool from '../db.js';
import {createStationUnlockRouter} from '../staff-pin-routes.js';
import posPINRouter from '../stripe-pos-pin-routes.js';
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
// Dispatch through Express without a listening socket or production database.
function dispatch(router, req, name = 'unlockPOSStation') {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200, headers: {},
      status(code) {this.statusCode = code; return this;},
      set(key, value) {this.headers[key.toLowerCase()] = value; return this;},
      json(body) {resolve({status: this.statusCode, body, headers: this.headers});},
    };
    router.handle({method: 'POST', url: '/api/functions/' + name, headers: {}, ip: 'unit', ...req}, response,
      error => error ? reject(error) : resolve({status: 404}));
  });
}

const testPIN = '374829';
const encodedPIN = await bcrypt.hash(testPIN, 4);
function stationFixture() {
  const f = fixture();
  const employee = {...f.employee, pin_hash: encodedPIN, full_name: 'Desk operator', email: 'private@example.invalid'};
  f.add('Employee', employee);
  const audits = [], queries = [];
  const db = {...f.options.db, async query(sql, args) {
    queries.push(sql);
    if (sql.startsWith('INSERT INTO audit_logs')) {audits.push(args); return [{}];}
    const entity = sql.match(/WHERE entity_name='(Station|Employee)'/)?.[1];
    if (entity) {
      assert.match(sql, /JSON_EXTRACT\(record_json,'\$\.merchant_id'\)\)=\?/);
      const rows = [...f.records.entries()].filter(([key, record]) =>
        key.startsWith(entity + ':') && record.merchant_id === args[0] &&
        (entity === 'Employee' || record.id === args[1] || record.station_id === args[2]));
      return [rows.map(([, record]) => ({id: record.id, record_json: JSON.stringify(record)}))];
    }
    return f.options.db.query(sql, args);
  }};
  db.getConnection = async () => db;
  const router = createStationUnlockRouter(db);
  const body = {merchant_id: 'm1', station_id: 'front', pin: testPIN};
  const unlock = (patch = {}, context = {}) => dispatch(router, {...f.req, ...context, body: {...body, ...patch}});
  const revoke = proof => dispatch(router, {...f.req, body: {staff_proof: proof}}, 'revokeStripeStaffProof');
  const verify = proof => requireStripeStaffProof({...f.req, body: {staff_proof: proof}}, {...f.options, db, now: Date.now()});
  return {...f, body, unlock, revoke, verify, db, employee, audits, queries};
}

test('production POS router mounts authenticated station unlock and revoke without restoring PIN login', () => isolated(async () => {
  const f = stationFixture(), original = {query: pool.query, getConnection: pool.getConnection};
  try {
    pool.query = f.db.query;
    pool.getConnection = f.db.getConnection;
    for (const name of ['unlockPOSStation', 'revokeStripeStaffProof']) {
      const response = await dispatch(posPINRouter, {body: f.body}, name);
      assert.equal(response.status, 401);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal((await dispatch(posPINRouter, {body: f.body}, 'authenticatePinUser')).status, 404);
    assert.equal(f.queries.length, 0);
    const wrong = await dispatch(posPINRouter, {...f.req, body: {...f.body, pin: '000000'}});
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.stripe_staff_proof, undefined);
    assert.equal([...f.records.keys()].some(key => key.startsWith('StripeStaffSession:')), false);
    const good = await dispatch(posPINRouter, {...f.req, body: f.body});
    assert.equal(good.status, 200);
    assert.equal(good.headers['cache-control'], 'no-store');
    assert.deepEqual(Object.keys(good.body).sort(), ['stripe_staff_proof','success','user']);
    assert.deepEqual(good.body.user, {id:'e1', merchant_id:'m1', role:'cashier', full_name:'Desk operator', permissions:['process_orders']});
    assert.equal(f.audits.length, 1);
    for (const value of [testPIN, encodedPIN, f.employee.email, good.body.stripe_staff_proof]) {
      assert.ok(!JSON.stringify([f.audits, good.body.user]).includes(value));
    }
    await f.verify(good.body.stripe_staff_proof);
    const revoke = await dispatch(posPINRouter, {...f.req, body:{staff_proof: good.body.stripe_staff_proof}}, 'revokeStripeStaffProof');
    assert.equal(revoke.status, 200);
    await assert.rejects(f.verify(good.body.stripe_staff_proof), {status:403});
  } finally {Object.assign(pool, original);}
}));

test('station unlock rejects platform roles, preview, demo, unrelated tenants and malformed requests before staff lookup', () => isolated(async () => {
  const f = stationFixture();
  for (const role of ['admin', 'super_admin', 'root_admin', 'staff', 'cashier', 'customer', 'ambassador']) {
    assert.equal((await f.unlock({}, {user:{...f.req.user, role}})).status, 403);
  }
  for (const context of [{actor:{}}, {merchantPreview:true}, {merchantContext:{}}, {demoSession:true},
    {user:{...f.req.user, is_impersonating:true}}, {user:{...f.req.user, status:'disabled'}},
    {user:{...f.req.user, profile:{merchant_id:'m2'}}}, {user:{...f.req.user, profile:{merchant_id:'m1', is_demo:true}}}]) {
    assert.equal((await f.unlock({},context)).status, 403);
  }
  assert.equal((await f.unlock({merchant_id:'m2'})).status, 403);
  for (const input of [{pin:123456}, {pin:'1234'}, {pin:'abcdef'}, {station_id:undefined}, {station_id:''}, {session_token:'unsupported'}]) {
    assert.equal((await f.unlock(input)).status, 400);
  }
  assert.equal(f.queries.length, 0);
}));

test('only active, uniquely matched, tenant-owned registered stations permit a PIN check', () => isolated(async () => {
  for (const patch of [{is_active:false}, {is_active:undefined}, {merchant_id:'m2'}, {id:'duplicate'}]) {
    const f = stationFixture();
    f.add('Station', {...f.records.get('Station:station-record'), ...patch});
    assert.equal((await f.unlock()).status, 403);
    assert.ok(!f.queries.some(sql => sql.includes("entity_name='Employee'")));
  }
  for (const patch of [{status:'disabled'}, {is_demo:true}, {demo_session_id:'demo'}]) {
    const f = stationFixture();
    f.add('Merchant', {...f.records.get('Merchant:m1'), ...patch});
    assert.equal((await f.unlock()).status, 403);
    assert.equal(f.audits.length, 0);
  }
}));

test('disabled, ambiguous, out-of-tenant, unlinked and non-cashier staff cannot unlock the terminal', () => isolated(async () => {
  for (const patch of [{is_active:false}, {merchant_id:'m2'}, {role:'viewer'}, {role:'manager',permissions:[]},
    {user_id:'suspended'}, {user_id:'another-tenant'}, {id:'duplicate'}]) {
    const f = stationFixture();
    f.add('User',{id:'suspended',status:'suspended',profile:{merchant_id:'m1'}});
    f.add('User',{id:'another-tenant',status:'active',profile:{merchant_id:'m2'}});
    f.add('Employee',{...f.employee, ...patch});
    const result = await f.unlock();
    assert.equal(result.status,401);
    assert.equal(result.body.stripe_staff_proof, undefined);
    assert.equal(f.audits.length, 0);
    assert.ok(!f.queries.some(sql => sql.startsWith('INSERT INTO entity_records')));
  }
}));

test('only the newest unlock proof can be used, including after switching between station slug and canonical ID', () => isolated(async () => {
  const f = stationFixture();
  const first = (await f.unlock()).body.stripe_staff_proof;
  const next = (await f.unlock({station_id:'station-record'})).body.stripe_staff_proof;
  await assert.rejects(f.verify(first), {status:403});
  await f.revoke(first);
  assert.equal((await f.verify(next)).employeeId,'e1');
  await f.revoke(next);
  await assert.rejects(f.verify(next), {status:403});
  for (const role of ['merchant_admin', 'merchant_manager']) {
    const response = await f.unlock({}, {user:{...f.req.user,role,profile:JSON.stringify(f.req.user.profile)}});
    assert.equal(response.status,200);
  }
}));

test('failed PINs are throttled across IP changes and station switches, with no proof or success audit', () => isolated(async () => {
  const f = stationFixture();
  f.add('Station',{id:'back',merchant_id:'m1',is_active:true});
  for (let i=0; i<5; i++) assert.equal((await f.unlock({pin:'000000'}, {ip:'test-ip-'+i})).status,401);
  const limited = await f.unlock({station_id:'back'});
  assert.equal(limited.status,429);
  assert.equal(limited.body.stripe_staff_proof,undefined);
  assert.equal(f.audits.length,0);
}));

test('authorization fails closed on storage errors without disclosing attempted records', () => isolated(async () => {
  const f = stationFixture();
  f.db.query = async () => {throw new Error('Database error with sensitive record ' + encodedPIN);};
  const result = await f.unlock();
  assert.equal(result.status,503);
  assert.equal(result.body.stripe_staff_proof,undefined);
  assert.ok(!result.body.error.includes(encodedPIN));
}));
