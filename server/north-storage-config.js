import fs from 'node:fs';
import {requireNorthConfig} from './north-payments.js';
import {fail} from './workflow-store.js';

const unavailable=()=>fail(503,'A separate merchant-bound North Fields checkout is required for saved-card enrollment.','NORTH_STORAGE_NOT_CONFIGURED');
const present=v=>typeof v==='string'&&v.trim().length>0&&!/[\r\n\0]/.test(v);
function readAll(){
 if(!process.env.NORTH_STORAGE_CONFIG_FILE)throw unavailable();
 try{const all=JSON.parse(fs.readFileSync(process.env.NORTH_STORAGE_CONFIG_FILE,'utf8').replace(/^\uFEFF/,''));if(!all?.merchants||typeof all.merchants!=='object'||Array.isArray(all.merchants))throw unavailable();return all.merchants;}catch{throw unavailable();}
}
export function validateNorthStorageConfig(config,primary,merchantId,{confirming=false,all={}}={}){
 if(!config||config.merchantId!==merchantId||!present(config.mid)||config.mid!==primary?.mid||!present(config.checkoutId)||!present(config.profileId)||!present(config.privateKey)||config.type!=='fields'||config.currency!=='USD'||config.environment!=='production'||config.environment!==primary?.environment||config.primaryCheckoutId!==primary?.checkoutId||config.primaryProfileId!==primary?.profileId||config.checkoutId===primary?.checkoutId)throw unavailable();
 // One merchant's profile must never be reused to store/charge another's card.
 if(Object.entries(all).some(([scope,c])=>scope!==merchantId&&(c?.checkoutId===config.checkoutId||c?.profileId===config.profileId||c?.mid===config.mid)))throw unavailable();
 if(!confirming&&(config.enabled!==true||config.certified!==true||!present(config.approvalReference)))throw unavailable();
 return config;
}
export async function requireNorthStorageConfig(merchantId,confirming=false){
 // Preserve live merchant, attribution, gateway and global payment controls.
 // Only read-only reconciliation is allowed after a channel is paused.
 const primary=await requireNorthConfig(merchantId,confirming),all=readAll();
 return validateNorthStorageConfig(all[merchantId],primary,merchantId,{confirming,all});
}
export async function northStorageReadiness(merchantId){
 let configured=false;
 try{const all=readAll(),c=all[merchantId];configured=!!(present(c?.privateKey)&&present(c?.checkoutId)&&present(c?.profileId));await requireNorthStorageConfig(merchantId);return {storage_configured:configured,storage_configuration_ready:true,storage_reason:null};}
 catch{return {storage_configured:configured,storage_configuration_ready:false,storage_reason:'Configure and certify a separate North Fields checkout for this merchant before enabling saved-card enrollment.'};}
}
