import crypto from 'node:crypto';
import {fail,parse} from './workflow-store.js';
import {createNorthBoardingStore,sameBoardingSnapshot} from './north-boarding-store.js';
import {loadBoardingConfig,publicBoardingConfig,createBoardingClient,checkBoardingConnection} from './north-boarding-client.js';
import {normalizeBoardingBusiness} from '../shared/north-boarding-requirements.mjs';

const roots=new Set(['root_admin','super_admin']);
const owners=new Set(['merchant_owner','merchant_admin']);
const idOK=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const safeText=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\r\n\0]/.test(value)?value.trim():'';
const pending=state=>String(state).endsWith('_uncertain');
const busy=new Set(['creating','sending','validating','submitting']);
const requirementMessages={
  NORTH_BOARDING_BUSINESS_DATE:'Enter the actual business established date on North’s application. It must be a valid date that is not in the future.',
  NORTH_BOARDING_BILLING_DISTRIBUTION:'Complete the one-time and recurring billing percentages on North’s application. They must total exactly 100%.',
  NORTH_BOARDING_PROCESSING_HISTORY:'Answer the previous credit card processing question on North’s application with Yes or No.',
  NORTH_BOARDING_EDGE_FEE:'North’s effective pricing requires an Edge program fee of $9.95. Ask Super Admin and North to correct the agreed template; openTILL has not changed your fees.',
  NORTH_BOARDING_PRICING_UNVERIFIED:'North’s current pricing or equipment could not be verified. Ask Super Admin to check the application before submission.',
  NORTH_BOARDING_MERCHANT_NOT_READY:'Review and complete the required details on North’s hosted application before requesting the merchant signing link again.',
  NORTH_BOARDING_APPLICATION_NOT_READY:'Complete and sign all required North application details, then check status again.'
};
export function boardingActor(req,{admin=false,write=false}={}){
  if(!req.user)throw fail(401,'Sign-in required');
  const profile=parse(req.user.profile);
  if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.user.is_impersonating||req.user.demo_session||profile.is_demo||profile.demo_session_id)throw fail(403,'Exit demo and merchant sessions before North boarding');
  if(admin&&!roots.has(req.user.role))throw fail(403,'Super Admin permission required');
  if(!admin&&!roots.has(req.user.role)&&!(write?owners:new Set([...owners,'merchant_manager'])).has(req.user.role))throw fail(403,'Merchant account permission required');
}
function merchantAccess(req,merchant,{write=false}={}){
  boardingActor(req,{write});
  if(!merchant||merchant.is_demo===true)throw fail(404,'Live merchant not found');
  if(!roots.has(req.user.role)){
    const p=parse(req.user.profile),own=req.user.merchant_id||p.merchant_id||p.merchantId;
    if(String(own||'')!==merchant.id)throw fail(403,'Merchant account permission required');
  }
}
function ownerContact(merchant){
  const name=String(merchant.owner_name||'').trim().split(/\s+/).filter(Boolean);
  return {firstName:safeText(merchant.owner_first_name,100)||(name.length>1?name[0]:''),lastName:safeText(merchant.owner_last_name,100)||(name.length>1?name.slice(1).join(' '):''),email:safeText(merchant.owner_email,254).toLowerCase()};
}
function settingsView(s){return {enabled:!!s.enabled,environment:s.environment,plan_id:s.plan_id||null,approval_reference:s.approval_reference||null,version:Number(s.version)};}
function settingsReady(settings,config){return publicBoardingConfig(config).ready&&!!settings.enabled&&settings.environment===config.environment&&/^\d{1,15}$/.test(String(settings.plan_id||''))&&Number.isSafeInteger(Number(settings.plan_id))&&Number(settings.plan_id)>0&&!!settings.approval_reference;}
function configReason(settings,config){return !publicBoardingConfig(config).ready?config.reason||'North Boarding is unavailable.':!settings.enabled?'Automated North boarding is disabled.':settings.environment!==config.environment?'North Boarding environments do not match.':!settings.plan_id||!settings.approval_reference?'Super Admin must configure the North-approved application plan.':null;}
function nextStep(row){
  if(!row)return 'Choose the available North application option.';
  if(row.local_mid_linked)return 'North MID is linked locally. Payment certification and North residual attribution remain separate.';
  if(pending(row.state)||busy.has(row.state))return 'Check the existing application with North. Do not create or submit a duplicate.';
  if(row.state==='blocked')return 'Super Admin must reconcile this application before continuing.';
  if(row.state==='validation_failed')return requirementMessages[row.last_error_code]||'Complete the required North application details, then check its status.';
  if(row.state==='submitted'||row.state==='in_review')return 'North is reviewing the application. Approval does not activate payment processing automatically.';
  return row.enrollment_url?'Complete and sign your application on North’s secure site.':'North must provide the merchant enrollment link or next application step.';
}
export function publicBoardingApplication(row){
  if(!row)return null;const snapshot=parse(row.snapshot_json);
  return {id:row.id,merchant_id:row.merchant_id,environment:row.environment,external_key:row.external_key,
    agent_id:row.agent_id,ambassador_id:snapshot.ambassador_id||null,appsubmit_source:snapshot.appsubmit_source||null,
    state:row.state,application_status:row.application_status||null,underwriting_status:row.underwriting_status||null,
    enrollment_url:row.enrollment_url||null,mid:row.provider_mid||null,local_mid_linked:!!row.local_mid_linked,
    residual_attribution:'pending',provider_referral_verified:false,auto_submit_authorized:!!row.auto_submit_authorized,
    last_checked_at:row.last_checked_at||null,created_at:row.created_at||null,updated_at:row.updated_at||null,
    next_step:nextStep(row)};
}
function verifiedApplication(app,row){
  if(!app||app.externalKey!==row.external_key||String(app.agent)!==row.agent_id||!safeText(app.applicationStatus,100)||!safeText(app.underwritingStatus,100))throw fail(409,'North application identity or agent does not match the saved merchant','NORTH_BOARDING_BINDING');
  if(app.mid!=null&&(typeof app.mid!=='string'||!/^\d{1,30}$/.test(app.mid)))throw fail(502,'North merchant ID is invalid','NORTH_BOARDING_BINDING');
  if(row.provider_mid&&app.mid!==row.provider_mid)throw fail(409,'North MID changed; reconciliation is required','NORTH_BOARDING_BINDING');
  if(app.enrollmentUrl){let url;try{url=new URL(app.enrollmentUrl);}catch{throw fail(502,'North enrollment link could not be verified','NORTH_BOARDING_BINDING');}if(url.protocol!=='https:'||url.username||url.password||url.port||url.hostname!==(row.environment==='production'?'apply.paymentshub.com':'apply.paymentshub.dev'))throw fail(502,'North enrollment destination could not be verified','NORTH_BOARDING_BINDING');}
  return app;
}
export function createNorthBoardingService({store=createNorthBoardingStore(),loadConfig=loadBoardingConfig,clientFactory=createBoardingClient,connectionCheck=checkBoardingConnection,now=()=>Date.now(),uuid=()=>crypto.randomUUID()}={}){
  const timestamp=()=>new Date(now());
  async function activeActor(repo,req,{admin=false,write=false,lock=false}={}){
    boardingActor(req,{admin,write});
    const user=await repo.user(req.user.id,lock);
    if(!user||user.status!=='active'||user.role!==req.user.role)throw fail(403,'An active account with current North boarding permissions is required');
    const current={...req,user};boardingActor(current,{admin,write});return current;
  }
  async function context(req,{write=false}={}){
    const current=await activeActor(store,req,{write}),id=req.body?.merchant_id;if(!idOK(id))throw fail(400,'Valid merchant ID required');
    const merchant=await store.merchant(id);merchantAccess(req,merchant,{write});merchantAccess(current,merchant,{write});
    return {merchant,config:await loadConfig(),settings:await store.settings()};
  }
  async function assertSnapshot(repo,row){
    const merchant=await repo.merchant(row.merchant_id,true);
    if(!merchant||merchant.is_demo===true||merchant.status!=='active')throw fail(409,'An active live merchant is required','NORTH_BOARDING_BINDING');
    const snapshot=await repo.snapshot(merchant);
    if(!sameBoardingSnapshot(parse(row.snapshot_json),snapshot))throw fail(409,'The saved North referral changed; reconciliation is required','NORTH_BOARDING_BINDING');
    return merchant;
  }
  async function status(req){
    const {merchant,config,settings}=await context(req),row=await store.application(merchant.id,config.environment);
    let reason=configReason(settings,config),snapshot=null;
    try{snapshot=await store.snapshot(merchant);}catch{reason||='North referral setup needs administrator attention.';}
    if(!row)try{await store.assertNoExistingNorthAccount(merchant.id);}catch{reason='This merchant already has a North account or payment history, or account readiness could not be verified. Ask Super Admin to review the existing account.';}
    if(snapshot?.appsubmit_source&&!config.appsubmitSupported)reason='North must confirm AppSubmit mapping before automated boarding. Use your assigned application link.';
    if(snapshot&&!config.allowedAgents?.includes(String(snapshot.north_agent_id)))reason='North has not authorized Boarding API access for the assigned agent.';
    const contact=ownerContact(merchant),canStart=!row&&owners.has(req.user.role)&&merchant.status==='active'&&settingsReady(settings,config)&&!!snapshot&&!reason&&/^\S+@\S+\.\S+$/.test(contact.email);
    return {success:true,merchant_id:merchant.id,configuration:publicBoardingConfig(config),settings:settingsView(settings),application:publicBoardingApplication(row),
      contact,fallback_url:snapshot?.appsubmit_url||merchant.north_referral_assignment?.appsubmit_url||null,
      can_start:!!canStart,can_sync:!!row&&settingsReady(settings,config)&&merchant.status==='active'&&(owners.has(req.user.role)||roots.has(req.user.role)),reason:reason||null};
  }
  async function admin(req){await activeActor(store,req,{admin:true});const config=await loadConfig(),settings=await store.settings();return {success:true,configuration:publicBoardingConfig(config),settings:settingsView(settings),applications:(await store.applications()).map(row=>({...publicBoardingApplication(row),can_sync:settingsReady(settings,config)&&row.environment===config.environment}))};}
  async function checkConnection(req){
    await activeActor(store,req,{admin:true});
    if(Object.keys(req.body||{}).length)throw fail(400,'The North connection check uses the configured environment and credentials');
    // Connection checks are read-only and independent of approval and automation
    // settings. Never pass request input to the provider or persist their result.
    return {success:true,connection:await connectionCheck(await loadConfig())};
  }
  async function saveSettings(req){
    boardingActor(req,{admin:true});const b=req.body||{},allowed=new Set(['version','enabled','environment','plan_id','approval_reference']);
    if(Object.keys(b).some(k=>!allowed.has(k))||!Number.isInteger(b.version)||b.version<0||typeof b.enabled!=='boolean'||!['sandbox','production'].includes(b.environment))throw fail(400,'Valid North Boarding settings and version are required');
    const plan=b.plan_id==null?'':String(b.plan_id).trim(),reference=b.approval_reference==null?'':safeText(b.approval_reference,250);
    if(plan&&(!/^\d{1,15}$/.test(plan)||!Number.isSafeInteger(Number(plan))||Number(plan)<=0))throw fail(400,'Use the North-issued numeric application plan ID');
    const c=await loadConfig();if(b.enabled&&(!publicBoardingConfig(c).ready||c.environment!==b.environment||!plan||!reference))throw fail(409,'North-issued credentials, confirmed API contract, approval and matching plan are required before enabling boarding');
    await store.transact(async repo=>{await activeActor(repo,req,{admin:true,lock:true});const old=await repo.settings(true);if(Number(old.version)!==b.version)throw fail(409,'North Boarding settings changed. Reload before saving');await repo.saveSettings({enabled:b.enabled,environment:b.environment,plan_id:plan,approval_reference:reference},req.user.id);await repo.audit(req,'north.boarding.settings.updated','settings',{enabled:b.enabled,environment:b.environment,plan_id:plan||null});});
    return admin(req);
  }
  async function failure(id,stage,req,error){
    // Only the adapter can prove a failed final preflight dispatched no PUT.
    // An ambiguous provider write must retain its one-shot reservation.
    const submitPreflight=stage==='submit'&&error?.submissionNotDispatched===true&&Object.hasOwn(requirementMessages,error?.code);
    const sendPreflight=stage==='send'&&error?.sendNotDispatched===true&&error?.code==='NORTH_BOARDING_MERCHANT_NOT_READY';
    const code=error?.code==='NORTH_BOARDING_BINDING'?'NORTH_BOARDING_BINDING':'NORTH_BOARDING_RECONCILIATION';
    await store.transact(async repo=>{const row=await repo.applicationById(id,true);if(!row||row.local_mid_linked)return;
      if(submitPreflight||sendPreflight){
        await repo.patch(id,{state:'validation_failed',[sendPreflight?'sent_attempted':'submit_attempted']:false,last_error_code:error.code,last_checked_at:timestamp()});
        await repo.audit(req,'north.boarding.'+(sendPreflight?'send':'submission')+'.preflight_failed',id,{code:error.code,provider_write_dispatched:false});return;
      }
      await repo.patch(id,{state:code==='NORTH_BOARDING_BINDING'?'blocked':stage==='validate'?'validation_failed':stage+'_uncertain',last_error_code:code,last_checked_at:timestamp()});
      await repo.audit(req,'north.boarding.operation.unconfirmed',id,{stage,code});});
  }
  async function observe(id,client,req,{settledState=null}={}){
    const original=await store.applicationById(id);if(!original)throw fail(404,'North application not found');
    const app=verifiedApplication(await client.getApplication(original.external_key),original);
    await store.transact(async repo=>{
      const row=await repo.applicationById(id,true);if(!row)throw fail(404,'North application not found');await assertSnapshot(repo,row);verifiedApplication(app,row);
      if(row.state==='blocked')throw fail(409,'Reconcile the blocked North application before linking a MID','NORTH_BOARDING_BINDING');
      const values={application_status:app.applicationStatus,underwriting_status:app.underwritingStatus,last_checked_at:timestamp()};
      if(app.enrollmentUrl)values.enrollment_url=app.enrollmentUrl;
      if(settledState&&busy.has(row.state))values.state=settledState;
      if(app.approved===true&&app.mid&&app.bindingVerified===true){
        await repo.bindMid(row,app.mid);
        await repo.audit(req,'north.boarding.mid.linked',row.id,{environment:row.environment,merchant_id:row.merchant_id,external_key:row.external_key,agent_id:row.agent_id,local_attribution_only:true,payments_activated:false});
      }else if(app.approved===true&&!pending(row.state)&&!busy.has(row.state)&&row.state!=='blocked')values.state='approved';
      // Never let a status read reset uncertain/blocked operations into retryable states.
      if(app.approved===true&&app.mid&&app.bindingVerified===true)delete values.state;
      await repo.patch(id,values);
    });
    return app;
  }
  async function reserve(id,req,operation){
    const config=await loadConfig();
    return store.transact(async repo=>{
      const row=await repo.applicationById(id,true);if(!row||pending(row.state)||busy.has(row.state)||['blocked','mid_linked'].includes(row.state))return null;
      const settings=await repo.settings(true);
      if(!settingsReady(settings,config)||row.environment!==config.environment||!config.allowedAgents?.includes(row.agent_id))return null;
      await assertSnapshot(repo,row);
      const marker=operation==='send'?'sent_attempted':operation==='validate'?'validation_attempted':'submit_attempted';
      // Validation is a read-only GET and may be repeated after the merchant
      // corrects the application. Send/submit writes remain strictly one-shot.
      if(operation!=='validate'&&row[marker])return null;
      if(operation!=='send'&&!row.auto_submit_authorized)return null;
      await repo.patch(id,{[marker]:true,state:operation==='send'?'sending':operation==='validate'?'validating':'submitting',last_error_code:null});
      await repo.audit(req,'north.boarding.'+operation+'.reserved',id,{external_key:row.external_key,consent_by:row.consent_by});return row;
    });
  }
  async function advance(id,client,app,req){
    let row=await store.applicationById(id);if(!row||row.local_mid_linked||pending(row.state)||busy.has(row.state)||row.state==='blocked')return;
    if(app.readyForMerchant===true&&app.merchantSigned!==true&&!row.sent_attempted){
      const held=await reserve(id,req,'send');if(!held)return;
      try{await client.sendApplication(held.external_key);app=await observe(id,client,req,{settledState:'awaiting_merchant'});}catch(e){await failure(id,'send',req,e);return;}
    }
    row=await store.applicationById(id);
    if(!row||row.local_mid_linked||pending(row.state)||!row.auto_submit_authorized||row.submit_attempted||app.merchantSigned!==true||app.readyForUnderwriting!==true)return;
    const held=await reserve(id,req,'validate');if(!held)return;
    let validation;
    try{validation=await client.validateApplication(held.external_key,{expectedAgent:held.agent_id});app=await observe(id,client,req,{settledState:'created'});}catch(e){await failure(id,'validate',req,e);return;}
    if(validation?.success!==true||validation.readyForUnderwriting!==true||app.merchantSigned!==true||app.readyForUnderwriting!==true){
      const issue=Array.isArray(validation?.issues)?validation.issues.find(code=>Object.hasOwn(requirementMessages,code)):null;
      await store.transact(async repo=>repo.patch(id,{state:'validation_failed',last_error_code:issue||'NORTH_BOARDING_APPLICATION_NOT_READY'}));return;
    }
    const submission=await reserve(id,req,'submit');if(!submission)return;
    try{await client.submitApplication(submission.external_key,{expectedAgent:submission.agent_id});await observe(id,client,req,{settledState:'submitted'});}catch(e){await failure(id,'submit',req,e);}
  }
  async function start(req){
    const {merchant,config,settings}=await context(req,{write:true}),b=req.body||{};
    if(!owners.has(req.user.role))throw fail(403,'The merchant owner or administrator must authorize their own North application');
    if(Object.keys(b).some(k=>!['merchant_id','consent','authorize_auto_submit','contact','business'].includes(k))||b.consent!==true||typeof b.authorize_auto_submit!=='boolean')throw fail(400,'Authorize this North application and choose whether to submit automatically after you sign');
    if(merchant.status!=='active'||!settingsReady(settings,config))throw fail(409,configReason(settings,config)||'An active merchant and approved North configuration are required');
    let business;
    try{business=normalizeBoardingBusiness(b.business,{today:timestamp().toISOString().slice(0,10)});}catch(error){throw fail(400,error.message,error.code);}
    const contact=b.contact||ownerContact(merchant),email=ownerContact(merchant).email;
    if(!contact||Object.keys(contact).some(k=>!['firstName','lastName','email'].includes(k))||!safeText(contact.firstName,100)||!safeText(contact.lastName,100)||!email||String(contact.email||'').trim().toLowerCase()!==email||!/^\S+@\S+\.\S+$/.test(email))throw fail(400,'Enter the merchant contact’s first and last name and use the saved owner email');
    const normalizedContact={firstName:contact.firstName.trim(),lastName:contact.lastName.trim(),email};
    let created=false;
    const row=await store.transact(async repo=>{
      const current=await activeActor(repo,req,{write:true,lock:true});
      const m=await repo.merchant(merchant.id,true);merchantAccess(current,m,{write:true});if(m.status!=='active')throw fail(409,'An active live merchant is required');
      if(ownerContact(m).email!==email)throw fail(409,'The merchant owner contact changed. Reload before starting');
      const currentSettings=await repo.settings(true);if(currentSettings.version!==settings.version||!settingsReady(currentSettings,config))throw fail(409,'North Boarding settings changed. Reload before starting');
      const existing=await repo.application(m.id,config.environment,true);if(existing)return existing;
      await repo.assertNoExistingNorthAccount(m.id);
      const snapshot=await repo.snapshot(m);
      if(snapshot.appsubmit_source&&!config.appsubmitSupported)throw fail(409,'Use the assigned AppSubmit link until North confirms automated source mapping','NORTH_BOARDING_APPSUBMIT_PENDING');
      if(!config.allowedAgents?.includes(String(snapshot.north_agent_id)))throw fail(409,'North has not authorized Boarding API access for the assigned agent');
      const persisted=await repo.snapshot(m,{persist:true}),id=uuid(),externalKey='ot'+id.replaceAll('-','');
      const record={id,merchant_id:m.id,environment:config.environment,external_key:externalKey,agent_id:String(snapshot.north_agent_id),plan_id:String(settings.plan_id),snapshot_json:persisted,consent_by:req.user.id,consent_at:timestamp(),auto_submit_authorized:b.authorize_auto_submit,state:'creating'};
      await repo.insert(record);await repo.audit(req,'north.boarding.create.reserved',id,{merchant_id:m.id,environment:config.environment,external_key:externalKey,agent_id:record.agent_id,consent:true,auto_submit_authorized:b.authorize_auto_submit});created=true;return record;
    });
    if(created){
      const client=clientFactory(config);
      try{await client.createApplication({externalKey:row.external_key,agent:row.agent_id,planId:row.plan_id,applicationName:safeText(merchant.business_name||merchant.display_name,255)||'openTILL merchant '+merchant.id,contact:normalizedContact,business,appsubmitSource:parse(row.snapshot_json).appsubmit_source||null});const app=await observe(row.id,client,req,{settledState:'created'});await advance(row.id,client,app,req);}
      catch(e){await failure(row.id,'create',req,e);}
    }
    return status(req);
  }
  async function syncRow(row,config,req,{automatic=false}={}){
    if(!row||row.environment!==config.environment)return;
    const currentSettings=await store.settings();if(!settingsReady(currentSettings,config))throw fail(409,configReason(currentSettings,config));
    const client=clientFactory(config);
    try{await store.transact(async repo=>{const current=await repo.applicationById(row.id,true);if(current)await assertSnapshot(repo,current);});const app=await observe(row.id,client,req);if(!automatic||row.auto_submit_authorized)await advance(row.id,client,app,req);}
    catch(e){if(e?.code==='NORTH_BOARDING_BINDING')await failure(row.id,'sync',req,e);else await store.transact(async repo=>repo.patch(row.id,{last_checked_at:timestamp(),last_error_code:'NORTH_BOARDING_STATUS_UNAVAILABLE'}));throw fail(503,'North application status could not be verified. The existing application was preserved.','NORTH_BOARDING_STATUS_UNAVAILABLE');}
  }
  async function sync(req){const {merchant,config}=await context(req,{write:true});const row=await store.application(merchant.id,config.environment);if(!row)throw fail(404,'North application not found');await syncRow(row,config,req);return status(req);}
  let polling=false;
  async function poll(){if(polling)return;polling=true;try{const config=await loadConfig(),settings=await store.settings();if(!settingsReady(settings,config))return;for(const row of await store.applications({poll:true})){if(!row.consent_by||!row.consent_at||row.environment!==config.environment)continue;try{await syncRow(row,config,{user:null,ip:null},{automatic:true});}catch{/* Only sanitized state is persisted; no provider body/URL is logged. */}}}finally{polling=false;}}
  return {status,admin,checkConnection,saveSettings,start,sync,poll};
}
export function startNorthBoardingWorker(service=createNorthBoardingService()){
  const timer=setInterval(()=>service.poll().catch(()=>console.error('North Boarding status check is unavailable')),60000);timer.unref();return timer;
}
