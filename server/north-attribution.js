import {configuredNorthMainAgentId} from './north-agent-config.js';
import {audit,fail,get,put,parse} from './workflow-store.js';
import {publicConfig,northConfigurationReady} from './north-config.js';
import {appSubmitAssignment} from './appsubmit-policy.js';
import {resolveReferral,assignedNorthAgent} from './merchant-referral.js';

const source='administrator_recorded_north_confirmation';
const nullable=value=>value==null||value===''?null:String(value);
export function northAttributionBinding(merchant,config){
 const assignment=merchant?.north_referral_assignment;
 return {
  merchant_mid:nullable(config?.mid),checkout_id:nullable(config?.checkoutId),profile_id:nullable(config?.profileId),environment:nullable(config?.environment),
  ambassador_id:nullable(assignment?.ambassador_id),parent_agent_id:nullable(assignment?.parent_agent_id),north_agent_id:nullable(assignment?.north_agent_id),appsubmit_source:nullable(assignment?.appsubmit_source),
  merchant_ambassador_id:nullable(merchant?.ambassador_id),merchant_dealer_id:nullable(merchant?.dealer_id)
 };
}
export function northAttributionStatus(merchant,config){
 const required=!!(merchant?.ambassador_id||merchant?.dealer_id||merchant?.north_referral_assignment?.ambassador_id);
 if(!required)return {required:false,verified:true,verification_source:null,api_verified:false};
 const expected=northAttributionBinding(merchant,config),confirmation=merchant?.north_referral_assignment?.manual_confirmation;
 const verified=!!(expected.ambassador_id&&expected.parent_agent_id&&expected.north_agent_id&&confirmation&&confirmation.verification_source===source&&confirmation.api_verified===false&&typeof confirmation.provider_reference==='string'&&confirmation.provider_reference.trim()&&typeof confirmation.confirmed_by==='string'&&confirmation.confirmed_by&&Number.isFinite(Date.parse(confirmation.confirmed_at))&&Object.entries(expected).every(([key,value])=>nullable(confirmation[key])===value));
 return {required:true,verified,verification_source:verified?source:null,api_verified:false};
}

// This records a North-issued confirmation supplied by a Super Admin. It never
// claims API verification or creates a commission, bonus, payout or North account.
export async function recordNorthAttribution(req,db){
 if(!['root_admin','super_admin'].includes(req.user?.role)||req.merchantPreview||req.merchantContext||req.demoSession||req.user?.is_impersonating||req.user?.demo_session||parse(req.user?.profile).is_demo)throw fail(403,'Exit demo and merchant sessions; Super Admin permission is required');
 const body=req.body||{},allowed=new Set(['merchant_id','version','mid','parent_agent_id','north_agent_id','ambassador_id','appsubmit_source','provider_reference','confirmed']);
 if(Object.keys(body).some(key=>!allowed.has(key))||body.confirmed!==true||!Number.isInteger(body.version)||body.version<1)throw fail(400,'Confirm the exact saved North attribution and current configuration version');
 if(typeof body.merchant_id!=='string'||!/^[-\w]{1,100}$/.test(body.merchant_id))throw fail(400,'Valid merchant ID required');
 const reference=typeof body.provider_reference==='string'?body.provider_reference.trim():'';
 if(!reference||reference.length>250||/[\r\n\0]/.test(reference))throw fail(400,'Enter the North confirmation reference without private credentials');
 const merchant=await get(db,'Merchant',body.merchant_id,true);
 if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'Choose an active live merchant');
 const [[row]]=await db.query('SELECT * FROM north_merchant_configs WHERE scope_key=? FOR UPDATE',[merchant.id]);
 const config=publicConfig(row);
 if(!config||Number(config.version)!==body.version)throw fail(409,'North settings changed. Reload before recording confirmation');
 if(config.enabled||!northConfigurationReady({...config,privateKey:config.has_private_key?'present':null},{requireEnabled:false}))throw fail(409,'Save disabled, certified production credentials and North approval before confirming attribution');
 const assignment=merchant.north_referral_assignment;
 if(!assignment?.ambassador_id)throw fail(409,'Record the merchant’s referring ambassador and North application assignment first');
 const ambassador=await resolveReferral(db,{dealer_id:merchant.ambassador_id||merchant.dealer_id,referral_code:merchant.ambassador_id&&merchant.dealer_id?merchant.dealer_id:null});
 if(!ambassador||ambassador.id!==assignment.ambassador_id)throw fail(409,'The recorded North referral does not match this merchant');
 // Lock the active ambassador and the provider program/profile used as evidence.
 const activeAmbassador=await get(db,'Ambassador',ambassador.id,true);
 if(!activeAmbassador||activeAmbassador.status!=='active'||activeAmbassador.is_demo||activeAmbassador.is_deleted)throw fail(409,'An active approved ambassador is required');
 const [[program]]=await db.query('SELECT * FROM north_agent_program WHERE id=1 FOR UPDATE');
 if(String(program?.parent_agent_id||'')!==(configuredNorthMainAgentId()))throw fail(409,'Confirm the configured North parent agent account before continuing');
 let current;
 if(assignment.appsubmit_source){
  const [[profile]]=await db.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=? FOR UPDATE',[ambassador.id]);
  current=appSubmitAssignment(activeAmbassador,program,profile);
 }else{
  const [[account]]=await db.query('SELECT * FROM north_subagent_accounts WHERE ambassador_id=? FOR UPDATE',[ambassador.id]);
  current=assignedNorthAgent(merchant,activeAmbassador,program,account);
 }
 const fields=['ambassador_id','parent_agent_id','north_agent_id','appsubmit_source'];
 if(fields.some(key=>nullable(assignment[key])!==nullable(current[key])||nullable(body[key])!==nullable(current[key]))||body.mid!==config.mid)throw fail(409,'The MID, ambassador, parent agent and North source must exactly match the saved assignment');
 const confirmation={...northAttributionBinding(merchant,config),provider_reference:reference,confirmed_by:req.user.id,confirmed_at:new Date().toISOString(),verification_source:source,api_verified:false};
 await put(db,'Merchant',{...merchant,north_referral_assignment:{...assignment,provider_verified:false,manual_confirmation:confirmation}},true);
 await db.query('UPDATE north_merchant_configs SET version=version+1,updated_by=? WHERE scope_key=?',[req.user.id,merchant.id]);
 await audit(db,req,'north.merchant_attribution.confirmed','Merchant',merchant.id,confirmation);
 return {success:true,verification_source:source,api_verified:false};
}
