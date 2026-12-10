import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fail} from './workflow-store.js';
import {cardPointeConfig} from './cardpointe-gateway-client.js';

export const CARDPOINTE_ENVIRONMENTS = Object.freeze(['sandbox','production']);
export function cardPointeEnvironment(value){
  if(!CARDPOINTE_ENVIRONMENTS.includes(value))throw fail(400,'Choose sandbox or production');
  return value;
}
const secret=value=>typeof value==='string'&&value.length>0&&value.length<=4096&&!/[\r\n\0]/.test(value);
export function safeSalesCode(value){
  if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(value))throw fail(400,'Use the provider-issued sales code');
  return value;
}
export function readCardPointeConfig(environment,{file=process.env.CARDPOINTE_CONFIG_FILE||'/home/.config/opentill/cardpointe.json',readFile=fs.readFileSync,realPath=fs.realpathSync,statFile=fs.statSync,platform=process.platform,webRoot=fileURLToPath(new URL('..',import.meta.url))}={}){
  cardPointeEnvironment(environment);
  let all;
  try{
    const outside=(target,root)=>{const relative=path.relative(root,target);return relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative);};
    const resolved=path.resolve(file);
    if(!path.isAbsolute(file)||!outside(resolved,path.resolve(webRoot)))throw Error('public path');
    const actual=realPath(resolved),actualRoot=realPath(path.resolve(webRoot)),stat=statFile(actual);
    if(!outside(actual,actualRoot)||!stat.isFile()||stat.size>131072)throw Error('private file required');
    if(platform!=='win32'&&((stat.mode&0o077)!==0||((stat.mode&0o700)!==0o600&&(stat.mode&0o700)!==0o400)))throw Error('private permissions required');
    const raw=readFile(actual,'utf8');if(Buffer.byteLength(raw)>131072)throw Error('size');all=JSON.parse(raw.replace(/^\uFEFF/,''));
    if(!all||all.version!==1||!all.environments||Array.isArray(all.environments))throw Error('schema');
  }catch(error){
    if(error.code==='ENOENT')return {environment,configured:false,sales_code:null,allowed_sales_codes:[],reason:'CardPointe credentials have not been configured on the server.'};
    throw fail(503,'CardPointe server configuration could not be loaded. Ask Super Admin to check its private configuration file.','CARDPOINTE_CONFIG');
  }
  const value=all.environments[environment];
  if(!value)return {environment,configured:false,sales_code:null,allowed_sales_codes:[],reason:'This CardPointe environment is not configured.'};
  const codes=value.allowed_sales_codes;
  if(!Array.isArray(codes)||codes.length>100||!codes.length)throw fail(503,'CardPointe authorized sales codes are not configured','CARDPOINTE_CONFIG');
  codes.forEach(safeSalesCode);safeSalesCode(value.sales_code);
  if(!codes.includes(value.sales_code))throw fail(503,'CardPointe agency sales code is not authorized','CARDPOINTE_CONFIG');
  return {...value,environment,configured:true,allowed_sales_codes:[...codes]};
}
export function cardPointeMerchantConfig(config,merchantId){
  const scoped=config.merchants?.[merchantId]||{};
  return {...config,gateway:scoped.gateway||config.gateway,terminal:scoped.terminal||config.terminal};
}
export function publicCardPointeConfig(config){
  const valid=type=>{try{cardPointeConfig({...config[type],environment:config.environment,merchantId:'100000000001'},type);return true;}catch{return false;}};
  const gateway=valid('gateway'),terminal=valid('terminal');
  // Authentication is only one part of CoPilot's separate partner API approval.
  const copilot=!!(secret(config.copilot?.username)&&secret(config.copilot?.password)&&secret(config.copilot?.clientSecret));
  return {environment:config.environment,sales_code:config.sales_code||null,allowed_sales_codes:config.allowed_sales_codes||[],
    copilot:{configured:copilot,reason:copilot?'Partner API contract and application requirements must be verified before automated submissions.':'A dedicated CoPilot API user and OAuth client secret are required.'},
    gateway:{configured:gateway,reason:gateway?'Verify the assigned MID with the Gateway before payment certification.':'Gateway site, username and password are required.'},
    terminal:{configured:terminal,reason:terminal?'A compatible device provisioned to the assigned MID and device testing are required.':'Integrated Terminal site and API key are required.'},
    payments_enabled:false,boarding_enabled:false};
}
