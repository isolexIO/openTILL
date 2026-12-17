import fs from 'node:fs';
import {northStore} from './north-store.js';
import {initializeCheckoutRegistry,checkoutSecret,linkedCheckout} from './north-certified-checkouts.js';
import {fail} from './workflow-store.js';
export const onboardingStatuses=new Set(['not_started','requested','in_review','approved','blocked']);
export function safeOnboardingUrl(value){if(!value)return null;let u;try{u=new URL(value);}catch{throw fail(400,'Use a valid North HTTPS onboarding link');}if(u.protocol!=='https:'||u.username||u.password||u.port||!['north.com','paymentshub.com','payanywhere.com'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d)))throw fail(400,'Onboarding links must use an official North HTTPS domain');return u.href;}
export async function initializeNorthConfig(){await initializeCheckoutRegistry(northStore);await northStore.query(`CREATE TABLE IF NOT EXISTS north_merchant_configs (
 scope_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 merchant_mid VARCHAR(100) NULL, checkout_id VARCHAR(150) NULL, profile_id VARCHAR(150) NULL,
 private_key_cipher TEXT NULL, environment VARCHAR(16) NOT NULL DEFAULT 'sandbox', currency CHAR(3) NOT NULL DEFAULT 'USD',
 enabled BOOLEAN NOT NULL DEFAULT FALSE, certified BOOLEAN NOT NULL DEFAULT FALSE,
 onboarding_status VARCHAR(30) NOT NULL DEFAULT 'not_started', onboarding_url VARCHAR(2000) NULL,
 approval_reference VARCHAR(250) NULL, version INT NOT NULL DEFAULT 1, updated_by CHAR(36) NULL,
 requested_at TIMESTAMP NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY north_unique_profile (checkout_id,profile_id), UNIQUE KEY north_unique_mid (merchant_mid)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);}
export function publicConfig(r){return r?{merchant_id:r.scope_key,mid:r.merchant_mid||'',checkoutId:r.checkout_id||'',profileId:r.profile_id||'',has_private_key:!!r.private_key_cipher,useCertifiedCheckout:linkedCheckout(r.private_key_cipher),environment:r.environment,currency:r.currency,enabled:!!r.enabled,certified:!!r.certified,onboardingStatus:r.onboarding_status,onboardingUrl:r.onboarding_url||'',approvalReference:r.approval_reference||'',version:r.version,requested_at:r.requested_at,updated_at:r.updated_at}:null;}
export async function loadNorthConfig(scope){
 const [[r]]=await northStore.query('SELECT * FROM north_merchant_configs WHERE scope_key=?',[scope]);
 if(r){const info=publicConfig(r);return {...info,privateKey:await checkoutSecret(northStore,r,info)};}
 let all={};try{all=JSON.parse(fs.readFileSync(process.env.NORTH_CONFIG_FILE||new URL('../config/north-payments.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));}catch(e){if(e.code!=='ENOENT')throw fail(503,'North payment configuration is unavailable');}
 return scope==='platform'?all.platform:all.merchants?.[scope];
}
export function northConfigurationReady(c,options={}){
 return typeof c?.privateKey==='string'&&!!c.privateKey.trim()&&northProfileReady(c,options);
}
export function northProfileReady(c,{requireEnabled=true}={}){
 const present=value=>typeof value==='string'&&value.trim().length>0;
 return !!(c&&present(c.mid)&&present(c.checkoutId)&&present(c.profileId)&&c.currency==='USD'&&c.environment==='production'&&c.certified===true&&c.onboardingStatus==='approved'&&present(c.approvalReference)&&(!requireEnabled||c.enabled===true));
}
export function validateConfigInput(body,old){
 const s=(key,max)=>{if(body[key]===undefined)return old?.[key]||'';if(typeof body[key]!=='string'||body[key].length>max||/[\r\n\0]/.test(body[key]))throw fail(400,'Invalid '+key);return body[key].trim();};
 const c={mid:s('mid',100),checkoutId:s('checkoutId',150),profileId:s('profileId',150),environment:s('environment',16)||'sandbox',currency:'USD',onboardingStatus:s('onboardingStatus',30)||'not_started',onboardingUrl:safeOnboardingUrl(s('onboardingUrl',2000)),approvalReference:s('approvalReference',250),privateKey:s('privateKey',4096),enabled:body.enabled===true,certified:body.certified===true};
 if(!['sandbox','production'].includes(c.environment)||!onboardingStatuses.has(c.onboardingStatus))throw fail(400,'Invalid North environment or onboarding status');
 if(c.environment==='production'&&c.certified&&(!c.approvalReference||c.onboardingStatus!=='approved'))throw fail(400,'Record North production approval and its reference before certification');
 if(c.enabled&&(!c.mid||!c.checkoutId||!c.profileId||!(c.privateKey||old?.has_private_key||body.useCertifiedCheckout===true)||!c.certified||c.environment!=='production'||c.onboardingStatus!=='approved'))throw fail(400,'Live activation requires the North merchant ID, credentials and recorded production approval');
 return c;
}
