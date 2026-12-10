import {Router} from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {get,list,put,transaction,audit,scope,parse,text,fail,route,throttle,admins} from './workflow-store.js';
const router=Router();
export async function stripe(){throw fail(410,'Stripe is retired. North handles merchant card payments; platform payments use DUC.','STRIPE_RETIRED');}
export function returnUrl(value,fallback='/Settings'){
  const url=new URL(value||fallback,'https://main.opentill.io');
  const allowed=new Set(['https://main.opentill.io','https://node1.opentill.io',...(process.env.CORS_ORIGIN||'').split(',').filter(x=>x.startsWith('https://'))]);
  if(!allowed.has(url.origin)||url.username||url.password)throw fail(400,'Return URL must belong to this application');
  return url.href;
}
async function target(req,kind,db=pool,lock=false){
  const b=req.body||{},p=parse(req.user.profile);
  if(kind==='Merchant'){
    const id=text(b.merchant_id||req.user.merchant_id||p.merchant_id||p.merchantId,100);scope(req,'merchant',id);
    const record=await get(db,kind,id,lock);if(!record)throw fail(404,'Merchant not found');return record;
  }
  if(kind==='Ambassador'){
    const id=text(b.dealer_id||p.dealer_id||p.ambassador_id,100);scope(req,'dealer',id);
    const records=await list(db,kind);const record=records.find(r=>r.id===id||r.legacy_dealer_id===id);
    if(!record)throw fail(404,'Ambassador not found');
    if(lock)return get(db,kind,record.id,true);return record;
  }
  const records=await list(db,'Builder');const record=records.find(r=>String(r.user_id)===String(req.user.id));
  if(!record)throw fail(404,'Builder profile not found');
  if(lock)return get(db,kind,record.id,true);return record;
}
const accountFor=r=>r.stripe_connected_account_id||r.stripe_account_id||r.stripe_connect_id;
async function connect(req,kind){
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before changing payment accounts');
  const return_url=returnUrl(req.body?.return_url),refresh_url=returnUrl(req.body?.refresh_url);
  const record=await transaction(pool,async db=>{
    const r=await target(req,kind,db,true);let account=accountFor(r);
    if(account&&!/^acct_[a-zA-Z0-9]+$/.test(account))throw fail(409,'Stored Stripe account is invalid');
    if(!account){
      const params={type:'express','capabilities[transfers][requested]':'true','metadata[opentill_entity]':kind,'metadata[opentill_id]':r.id};
      const email=r.owner_email||r.email||r.user_email||req.user.email;if(email)params.email=email;
      if(kind==='Merchant')params['capabilities[card_payments][requested]']='true';
      const created=await stripe('accounts',{method:'POST',params,key:`opentill-account-${kind}-${r.id}`});account=created.id;
      await put(db,kind,{...r,stripe_connected_account_id:account,stripe_account_id:account,...(kind==='Builder'?{stripe_connect_id:account}:{}),stripe_connected:false},true);
      await audit(db,req,'stripe.account.provisioned',kind,r.id,{account});
    }
    return {...r,account};
  });
  const account=await stripe('accounts/'+record.account);
  if(account.details_submitted&&account.payouts_enabled)return {success:true,connected:true,account_id:record.account,charges_enabled:account.charges_enabled,payouts_enabled:account.payouts_enabled};
  const link=await stripe('account_links',{method:'POST',params:{account:record.account,type:'account_onboarding',return_url,refresh_url}});
  return {success:true,connected:false,account_id:record.account,onboarding_url:link.url,url:link.url};
}
router.post('/api/functions/createMerchantStripeConnect',requireAuth,throttle(10),route(req=>connect(req,'Merchant')));
router.post('/api/functions/createAmbassadorStripeConnect',requireAuth,throttle(10),route(req=>connect(req,'Ambassador')));
router.post('/api/functions/createBuilderStripeConnect',requireAuth,throttle(10),route(req=>connect(req,'Builder')));
router.post('/api/functions/initStripeConnect',requireAuth,throttle(10),route(req=>connect(req,'Builder')));
router.post('/api/functions/refreshStripeConnectOnboarding',requireAuth,throttle(10),route(req=>connect(req,'Ambassador')));
router.post('/api/functions/checkStripeConnectStatus',requireAuth,throttle(30),route(async req=>{
  const r=await target(req,'Ambassador'),id=accountFor(r);if(!id)return {success:true,connected:false,charges_enabled:false,payouts_enabled:false};
  const a=await stripe('accounts/'+id);
  return {success:true,connected:Boolean(a.details_submitted),account_id:id,charges_enabled:a.charges_enabled,payouts_enabled:a.payouts_enabled,details_submitted:a.details_submitted,requirements:a.requirements};
}));
router.post('/api/functions/getStripeDashboardLink',requireAuth,throttle(10),route(async req=>{
  const r=await target(req,'Merchant'),account=accountFor(r);if(!account)throw fail(409,'Complete Stripe onboarding first');
  const link=await stripe(`accounts/${account}/login_links`,{method:'POST'});return {success:true,dashboard_url:link.url};
}));
router.post('/api/functions/setupStripeTerminal',requireAuth,throttle(15),route(async req=>transaction(pool,async db=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before configuring payment hardware');
  const r=await target(req,'Merchant',db,true),account=accountFor(r);if(!account)throw fail(409,'Complete Stripe onboarding first');
  let locationId=r.stripe_terminal_location_id,location;
  if(locationId)location=await stripe('terminal/locations/'+locationId,{account});
  else{
    const address=typeof r.address==='object'?r.address:{line1:r.address,city:r.city,state:r.state,postal_code:r.zip_code,country:r.country||'US'};
    if(!address.line1||!address.city||!address.postal_code)throw fail(409,'Add a complete business street address, city, and postal code in merchant settings first');
    const params={display_name:r.business_name||r.display_name||'openTILL Merchant'};
    for(const key of ['line1','line2','city','state','postal_code','country'])if(address[key])params[`address[${key}]`]=String(address[key]);
    location=await stripe('terminal/locations',{method:'POST',account,params,key:`opentill-location-${r.id}`});locationId=location.id;
    await put(db,'Merchant',{...r,stripe_terminal_location_id:locationId},true);await audit(db,req,'stripe.terminal.location','Merchant',r.id,{location_id:locationId});
  }
  const readers=await stripe('terminal/readers?location='+encodeURIComponent(locationId)+'&limit=100',{account});
  return {success:true,account_id:account,location_id:locationId,location,readers:readers.data||[]};
})));
router.post('/api/functions/registerStripeReader',requireAuth,throttle(10),route(async req=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before configuring payment hardware');
  const r=await target(req,'Merchant'),account=accountFor(r),code=text(req.body?.registration_code,100);
  if(!account||!r.stripe_terminal_location_id)throw fail(409,'Provision your Stripe Terminal location first');
  if(!code)throw fail(400,'Reader registration code required');
  const params={registration_code:code,location:r.stripe_terminal_location_id};if(req.body?.label)params.label=text(req.body.label,100);
  const reader=await stripe('terminal/readers',{method:'POST',account,params,key:`opentill-reader-${crypto.createHash('sha256').update(r.id+':'+code).digest('hex')}`});
  await audit(pool,req,'stripe.terminal.reader','Merchant',r.id,{reader_id:reader.id});return {success:true,reader};
}));
router.post('/api/functions/createTerminalConnectionToken',requireAuth,throttle(30),route(async req=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before connecting payment hardware');
  const r=await target(req,'Merchant'),account=accountFor(r);if(!account||!r.stripe_terminal_location_id)throw fail(409,'Set up Stripe Terminal first');
  const token=await stripe('terminal/connection_tokens',{method:'POST',account,params:{location:r.stripe_terminal_location_id}});
  return {success:true,connection_token:token.secret};
}));
router.post('/api/functions/createStripeIdentitySession',requireAuth,throttle(5),route(async req=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before verifying identity');
  const session=await stripe('identity/verification_sessions',{method:'POST',params:{type:'document',client_reference_id:String(req.user.id),'metadata[user_id]':String(req.user.id),return_url:returnUrl(req.body?.return_url,'/MerchantOnboarding')}});
  return {success:true,url:session.url,session_id:session.id};
}));
router.post('/api/functions/verifyEntityIdentity',requireAuth,throttle(15),route(async req=>{
  const kind={merchant:'Merchant',ambassador:'Ambassador',builder:'Builder'}[String(req.body?.entity_type).toLowerCase()];if(!kind)throw fail(400,'Unsupported identity entity');
  // Select the account through trusted membership, not a browser-supplied target.
  const record=await target({...req,body:{...req.body,merchant_id:req.body.entity_id,dealer_id:req.body.entity_id}},kind);
  if(record.id!==req.body.entity_id)throw fail(403,'Identity entity mismatch');
  const id=text(req.body.session_id,100);if(!/^vs_[a-zA-Z0-9]+$/.test(id))throw fail(400,'Verification session required');
  const session=await stripe('identity/verification_sessions/'+id);
  if(String(session.metadata?.user_id||session.client_reference_id)!==String(req.user.id))throw fail(403,'Verification session belongs to a different user');
  if(session.status==='verified')await transaction(pool,async db=>{const r=await get(db,kind,record.id,true);await put(db,kind,{...r,identity_verified:true,identity_verification_status:'verified',stripe_identity_session_id:id},true);await audit(db,req,'identity.verified',kind,r.id,{session_id:id});});
  return {success:true,verified:session.status==='verified',status:session.status};
}));
export default router;
