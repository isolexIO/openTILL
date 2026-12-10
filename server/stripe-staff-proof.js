import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import {get,list,put,parse,fail,transaction} from './workflow-store.js';

export const STRIPE_STAFF_TTL_SECONDS=15*60;
const entity='StripeStaffSession',audience='opentill-stripe-pos',issuer='opentill-smpf';
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const secret=()=>{if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw fail(503,'Cashier authorization is unavailable');return process.env.JWT_SECRET;};
const permissions=employee=>Array.isArray(employee?.permissions)?employee.permissions:[];
const permitted=employee=>employee?.is_active===true&&(employee.role==='merchant_admin'||['manager','cashier'].includes(employee.role)&&permissions(employee).includes('process_orders'));
const version=employee=>digest(JSON.stringify([employee.pin_hash,employee.pin_version||0,employee.role,employee.permissions||[],employee.updated_date||null]));
function actor(req,merchantId){
 const profile=parse(req.user?.profile)||{};
 if(!req.user||req.user.status!=='active')throw fail(401,'Active merchant sign-in required');
 if(req.actor||req.merchantContext||req.merchantPreview||req.demoSession||req.user.is_impersonating||req.user.demo_session||profile.is_demo||profile.demo_session_id)throw fail(403,'Live cashier authorization is unavailable in demo or preview');
 if(!['root_admin','super_admin'].includes(req.user.role)&&(!['merchant_owner','merchant_admin','merchant_manager'].includes(req.user.role)||(req.user.merchant_id||profile.merchant_id||profile.merchantId)!==merchantId))throw fail(403,'Cashier authorization belongs to another merchant');
}
async function stationFor(db,merchantId,stationId){
 if(typeof stationId!=='string'||!stationId||stationId.length>100)throw fail(403,'Unlock the correct POS station with a staff PIN');
 const direct=await get(db,'Station',stationId);
 const station=direct||(await list(db,'Station')).find(value=>value.merchant_id===merchantId&&value.station_id===stationId);
 if(!station||station.merchant_id!==merchantId||station.is_active===false)throw fail(403,'An active merchant station is required');
 return station;
}
async function linkedEmployeeActive(db,employee){
 if(!employee.user_id)return true;
 const [[user]]=await db.query('SELECT status,profile FROM users WHERE id=? LIMIT 1',[employee.user_id]);
 const profile=parse(user?.profile)||{};
 return user?.status==='active'&&(profile.merchant_id||profile.merchantId)===employee.merchant_id;
}
function decode(req,proof,now=Date.now()){
 try{
  if(typeof proof!=='string'||proof.length>4096)throw Error();
  const value=jwt.verify(proof,secret(),{algorithms:['HS256'],issuer,audience,clockTimestamp:Math.floor(now/1000)});
  if(value.typ!=='stripe_staff'||value.sub!==req.user?.id||typeof value.sid!=='string'||! /^[a-f0-9]{64}$/.test(value.sid)||typeof value.jti!=='string')throw Error();
  actor(req,value.mid);return value;
 }catch{throw fail(403,'Unlock this POS station again with an authorized cashier PIN','STRIPE_STAFF_PROOF_REQUIRED');}
}
// Called only after the existing bcrypt PIN check succeeds. This proof neither
// replaces the merchant bearer token nor grants a new account role.
export async function issueStripeStaffProof(req,{merchantId,stationId,employee,db,now=Date.now()}){
 actor(req,merchantId);
 if(!permitted(employee)||employee.merchant_id!==merchantId||typeof employee.pin_hash!=='string')return null;
 return transaction(db,async conn=>{
  const merchant=await get(conn,'Merchant',merchantId);
  if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(403,'An active live merchant is required');
  if(!await linkedEmployeeActive(conn,employee))return null;
  const station=await stationFor(conn,merchantId,stationId),id=digest([req.user.id,merchantId,station.id].join(':'));
  const prior=await get(conn,entity,id,true),nonce=crypto.randomUUID(),expires=Math.floor(now/1000)+STRIPE_STAFF_TTL_SECONDS;
  const claims={typ:'stripe_staff',mid:merchantId,station:station.id,eid:employee.id,ver:version(employee),sid:id,jti:nonce,iat:Math.floor(now/1000),exp:expires};
  const proof=jwt.sign(claims,secret(),{algorithm:'HS256',issuer,audience,subject:req.user.id});
  await put(conn,entity,{id,user_id:req.user.id,merchant_id:merchantId,station_id:station.id,employee_id:employee.id,nonce_hash:digest(nonce),expires_at:expires,revoked:false},!!prior);
  return proof;
 });
}
export async function requireStripeStaffProof(req,{merchantId,stationId,db,now=Date.now()}){
 const claims=decode(req,req.body?.staff_proof,now);actor(req,merchantId);
 if(claims.mid!==merchantId)throw fail(403,'Cashier authorization belongs to another merchant');
 const station=await stationFor(db,merchantId,stationId);
 if(station.id!==claims.station)throw fail(403,'Unlock this POS station with a staff PIN');
 const [session,employee,merchant]=await Promise.all([get(db,entity,claims.sid),get(db,'Employee',claims.eid),get(db,'Merchant',merchantId)]);
 if(!session||session.revoked||session.user_id!==req.user.id||session.merchant_id!==merchantId||session.station_id!==station.id||session.employee_id!==claims.eid||session.nonce_hash!==digest(claims.jti)||Number(session.expires_at)<=now/1000||!permitted(employee)||employee.merchant_id!==merchantId||version(employee)!==claims.ver||merchant?.status!=='active'||merchant.is_demo===true||!await linkedEmployeeActive(db,employee))throw fail(403,'Unlock this POS station again with an authorized cashier PIN','STRIPE_STAFF_PROOF_REQUIRED');
 return {employeeId:employee.id,stationId:station.id,role:employee.role,permissions:permissions(employee),canApplyDiscounts:employee.role==='merchant_admin'||permissions(employee).includes('apply_discounts'),canOpenItems:employee.role==='merchant_admin'};
}
export async function revokeStripeStaffProof(req,{db,now=Date.now()}){
 const claims=decode(req,req.body?.staff_proof,now);
 return transaction(db,async conn=>{
  const session=await get(conn,entity,claims.sid,true);
  if(session&&session.user_id===req.user.id&&session.nonce_hash===digest(claims.jti))await put(conn,entity,{...session,revoked:true},true);
  return {success:true};
 });
}
