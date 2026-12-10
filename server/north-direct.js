import crypto from 'node:crypto';
import {assertNoPendingSolanaPayment} from './north-payment-overlap.js';
import {northStore} from './north-store.js';
import {requireNorthConfig,callNorthApi} from './north-payments.js';
import {cents,verifiedReceipt} from './north-core.js';
import {fail} from './workflow-store.js';
import {requireNorthStorageConfig} from './north-storage-config.js';
import {requireNorthTerminalIntegration} from './north-terminal-policy.js';
export async function northServices(id){const [[r]]=await northStore.query('SELECT * FROM north_service_settings WHERE scope_key=?',[id]);return {recurring_approved:!!r?.recurring_approved,storage_approved:!!r?.storage_approved,terminal_approved:!!r?.terminal_approved,terminal_device_id:r?.terminal_device_id||null,approval_reference:r?.approval_reference||null};}
export async function directNorthPayment({id,kind='invoice',merchantId,amount,mode,source}){
 if(mode==='terminal')requireNorthTerminalIntegration();
 if(mode!=='recurring')throw fail(400,'Invalid North channel');
 const c=mode==='recurring'&&source?.source_type==='STORAGE'?await requireNorthStorageConfig(merchantId):await requireNorthConfig(merchantId),s=await northServices(merchantId),total=cents(amount);
 if(!s.recurring_approved)throw fail(503,'This North payment channel is awaiting configuration and certification');
 if(source?.source_type==='STORAGE'&&!s.storage_approved)throw fail(503,'North STORAGE enrollment is awaiting separate merchant certification','NORTH_STORAGE_NOT_APPROVED');
 if(mode==='recurring'&&(!source||source.merchant_id!==merchantId||source.config_scope!==merchantId||source.checkout_id!==c.checkoutId||source.profile_id!==c.profileId||source.state!=='approved'||!source.receipt_reference))throw fail(403,'Saved payment source does not belong to this merchant');
 await assertNoPendingSolanaPayment({kind,id,merchantId,amount});
 const target=kind+':'+id,attempt=crypto.randomUUID();
 await northStore.query('INSERT IGNORE INTO north_payment_attempts (id,target_key,merchant_id,config_scope,checkout_id,profile_id,amount_cents) VALUES (?,?,?,?,?,?,?)',[attempt,target,merchantId,merchantId,c.checkoutId,c.profileId,total]);
 const [[a]]=await northStore.query('SELECT * FROM north_payment_attempts WHERE target_key=?',[target]);
 if(a.merchant_id!==merchantId||Number(a.amount_cents)!==total||a.checkout_id!==c.checkoutId||a.profile_id!==c.profileId)throw fail(403,'Payment attempt amount or merchant mismatch');
 if(a.id!==attempt){if(a.state==='approved')return {status:'paid',reference:a.receipt_reference,session_id:a.id};if(a.state==='declined')return {status:'declined',session_id:a.id};throw fail(409,'This payment needs reconciliation; no second request was sent');}
 const ref=attempt.replaceAll('-','').slice(0,25),body={payment_method:'credit',amount:total/100,currency_code:'840',verbose_response:'Y',invoice_nbr:ref,order_nbr:ref,orig_auth_guid:source.receipt_reference,aci_ext:'RB',industry_type:'E'};
 try{const result=await callNorthApi(c,'/api/payments/token/sale',{method:'POST',body,secondary:true,timeoutMs:15000});
 const b=result.body||result;let receipt;try{receipt=verifiedReceipt({status:b.auth_resp==='00'?'Approved':'Declined',body:b},total);}catch{throw fail(409,'North returned an incomplete or partial payment; reconcile before retrying');}
 if(!receipt){if(typeof b.auth_resp!=='string'||!b.auth_resp||b.auth_resp==='10')throw fail(409,'North transaction result needs reconciliation');await northStore.query('UPDATE north_payment_attempts SET state=? WHERE id=?',['declined',a.id]);return {status:'declined',session_id:a.id};}
 await northStore.query('UPDATE north_payment_attempts SET state=?,receipt_reference=? WHERE id=?',['approved',receipt.reference,a.id]);return {status:'paid',reference:receipt.reference,session_id:a.id};
 }catch(e){await northStore.query('UPDATE north_payment_attempts SET state=? WHERE id=? AND state<>?',['uncertain',a.id,'approved']);throw e;}
}
