import jwt from 'jsonwebtoken';
import {fail} from './workflow-store.js';
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(value);
const secret=()=>{if(String(process.env.JWT_SECRET||'').length<32)throw fail(503,'Advertising authentication is unavailable');return process.env.JWT_SECRET;};
export function rejectAdPreview(req){
 if(req?.merchantPreview||req?.merchantContext||req?.actor||req?.demoSession||req?.is_impersonating||req?.demo_session||req?.user?.is_impersonating||req?.user?.demo_session||req?.user?.is_demo||req?.user?.demo_session_id)throw fail(403,'Exit merchant preview or demo mode before advertising');
}
// Called only after the existing customer portal verifies the PIN and commits its lockout state.
export function issueAdCustomerSession(customer,{now=Date.now()}={}){
 if(!validId(customer?.id)||customer.status&&customer.status!=='active')throw fail(403,'An active customer account is required');
 const expires=Math.floor(now/1000)+600;
 const ad_session=jwt.sign({sub:customer.id,scope:'ads:customer',iat:Math.floor(now/1000),exp:expires},secret(),{algorithm:'HS256',issuer:'opentill-advertising',audience:'opentill-advertising'});
 return {success:true,ad_session,expires_at:new Date(expires*1000).toISOString()};
}
export function authorizeAdActor(req,{now=Date.now()}={}){
 rejectAdPreview(req);
 const token=req.get?.('X-Ads-Customer-Session')||req.headers?.['x-ads-customer-session'];
 if(token){
  try{const claims=jwt.verify(token,secret(),{algorithms:['HS256'],issuer:'opentill-advertising',audience:'opentill-advertising',clockTimestamp:Math.floor(now/1000)});if(claims.scope!=='ads:customer'||!validId(claims.sub))throw Error();return {kind:'customer',id:claims.sub,ownerKey:'customer:'+claims.sub,isAdmin:false};}
  catch(error){if(error.status===503)throw error;throw fail(401,'Your advertising session expired. Reopen advertising from the customer portal.');}
 }
 const user=req.user;if(!validId(user?.id))throw fail(401,'Sign in to advertise');
 if(user.status&&user.status!=='active')throw fail(403,'An active account is required');
 return {kind:'user',id:user.id,ownerKey:'user:'+user.id,isAdmin:['super_admin','root_admin'].includes(user.role)};
}
export function authorizeAdAdmin(req){const actor=authorizeAdActor(req);if(!actor.isAdmin)throw fail(403,'Super Admin permission required');return actor;}
