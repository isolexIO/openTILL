import {parse,fail} from './workflow-store.js';
import {recordId,strictKeys,versionNumber} from '../shared/card-gateway-policy.js';
import {getCardGateways} from './card-gateways.js';
import {createCardPointeStore} from './cardpointe-store.js';
import {readCardPointeConfig,cardPointeEnvironment,cardPointeMerchantConfig,publicCardPointeConfig,safeSalesCode} from './cardpointe-config.js';
import {createCardPointeGatewayClient} from './cardpointe-gateway-client.js';
import {cardPointeCoPilotMerchantId,cardPointeProcessingMid} from '../shared/cardpointe-boarding-policy.js';

const roots=new Set(['root_admin','super_admin']);
const owners=new Set(['merchant_owner','merchant_admin']);
const sameSnapshot=(a,b)=>['merchant_id','merchant_ambassador_id','merchant_dealer_id','ambassador_id'].every(key=>(a?.[key]||null)===(b?.[key]||null));
const pendingReason='CardPointe payment checkout and automated boarding are not released. Provider API access, verified merchant attribution and channel certification are required.';
export function cardPointeActor(req,{admin=false,write=false}={}){
  const u=req.user,p=parse(u?.profile);
  if(!u||u.status!=='active')throw fail(401,'Sign in with an active account');
  if(req.actor||req.merchantContext||req.merchantPreview||req.demoSession||u.is_impersonating||u.demo_session||p.is_demo||p.demo_session_id)throw fail(403,'Exit demo and merchant preview before changing CardPointe setup');
  if(admin&&!roots.has(u.role))throw fail(403,'Super Admin permission required');
  if(!admin&&!roots.has(u.role)&&!(write?owners:new Set([...owners,'merchant_manager'])).has(u.role))throw fail(403,'Merchant account permission required');
  return u;
}
function merchantAccess(req,m,{write=false}={}){
  cardPointeActor(req,{write});
  if(!m||m.status!=='active'||m.is_demo||m.demo_session_id)throw fail(404,'Active live merchant not found');
  const p=parse(req.user.profile),own=req.user.merchant_id||p.merchant_id||p.merchantId;
  if(!roots.has(req.user.role)&&own!==m.id)throw fail(403,'Merchant account permission required');
}
export function publicCardPointeBinding(row){
  if(!row)return null;
  return {merchant_id:row.merchant_id,merchant_name:row.merchant_name||null,environment:row.environment,
    copilot_merchant_id:row.copilot_merchant_id||null,processing_mid:row.processing_mid||null,sales_code:row.sales_code,
    ambassador_id:row.ambassador_id||null,terminal_hsn:row.terminal_hsn||null,version:Number(row.version),
    binding_status:row.binding_status,provider_status:row.provider_status||null,last_error_code:row.last_error_code||null,
    last_checked_at:row.last_checked_at||null,gateway_verified_at:row.gateway_verified_at||null};
}
export function createCardPointeService({store=createCardPointeStore(),loadConfig=readCardPointeConfig,gatewayFactory=createCardPointeGatewayClient,gateways=getCardGateways,now=()=>new Date()}={}){
  async function fresh(req,repo=store,options={}){
    cardPointeActor(req,options);const user=await repo.user(req.user.id,options.lock===true);
    if(!user||user.role!==req.user.role||user.status!=='active')throw fail(403,'Your current account permissions no longer allow CardPointe setup');
    const current={...req,user};cardPointeActor(current,options);return current;
  }
  async function context(req,{write=false,admin=false}={}){
    const current=await fresh(req,store,{write,admin}),b=req.body||{},environment=cardPointeEnvironment(b.environment),id=recordId(b.merchant_id);
    const m=await store.merchant(id);merchantAccess(req,m,{write});merchantAccess(current,m,{write});
    return {current,merchant:m,environment,config:cardPointeMerchantConfig(await loadConfig(environment),id),binding:await store.binding(id,environment)};
  }
  async function admin(req){
    strictKeys(req.body,['environment']);await fresh(req,store,{admin:true});const environment=cardPointeEnvironment(req.body.environment);
    const config=await loadConfig(environment);
    return {success:true,environment,configuration:publicCardPointeConfig(config),bindings:(await store.bindings(environment)).map(row=>({...publicCardPointeBinding(row),gateway_configured:publicCardPointeConfig(cardPointeMerchantConfig(config,row.merchant_id)).gateway.configured})),can_process:false,can_sync_boarding:false,reason:pendingReason};
  }
  async function status(req){
    strictKeys(req.body,['merchant_id','environment']);const c=await context(req),catalog=await gateways(),enabled=catalog.gateways.some(p=>p.id==='cardpointe'&&p.enabled===true);
    let snapshot=null,reason=pendingReason;
    try{snapshot=await store.snapshot(c.merchant);if(c.binding&&!sameSnapshot(c.binding.referral_snapshot,snapshot))reason='The merchant referral changed. Super Admin must reconcile this account before continuing.';}catch{reason='The merchant referral could not be verified. Super Admin must review the assignment.';}
    const configuration=publicCardPointeConfig(c.config),canManage=roots.has(c.current.user.role)||owners.has(c.current.user.role);
    if(!enabled)reason='CardPointe is disabled by Super Admin.';
    return {success:true,merchant_id:c.merchant.id,environment:c.environment,can_manage:canManage,can_admin_configure:roots.has(c.current.user.role),gateway_enabled:enabled,version:Number(c.binding?.version||0),
      onboarding:{status:c.binding?.binding_status||'not_started',reason,url:null,url_verified:false,can_start:false,can_refresh:false,
        ambassador:snapshot?.ambassador_id?{id:snapshot.ambassador_id,name:'Your assigned ambassador'}:null,attribution_status:!snapshot?'pending':snapshot.ambassador_id?'attached':'direct',merchant_id_last4:c.binding?.processing_mid?.slice(-4)||null},
      channels:{online:{ready:false,reason},terminal:{ready:false,reason},recurring:{ready:false,reason:'Recurring CardPointe billing is not enabled. It requires a verified merchant, customer saved-card consent and approved stored-credential handling.'}},
      terminals:c.binding?.terminal_hsn?[{id:'configured',label:'Configured terminal',model:'Provider verification pending',status:'unverified',ready:false}]:[],
      routing:{can_select_online:false,can_select_terminal:false,online_selected:false,terminal_selected:false},configuration};
  }
  async function saveBinding(req){
    strictKeys(req.body,['merchant_id','environment','version','copilot_merchant_id','processing_mid','sales_code','terminal_hsn']);
    const b=req.body;cardPointeActor(req,{admin:true});const environment=cardPointeEnvironment(b.environment),id=recordId(b.merchant_id),version=versionNumber(b.version),sales=safeSalesCode(b.sales_code);
    const copilot=b.copilot_merchant_id==null||b.copilot_merchant_id===''?null:cardPointeCoPilotMerchantId(b.copilot_merchant_id),mid=b.processing_mid==null||b.processing_mid===''?null:cardPointeProcessingMid(b.processing_mid),hsn=b.terminal_hsn||null;
    if(!copilot&&!mid)throw fail(400,'Enter a CoPilot merchant ID or processing MID');
    if(hsn&&(typeof hsn!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(hsn)))throw fail(400,'Use the assigned terminal HSN');
    await store.transact(async repo=>{
      const current=await fresh(req,repo,{admin:true,lock:true}),merchant=await repo.merchant(id,true);merchantAccess(current,merchant,{write:true});
      const config=await loadConfig(environment);if(!config.allowed_sales_codes.includes(sales))throw fail(409,'The sales code is not in this environment’s provider-authorized configuration');
      const snapshot=await repo.snapshot(merchant),old=await repo.binding(id,environment,true);
      if(Number(old?.version||0)!==version)throw fail(409,'CardPointe settings changed. Reload before saving');
      if(old&&!sameSnapshot(old.referral_snapshot,snapshot))throw fail(409,'Referral assignment changed. Reconcile the existing CardPointe association before editing');
      // Account identity is immutable once recorded: silent reassignment risks
      // routing another merchant's receipts or residuals into this account.
      if(old&&((old.copilot_merchant_id&&old.copilot_merchant_id!==copilot)||(old.processing_mid&&old.processing_mid!==mid)||old.sales_code!==sales))throw fail(409,'Existing provider account IDs and sales code cannot be replaced here. Reconcile the account before reassignment');
      const value={merchant_id:id,environment,copilot_merchant_id:copilot,processing_mid:mid,sales_code:sales,terminal_hsn:hsn,ambassador_id:snapshot.ambassador_id,referral_snapshot:snapshot};
      await repo.save(value,current.user.id,!!old);
      await repo.audit(current,'cardpointe.binding.recorded',id,{environment,sales_code:sales,ambassador_id:snapshot.ambassador_id,payments_activated:false,provider_attribution_verified:false});
    });return admin({...req,body:{environment}});
  }
  async function checkConnection(req){
    strictKeys(req.body,['merchant_id','environment']);const c=await context(req,{admin:true,write:true});
    if(!c.binding?.processing_mid)throw fail(409,'Record the assigned processing MID before checking Gateway access');
    if(!c.config.allowed_sales_codes.includes(c.binding.sales_code))throw fail(409,'The assigned sales code is not authorized in this environment');
    if(!sameSnapshot(c.binding.referral_snapshot,await store.snapshot(c.merchant)))throw fail(409,'Referral assignment changed. Reconcile it before checking provider access');
    if(!publicCardPointeConfig(c.config).gateway.configured)throw fail(409,'Configure the private Gateway API credentials for this environment first');
    let verified=false,errorCode=null;
    try{
      const result=await gatewayFactory({...c.config.gateway,environment:c.environment,merchantId:c.binding.processing_mid}).inquireMerchant();
      verified=result?.merchid===c.binding.processing_mid;
      if(!verified)errorCode='CARDPOINTE_MID_MISMATCH';
    }catch{errorCode='CARDPOINTE_GATEWAY_CHECK_FAILED';}
    await store.transact(async repo=>{
      const current=await fresh(req,repo,{admin:true,lock:true}),merchant=await repo.merchant(c.merchant.id,true);merchantAccess(current,merchant,{write:true});
      const row=await repo.binding(c.merchant.id,c.environment,true);
      if(!row||Number(row.version)!==Number(c.binding.version)||!sameSnapshot(row.referral_snapshot,await repo.snapshot(merchant)))throw fail(409,'CardPointe setup changed during verification. Reload and check again');
      await repo.checked(c.merchant.id,c.environment,{last_checked_at:now(),gateway_verified_at:verified?now():null,last_error_code:errorCode,binding_status:'pending_verification'});
      await repo.audit(current,'cardpointe.gateway.checked',c.merchant.id,{environment:c.environment,verified,error_code:errorCode,payments_activated:false,provider_attribution_verified:false});
    });
    return {success:true,environment:c.environment,merchant_id:c.merchant.id,connection:{gateway_verified:verified,provider_attribution_verified:false,payments_enabled:false,reason:verified?'Gateway access to the recorded MID was confirmed. Merchant ownership, CoPilot attribution and payment certification remain separate.':'Gateway access could not be verified. Check the issued site, credentials and assigned MID.'}};
  }
  async function syncBoarding(req){strictKeys(req.body,['merchant_id','environment']);await context(req,{write:true});throw fail(409,'CoPilot API provisioning and the current merchant application contract must be confirmed before automated status synchronization. Continue tracking the application in CoPilot.','CARDPOINTE_BOARDING_NOT_READY');}
  return {admin,status,saveBinding,checkConnection,syncBoarding};
}
