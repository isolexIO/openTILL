import {Router} from 'express';
import {Resolver} from 'node:dns/promises';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {get,list,put,transaction,audit,scope,parse,text,fail,route,throttle,admins} from './workflow-store.js';
const router=Router();
export function domainName(value){const name=text(value,253).toLowerCase();if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name))throw fail(400,'Valid public domain required');return name;}
router.post('/api/functions/verifyCustomDomain',requireAuth,throttle(10),route(async req=>{
  const record=await get(pool,'CustomDomain',text(req.body?.domain_id,100));if(!record)throw fail(404,'Domain not found');scope(req,'merchant',record.merchant_id);
  const name=domainName(record.domain),token=text(record.verification_token,200);if(token.length<20)throw fail(409,'Recreate this domain with a valid ownership verification token');
  const resolver=new Resolver({timeout:5000,tries:2});let records=[];
  try{records=await resolver.resolveTxt('_chainpay-verification.'+name);}catch(e){if(!['ENODATA','ENOTFOUND','ETIMEOUT','ESERVFAIL','ECONNREFUSED'].includes(e.code))throw e;}
  if(!records.some(parts=>parts.join('')===token))return {success:true,verified:false,message:'The ownership TXT record is not visible yet. Check the exact record name and value, then retry.'};
  await transaction(pool,async db=>{const fresh=await get(db,'CustomDomain',record.id,true);if(fresh.domain!==record.domain||fresh.verification_token!==token)throw fail(409,'Domain configuration changed. Retry verification.');await put(db,'CustomDomain',{...fresh,status:'verified',verified_at:new Date().toISOString(),ssl_status:fresh.ssl_status==='active'?'active':'pending',dns_records:(fresh.dns_records||[]).map(r=>({...r,verified:r.type==='TXT'?true:r.verified}))},true);await audit(db,req,'domain.ownership.verified','CustomDomain',fresh.id,{domain:name});});
  return {success:true,verified:true,hosting_status:'pending',message:'Ownership verified. Hosting and HTTPS must be provisioned before this domain can serve the app.'};
}));
router.post('/api/functions/assignEntitySubdomain',requireAuth,throttle(10),route(async req=>transaction(pool,async db=>{
  const b=req.body||{},kind={merchant:'Merchant',ambassador:'Ambassador',builder:'Builder'}[String(b.entity_type).toLowerCase()];if(!kind)throw fail(400,'Valid entity_type required');
  const record=await get(db,kind,text(b.entity_id,100),true);if(!record)throw fail(404,'Account record not found');
  if(kind==='Merchant')scope(req,'merchant',record.id);else if(kind==='Ambassador')scope(req,'dealer',record.id);else if(!admins.has(req.user.role)&&record.user_id!==req.user.id)throw fail(403,'Builder permission required');
  if(b.disable&&!admins.has(req.user.role))throw fail(403,'Platform administrator permission required');
  let sub=record.opentill_subdomain;
  if(!sub||b.force){const prefix=text(record.business_name||record.company_name||record.name||kind,80).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,35)||kind.toLowerCase();sub=prefix+'-'+crypto.randomBytes(8).toString('hex');}
  const status=b.disable?'disabled':record.subdomain_status==='active'&&!b.force?'active':'pending';
  await put(db,kind,{...record,opentill_subdomain:sub,subdomain_status:status,subdomain_requested_at:new Date().toISOString()},true);await audit(db,req,'subdomain.assignment',kind,record.id,{subdomain:sub,status});
  return {success:true,subdomain:sub,full_domain:sub+'.opentill.io',status,requires_hosting_setup:status==='pending'};
})));
export default router;
