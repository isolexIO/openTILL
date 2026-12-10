import fs from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
const auth='https://api-auth.paymentshub.dev/oauth/token',api='https://boarding-api.paymentshub.dev';
export function validateSandboxConfig(c){
 if(!c||c.environment!=='sandbox'||c.product!=='merchant_boarding'||!(c.credentials_replaced===true||c.existing_sandbox_explicitly_authorized===true))throw Error('An authorized Merchant Boarding sandbox credential file is required');
 for(const key of ['client_id','client_secret','origin'])if(typeof c[key]!=='string'||!c[key].trim()||c[key].length>4096||/[\r\n\0]/.test(c[key]))throw Error('Sandbox credential fields are missing or invalid');
 if(!/^\d{1,12}$/.test(String(c.agent_id)))throw Error('North-issued sandbox agent ID is required');
 return c;
}
export async function checkSandbox(raw,{transport=fetch}={}){
 const c=validateSandboxConfig(raw),checks=[];
 async function request(url,options){
  let response;try{response=await transport(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw Error('Sandbox connection failed; no credential values were logged');}
  if(!response.ok)return {ok:false,status:response.status};
  try{return {ok:true,status:response.status,data:await response.json()};}catch{return {ok:false,status:response.status,invalid_json:true};}
 }
 const r=await request(auth,{method:'POST',headers:{'Content-Type':'application/json','n-partner-identity-origin':c.origin},body:JSON.stringify({grant_type:'client_credentials',scope:'all',client_id:c.client_id,client_secret:c.client_secret})});
 const token=r.data?.access_token;
 if(!r.ok||typeof token!=='string'||token.length>16000||/[^\x21-\x7e]/.test(token))return {environment:'sandbox',product:'merchant_boarding',checks:[{name:'OAuth authentication',passed:false,http_status:r.status}],provider_tested:false};
 checks.push({name:'OAuth authentication',passed:true,http_status:r.status});
 for(const [name,p] of [['Agent application templates','/enroll/plan/list-all-by-agent/'+c.agent_id],['Agent groups','/enroll/agent/'+c.agent_id+'/group/list'],['Merchant category codes','/enroll/mcc/list'],['Application document types','/enroll/document/type/list']]){
  const out=await request(api+p,{method:'GET',headers:{Authorization:'Bearer '+token,'n-partner-identity-origin':c.origin,Accept:'application/json'}});
  checks.push({name,passed:out.ok,http_status:out.status});
 }
 return {environment:'sandbox',product:'merchant_boarding',provider_tested:true,passed:checks.every(x=>x.passed),checks,application_submitted:false,payment_attempted:false};
}
export async function loadPrivateConfig(file){
 const resolved=await fs.realpath(file),parts=resolved.split(path.sep);if(parts.includes('public')||parts.includes('dist'))throw Error('Keep sandbox credentials outside public directories');
 const stat=await fs.stat(resolved);if(!stat.isFile()||stat.size>20000||(process.platform!=='win32'&&(stat.mode&0o077)))throw Error('Sandbox credential file must be owner-readable only (chmod 600)');
 return validateSandboxConfig(JSON.parse(await fs.readFile(resolved,'utf8')));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const file=process.env.NORTH_SANDBOX_CREDENTIAL_FILE;if(!file)throw Error('Set NORTH_SANDBOX_CREDENTIAL_FILE to the private replacement credential file');const result=await checkSandbox(await loadPrivateConfig(file));console.log(JSON.stringify(result,null,2));if(!result.passed)process.exitCode=1;}catch{console.error('Sandbox preflight could not run. Check the private replacement credential file and North sandbox access. No live payment or application was submitted.');process.exitCode=1;}
}
