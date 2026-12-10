import {configuredNorthMainAgentId} from './north-agent-config.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fail} from './workflow-store.js';
import {normalizeBoardingBusiness,validateBoardingEdgeProgram} from '../shared/north-boarding-requirements.mjs';

// North Merchant Boarding 1.54.1. These are distinct from checkout credentials.
// The published response schema leaves `data` untyped. Field paths/status values
// must be confirmed against North's issued contract before this adapter is enabled.
const environments = {
  sandbox: {auth:'https://api-auth.paymentshub.dev/oauth/token',api:'https://boarding-api.paymentshub.dev'},
  production: {auth:'https://api-auth.paymentshub.com/oauth/token',api:'https://boarding-api.paymentshub.com'},
};
const scalar = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\r\n\0]/.test(value);
const agentId = value => /^\d{1,12}$/.test(String(value ?? ''));
const safePath = value => typeof value === 'string' && value.length <= 150 && value.split('.').every(part=>/^[A-Za-z][A-Za-z0-9_]*$/.test(part)&&!['prototype','constructor','__proto__'].includes(part));
const requiredFields = ['externalKey','agent','applicationStatus','underwritingStatus','mid'];
const optionalFields = ['merchantSigned','readyForMerchant','readyForUnderwriting','enrollmentUrl'];
function valueAt(object, fieldPath) {
  if (!safePath(fieldPath)) return undefined;
  return fieldPath.split('.').reduce((value,key)=>value&&typeof value==='object'&&Object.hasOwn(value,key)?value[key]:undefined,object);
}
function contractValid(contract) {
  return !!(contract?.verified === true && scalar(contract.reference) && contract.reference.length <= 250 &&
    requiredFields.every(key=>safePath(contract.fields?.[key])) &&
    optionalFields.every(key=>contract.fields?.[key] == null || safePath(contract.fields[key])) &&
    (contract.validationReadyPath == null || safePath(contract.validationReadyPath)) &&
    Array.isArray(contract.approvedUnderwritingStatuses) && contract.approvedUnderwritingStatuses.length>0 &&
    contract.approvedUnderwritingStatuses.length<=20 && contract.approvedUnderwritingStatuses.every(x=>scalar(x)&&x.length<=100));
}
const equipmentTypeValue=value=>(typeof value==='string'&&scalar(value)&&value.length<=100)||(Number.isSafeInteger(value)&&value>=0);
const equipmentTypeList=value=>Array.isArray(value)&&value.length<=100&&value.every(equipmentTypeValue)&&new Set(value).size===value.length;
function submissionContractValid(contract) {
  return !!(contract?.verified===true && scalar(contract.reference) && contract.reference.length<=250 &&
    safePath(contract.businessPath) &&
    ['isFlatRatePricing','edgeProgramFee'].every(key=>safePath(contract.pricingFields?.[key])) &&
    (contract.equipmentItemsPath==='$'||safePath(contract.equipmentItemsPath)) &&
    safePath(contract.equipmentTypePath) &&
    equipmentTypeList(contract.terminalEquipmentTypes) && contract.terminalEquipmentTypes.length>0 &&
    equipmentTypeList(contract.nonTerminalEquipmentTypes) &&
    !contract.terminalEquipmentTypes.some(type=>contract.nonTerminalEquipmentTypes.includes(type)) &&
    ['isEdgeProgramEnabled','isCashDiscountProgramEnabled'].every(key=>safePath(contract.equipmentFields?.[key])));
}
const requirementCodes=new Set(['NORTH_BOARDING_BUSINESS_DATE','NORTH_BOARDING_BILLING_DISTRIBUTION','NORTH_BOARDING_PROCESSING_HISTORY','NORTH_BOARDING_EDGE_FEE','NORTH_BOARDING_PRICING_UNVERIFIED','NORTH_BOARDING_APPLICATION_NOT_READY']);
export function validateBoardingConfig(raw) {
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const environment = Object.hasOwn(environments,c.environment)?c.environment:'sandbox';
  const agent = agentId(c.agent_id)?String(c.agent_id):'';
  const credentialsReady = c.product==='merchant_boarding' && Object.hasOwn(environments,c.environment) && !!agent &&
    ['client_id','client_secret','origin'].every(key=>scalar(c[key]));
  const approved = scalar(c.approval_reference) && c.approval_reference.length<=250 &&
    (environment==='production'?c.production_approved===true&&!!configuredNorthMainAgentId()&&agent===configuredNorthMainAgentId():c.sandbox_authorized===true);
  const submissionContractReady = submissionContractValid(c.submission_contract);
  const contractReady = contractValid(c.response_contract)&&submissionContractReady;
  const allowedAgents = Array.isArray(c.allowed_agent_ids) && c.allowed_agent_ids.length<=1000 && c.allowed_agent_ids.every(agentId)?c.allowed_agent_ids.map(String):[];
  return {...c,environment,agent,approved:!!approved,credentialsReady:!!credentialsReady,contractReady,submissionContractReady,
    enabled:c.enabled===true,allowedAgents:[...new Set([agent,...allowedAgents].filter(Boolean))],
    // There is no documented AppSubmit source parameter in the current create API.
    // Do not confuse its profile suffix with a plan, group or agent ID.
    appsubmitSupported:false,
    reason:!credentialsReady?'North Merchant Boarding credentials are not configured.':!approved?'North Boarding approval has not been recorded.':!contractReady?'North must confirm the application, business, pricing and equipment response fields before automation can be enabled.':c.enabled!==true?'North Boarding automation is disabled in the private configuration.':null};
}
export function publicBoardingConfig(config) {
  const c=config||validateBoardingConfig(null);
  return {environment:c.environment,agent_id:c.agent||null,approved:!!c.approved,has_credentials:!!c.credentialsReady,
    contract_ready:!!c.contractReady,submission_contract_ready:!!c.submissionContractReady,ready:!!(c.credentialsReady&&c.contractReady&&c.approved&&c.enabled),
    appsubmit_supported:!!c.appsubmitSupported,reason:c.reason||null};
}
export async function loadBoardingConfig({file=process.env.NORTH_BOARDING_CONFIG_FILE}={}) {
  if(!file)return validateBoardingConfig(null);
  try {
    const resolved=await fs.realpath(file),stat=await fs.stat(resolved);
    if(!stat.isFile()||stat.size>50000||resolved.split(path.sep).some(part=>['public','dist'].includes(part.toLowerCase()))||(process.platform!=='win32'&&(stat.mode&0o077)))throw Error('private');
    return validateBoardingConfig(JSON.parse((await fs.readFile(resolved,'utf8')).replace(/^\uFEFF/,'')));
  } catch {
    return {...validateBoardingConfig(null),reason:'North Boarding private configuration is unavailable. Contact Super Admin.'};
  }
}
// Connectivity is deliberately independent of application approval/mappings:
// this can diagnose issued credentials while enrollment remains disabled.
// It never creates, emails, validates or submits a merchant application.
export async function checkBoardingConnection(config,{transport=fetch,now=()=>new Date()}={}) {
  const c=validateBoardingConfig(config);
  const result={environment:c.environment,agent_id:c.agent||null,checked_at:now().toISOString(),
    authenticated:false,auth_status:null,plans_reachable:false,plans_status:null,
    message:'North Merchant Boarding credentials are not configured.'};
  if(!c.credentialsReady)return result;
  const urls=environments[c.environment];
  const headers={Accept:'application/json','Content-Type':'application/json','n-partner-identity-origin':c.origin};
  async function readJson(response) {
    const raw=await response.text();
    if(raw.length>2_000_000)throw Error('limit');
    return JSON.parse(raw);
  }
  try {
    const auth=await transport(urls.auth,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers,
      body:JSON.stringify({grant_type:'client_credentials',scope:'all',client_id:c.client_id,client_secret:c.client_secret})});
    result.auth_status=auth.status;
    if(!auth.ok){
      result.message=auth.status===401||auth.status===403?'North rejected Merchant Boarding authentication. Ask North to confirm the issued credentials and partner-origin access.':'North Merchant Boarding authentication is temporarily unavailable.';
      return result;
    }
    const body=await readJson(auth),token=body?.access_token;
    if(typeof token!=='string'||token.length>16000||!/^[\x21-\x7e]+$/.test(token)){
      result.message='North authentication did not return a valid access token.';return result;
    }
    result.authenticated=true;
    const plans=await transport(urls.api+'/enroll/plan/list-all-by-agent/'+encodeURIComponent(c.agent),{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{...headers,Authorization:'Bearer '+token}});
    result.plans_status=plans.status;
    if(!plans.ok){
      result.message=plans.status===401||plans.status===403?'Authentication succeeded, but North rejected plan access for the configured agent. Ask North to confirm the client and agent affiliation.':'Authentication succeeded, but North plan access could not be confirmed.';
      return result;
    }
    const payload=await readJson(plans);
    // No plan array path or financial fields are assumed from an untyped schema.
    if(!payload||typeof payload!=='object'||payload.success===false){
      result.message='Authentication succeeded, but North did not confirm plan access.';return result;
    }
    result.plans_reachable=true;
    result.message='Authentication and agent plan access succeeded. This does not enable onboarding or confirm underwriting, response mappings, or live approval.';
    return result;
  }catch{
    result.message=result.authenticated?'Authentication succeeded, but the plan response could not be verified.':'North authentication did not return a usable response. Retry the connection check.';
    return result;
  }
}
export function parseBoardingApplication(body,config,{externalKey,expectedAgent}={}) {
  if(!config.contractReady||body?.success!==true||!body.data||typeof body.data!=='object'||Array.isArray(body.data))throw fail(502,'North returned an unverified application response','NORTH_BOARDING_CONTRACT');
  const fields=config.response_contract.fields,d=body.data,get=key=>valueAt(d,fields[key]);
  const key=get('externalKey'),agent=get('agent');
  if(typeof key!=='string'||key!==externalKey||!agentId(agent)||!config.allowedAgents.includes(String(agent))||(expectedAgent!=null&&String(agent)!==String(expectedAgent)))throw fail(409,'North application identity or agent did not match the reserved application','NORTH_BOARDING_BINDING');
  const applicationStatus=get('applicationStatus'),underwritingStatus=get('underwritingStatus');
  if(!scalar(applicationStatus)||applicationStatus.length>100||!scalar(underwritingStatus)||underwritingStatus.length>100)throw fail(502,'North application status was not recognized','NORTH_BOARDING_CONTRACT');
  const rawMid=get('mid');
  // Require a string: numeric MIDs can silently lose leading zeroes/precision.
  if(rawMid!=null&&rawMid!==''&&(typeof rawMid!=='string'||!/^\d{1,30}$/.test(rawMid)))throw fail(502,'North returned an invalid merchant ID','NORTH_BOARDING_CONTRACT');
  let enrollmentUrl=null;
  const rawUrl=get('enrollmentUrl');
  if(rawUrl){
    let u;try{u=new URL(rawUrl);}catch{throw fail(502,'North returned an invalid enrollment link');}
    const allowed=config.environment==='production'?['apply.paymentshub.com']:['apply.paymentshub.dev'];
    if(u.protocol!=='https:'||u.username||u.password||u.port||!allowed.includes(u.hostname))throw fail(502,'North returned an unexpected enrollment destination');
    enrollmentUrl=u.href;
  }
  return {externalKey:key,agent:String(agent),applicationStatus,underwritingStatus,mid:rawMid||null,
    approved:config.response_contract.approvedUnderwritingStatuses.includes(underwritingStatus),
    merchantSigned:get('merchantSigned')===true,readyForMerchant:get('readyForMerchant')===true,
    readyForUnderwriting:get('readyForUnderwriting')===true,enrollmentUrl,bindingVerified:false};
}
export function createBoardingClient(config,{transport=fetch,today=()=>new Date().toISOString().slice(0,10)}={}) {
  if(!publicBoardingConfig(config).ready)throw fail(503,config.reason||'North Boarding automation is unavailable','NORTH_BOARDING_UNAVAILABLE');
  const urls=environments[config.environment];
  async function request(url,method,body,token,{statusOnly=false}={}) {
    let response;
    try{response=await transport(url,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json','Content-Type':'application/json','n-partner-identity-origin':config.origin,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});}
    catch{throw Object.assign(fail(503,'North Boarding did not return a confirmed response','NORTH_BOARDING_UNCERTAIN'),{uncertain:method!=='GET'});}
    if(!response.ok){
      // Never propagate response bodies: North may echo credentials or KYC data.
      const status=response.status;
      throw Object.assign(fail(status===401||status===403?503:status===404?404:status===422?422:502,status===401||status===403?'North Boarding API access was rejected. Contact North to confirm credentials and partner-origin access.':status===404?'North application was not found.':'North Boarding could not complete this operation.','NORTH_BOARDING_PROVIDER'),{providerStatus:status,uncertain:method!=='GET'&&status>=500});
    }
    // Merchant validation documents readiness by HTTP 200, not a JSON field.
    if(statusOnly){
      if(response.status!==200)throw fail(502,'North did not confirm that the application can be sent','NORTH_BOARDING_CONTRACT');
      return {success:true};
    }
    try {
      const raw=await response.text();
      if(raw.length>2_000_000)throw Error('limit');
      return JSON.parse(raw);
    } catch {throw Object.assign(fail(502,'North Boarding returned an unreadable response','NORTH_BOARDING_CONTRACT'),{uncertain:method!=='GET'});}
  }
  async function token() {
    const auth=await request(urls.auth,'POST',{grant_type:'client_credentials',scope:'all',client_id:config.client_id,client_secret:config.client_secret});
    if(typeof auth?.access_token!=='string'||auth.access_token.length>16000||!/^[\x21-\x7e]+$/.test(auth.access_token))throw fail(502,'North authentication did not return a valid token');
    return auth.access_token;
  }
  async function api(method,route,body) {
    let auth;
    try{auth=await token();}catch(error){error.uncertain=false;throw error;}
    const result=await request(urls.api+route,method,body,auth);
    if(result?.success!==true)throw Object.assign(fail(502,'North did not confirm this application operation','NORTH_BOARDING_UNCERTAIN'),{uncertain:method!=='GET'});
    return result;
  }
  function keyPath(key){if(typeof key!=='string'||!/^[A-Za-z0-9]{1,50}$/.test(key))throw fail(400,'Invalid North application key');return encodeURIComponent(key);}
  async function getApplication(externalKey) {
    const body=await api('GET','/enroll/application/key/'+keyPath(externalKey));
    const result=parseBoardingApplication(body,config,{externalKey});
    if(result.mid&&result.approved){
      const crosscheck=await api('GET','/enroll/application/mid/'+encodeURIComponent(result.mid));
      const verified=parseBoardingApplication(crosscheck,config,{externalKey,expectedAgent:result.agent});
      if(verified.mid!==result.mid||!verified.approved)throw fail(409,'North merchant ID lookup does not match the approved application','NORTH_BOARDING_BINDING');
      result.bindingVerified=true;
    }
    return result;
  }
  async function validateApplication(key,{expectedAgent}={}) {
    const encoded=keyPath(key),contract=config.submission_contract;
    const source=await api('GET','/enroll/application/key/'+encoded);
    const application=parseBoardingApplication(source,config,{externalKey:key,expectedAgent});
    try {
      // The response mapping is private and provider-confirmed. Retain only a
      // validation outcome; never return North's business/KYC response to UI.
      normalizeBoardingBusiness(valueAt(source.data,contract.businessPath),{today:today()});
      const [pricing,equipment]=await Promise.all([
        api('GET','/enroll/application/pricing/key/'+encoded),
        api('GET','/enroll/application/equipment/key/'+encoded),
      ]);
      const items=contract.equipmentItemsPath==='$'?equipment.data:valueAt(equipment.data,contract.equipmentItemsPath);
      validateBoardingEdgeProgram({
        isFlatRatePricing:valueAt(pricing.data,contract.pricingFields.isFlatRatePricing),
        edgeProgramFee:valueAt(pricing.data,contract.pricingFields.edgeProgramFee),
        equipment:Array.isArray(items)&&items.length<=500?items.map(item=>{
          const type=valueAt(item,contract.equipmentTypePath);
          // Unknown types are not implicitly nonterminals. The two type sets
          // must come from North-confirmed response evidence, like the paths.
          const isTerminal=contract.terminalEquipmentTypes.includes(type)?true:contract.nonTerminalEquipmentTypes.includes(type)?false:undefined;
          return {isTerminal,
            isEdgeProgramEnabled:valueAt(item,contract.equipmentFields.isEdgeProgramEnabled),
            isCashDiscountProgramEnabled:valueAt(item,contract.equipmentFields.isCashDiscountProgramEnabled)};
        }):null,
      });
    } catch(error) {
      if(requirementCodes.has(error?.code))return {success:true,readyForUnderwriting:false,issues:[error.code]};
      throw error;
    }
    if(application.approved||application.mid||!application.merchantSigned||!application.readyForUnderwriting)return {success:true,readyForUnderwriting:false,issues:['NORTH_BOARDING_APPLICATION_NOT_READY']};
    const result=await api('GET','/enroll/application/validate/'+encoded);
    const ready=valueAt(result,config.response_contract.validationReadyPath)===true;
    return {success:true,readyForUnderwriting:ready,issues:ready?[]:['NORTH_BOARDING_APPLICATION_NOT_READY']};
  }
  return {
    getApplication,
    async createApplication({externalKey,agent,planId,applicationName,contact,appsubmitSource,business}) {
      keyPath(externalKey);
      if(appsubmitSource)throw fail(409,'Use the assigned AppSubmit link until North confirms automatic AppSubmit source mapping');
      if(!agentId(agent)||!config.allowedAgents.includes(String(agent))||!Number.isSafeInteger(Number(planId))||Number(planId)<=0||!scalar(applicationName)||applicationName.length>255)throw fail(400,'Invalid North application setup');
      let normalizedBusiness;
      try{normalizedBusiness=normalizeBoardingBusiness(business,{today:today()});}
      catch(error){throw fail(400,error.message,error.code);}
      const body={agent:Number(agent),applicationName,externalKey,plan:{planId:Number(planId)},business:normalizedBusiness};
      if(contact){
        if(!scalar(contact.firstName)||contact.firstName.length>100||!scalar(contact.lastName)||contact.lastName.length>100||!scalar(contact.email)||contact.email.length>254||!/^\S+@\S+\.\S+$/.test(contact.email))throw fail(400,'The merchant must supply a valid contact name and email');
        body.principals=[{firstName:contact.firstName,lastName:contact.lastName,email:contact.email}];
      }
      await api('POST','/enroll/application',body);return {success:true};
    },
    async sendApplication(key){
      const encoded=keyPath(key);
      try {
        const auth=await token();
        await request(urls.api+'/enroll/application/merchant/validate/key/'+encoded,'GET',undefined,auth,{statusOnly:true});
      }catch(error){
        throw Object.assign(fail(error.status||502,'North could not confirm the application is ready to email. Complete the application requirements and retry.',
          error.providerStatus===422?'NORTH_BOARDING_MERCHANT_NOT_READY':error.code||'NORTH_BOARDING_PROVIDER'),
          {providerStatus:error.providerStatus,sendNotDispatched:true,uncertain:false});
      }
      await api('PUT','/enroll/application/merchant/send/key/'+encoded);return {success:true};
    },
    validateApplication,
    async submitApplication(key,{expectedAgent}={}){
      if(!agentId(expectedAgent)||!config.allowedAgents.includes(String(expectedAgent)))throw fail(409,'The reserved North agent is required for submission','NORTH_BOARDING_BINDING');
      // Recheck North's effective application immediately before the write. A
      // failed read-only preflight is explicitly distinguishable from any
      // uncertain submission; the flag is never attached after PUT dispatch.
      try {
        const validation=await validateApplication(key,{expectedAgent});
        if(!validation.readyForUnderwriting)throw fail(422,'Complete the required North application details before submitting.',validation.issues[0]);
      }catch(error){
        if(error?.code==='NORTH_BOARDING_BINDING')throw error;
        throw Object.assign(fail(422,'North application requirements could not be verified. Review the application before submitting.',requirementCodes.has(error?.code)?error.code:'NORTH_BOARDING_PRICING_UNVERIFIED'),{submissionNotDispatched:true,uncertain:false});
      }
      await api('PUT','/enroll/application/submit/'+keyPath(key));return {success:true};
    },
  };
}
