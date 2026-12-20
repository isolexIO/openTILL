import {appSubmitAssignment} from './appsubmit-policy.js';
import {resolveReferral,assignedNorthAgent} from './merchant-referral.js';
import {Router} from 'express';
import pool from './db.js';
import {northStore} from './north-store.js';
import {requireAuth} from './auth.js';
import {scope,get,text,fail,route,throttle,transaction,parse} from './workflow-store.js';
import {recordNorthAttribution,northAttributionStatus} from './north-attribution.js';
import {northReadiness} from './north-payments.js';
import {publicConfig,validateConfigInput} from './north-config.js';
import {listCheckouts,registerCheckout,merchantCipher,persistNorthMerchant,verifiedAdmin} from './north-certified-checkouts.js';
import {getCardGateways} from './card-gateways.js';
import {getPaymentAvailability} from './payment-availability.js';
import {merchantCurrency} from '../shared/currency.js';
import {northProfileReady} from './north-config.js';
const router=Router(),superRoles=new Set(['root_admin','super_admin']);
function superAdmin(req,res,next){if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.user?.is_impersonating||req.user?.demo_session||parse(req.user?.profile).is_demo||!superRoles.has(req.user?.role))return res.status(403).json({error:'Super Admin permission required outside demo and merchant sessions'});next();}
function merchantId(req){const id=text(req.body?.merchant_id,100);if(!/^[A-Za-z0-9_-]{1,100}$/.test(id))throw fail(400,'Valid merchant ID required');return id;}
async function merchant(req,id,allowDemo=false){scope(req,'merchant',id);const m=await get(pool,'Merchant',id);if(!m)throw fail(404,'Merchant not found');if(m.is_demo===true&&!allowDemo)throw fail(409,'North setup requires a live merchant account; demo merchants cannot open payment processing accounts');return m;}
router.post('/api/functions/registerNorthCertifiedCheckout',requireAuth,superAdmin,throttle(5),
 route(req=>transaction(northStore,db=>registerCheckout(db,req))));
router.post('/api/functions/getNorthAdminOverview',requireAuth,superAdmin,route(async()=>{
 const [rows]=await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Merchant' ORDER BY created_at DESC LIMIT 2000");
 const [configs]=await northStore.query('SELECT * FROM north_merchant_configs');const map=new Map(configs.map(c=>[c.scope_key,publicConfig(c)]));
 const [checkouts,gateways,availability]=await Promise.all([listCheckouts(),getCardGateways(),getPaymentAvailability()]);
 const gateway_enabled=gateways.gateways.some(g=>g.id==='north'&&g.enabled),cards_available=availability.card==='available';
 return {success:true,checkouts,gateway_enabled,cards_available,merchants:rows.map(r=>{const m=typeof r.record_json==='string'?JSON.parse(r.record_json):r.record_json;
 const c=map.get(r.id),verified=northAttributionStatus(m,c||null).verified;
 const profile_configured=!!(c&&c.has_private_key&&(!c.useCertifiedCheckout||checkouts.some(k=>k.checkoutId===c.checkoutId))&&
   northProfileReady(c,{requireEnabled:false}));
 const setup_status=!c?.mid?'MID required':!c?.profileId?'Profile ID required':!profile_configured?'Production approval or credentials required':
   m.status!=='active'||m.is_demo||merchantCurrency(m)!=='USD'?'Active USD merchant required':!verified?'Confirm attribution':
   !c.enabled?'Merchant disabled':!gateway_enabled?'Gateway paused':!cards_available?'Cards paused':'Configured';
 return {id:r.id,setup_status,business_name:m.business_name||m.display_name||r.id,status:m.status,ambassador_id:m.ambassador_id||m.dealer_id||null,north_referral_assignment:m.north_referral_assignment||null,attribution_status:northAttributionStatus(m,map.get(r.id)||null),is_demo:m.is_demo===true,config:map.get(r.id)||null};}).filter(m=>!m.is_demo)};
}));
router.post('/api/functions/saveNorthMerchantConfig',requireAuth,superAdmin,throttle(20),route(async req=>{
 const id=merchantId(req);if(id==='platform')throw fail(403,'North handles merchant customer payments. Use the support invoice for platform payments.');await merchant(req,id);
 const db=await northStore.getConnection();try{await db.beginTransaction();
 await verifiedAdmin(db,req);
 const lockedMerchant=await get(db,'Merchant',id,true);if(!lockedMerchant||lockedMerchant.id!==id||lockedMerchant.is_demo===true)throw fail(409,'Choose a live merchant');
 const [[row]]=await db.query('SELECT * FROM north_merchant_configs WHERE scope_key=? FOR UPDATE',[id]),old=publicConfig(row);
 if((row&&row.scope_key!==id)||Number(req.body.version||0)!==Number(old?.version||0))throw fail(409,'North settings changed. Reload before saving');
 const c=validateConfigInput(req.body,old);
 if(c.enabled&&(lockedMerchant.status!=='active'||merchantCurrency(lockedMerchant)!=='USD'||lockedMerchant.demo_session_id||lockedMerchant.is_deleted||!northAttributionStatus(lockedMerchant,c).verified))throw fail(409,'An active USD merchant and recorded North confirmation of the exact MID and referring ambassador assignment are required before activation');
 if(!row||(row.checkout_id!== (c.checkoutId||null)||row.profile_id!==(c.profileId||null)||row.environment!==c.environment||row.merchant_mid!==(c.mid||null))){const [[a]]=await db.query('SELECT id FROM north_payment_attempts WHERE config_scope=? LIMIT 1',[id]);if(a)throw fail(409,'Existing payments must be reconciled before changing the North merchant profile or environment');}
 if(c.environment==='production'&&c.enabled&&req.body.productionProfileConfirmed!==true)
   throw fail(409,'Confirm the live MID and production Profile ID assigned by North.');
 const cipher=await merchantCipher(db,id,c,row,req.body);
 await persistNorthMerchant(db,id,c,cipher,row,req.user.id);
 await db.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[req.user.id,'north.configuration.updated','Merchant',id,req.ip,JSON.stringify({enabled:c.enabled,environment:c.environment,certified:c.certified,onboarding_status:c.onboardingStatus,key_replaced:!!c.privateKey,certified_checkout_link:req.body.useCertifiedCheckout===true,production_profile_confirmed:req.body.productionProfileConfirmed===true})]);
 await db.commit();return {success:true};
 }catch(e){await db.rollback();if(e.code==='ER_DUP_ENTRY')throw fail(409,'This North MID or checkout/profile is already assigned to another account');throw e;}finally{db.release();}
}));
router.post('/api/functions/recordNorthMerchantAttribution',requireAuth,superAdmin,throttle(20),route(req=>transaction(northStore,db=>recordNorthAttribution(req,db))));
router.post('/api/functions/requestNorthOnboarding',requireAuth,throttle(5),route(async req=>{
 if(req.merchantPreview&&!req.northMerchantSessionAuthorized)throw fail(403,'Use the dedicated audited North setup workflow');
 const id=merchantId(req);await merchant(req,id);if(!superRoles.has(req.user.role)&&!['merchant_owner','merchant_admin'].includes(req.user.role))throw fail(403,'Merchant owner or administrator permission required');
 const readiness=await northReadiness(id);if(readiness.configured)throw fail(409,'North credentials are already configured. Contact your administrator for onboarding changes');
 const db=await northStore.getConnection();try{await db.beginTransaction();
 const [[entity]]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? FOR UPDATE",[id]);
 const m=typeof entity.record_json==='string'?JSON.parse(entity.record_json):entity.record_json;
 const a=await resolveReferral(db,{dealer_id:m.ambassador_id||m.dealer_id,referral_code:m.ambassador_id&&m.dealer_id?m.dealer_id:null});
 const [[p]]=await db.query('SELECT * FROM north_agent_program WHERE id=1 FOR UPDATE');
 let sub=null;if(a){const [[row]]=await db.query('SELECT * FROM north_subagent_accounts WHERE ambassador_id=? FOR UPDATE',[a.id]);sub=row;}
 let profile=null;if(a){const [[attached]]=await db.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=? FOR UPDATE',[a.id]);profile=attached;}
 const assignment=profile?appSubmitAssignment(a,p,profile):assignedNorthAgent(m,a,p,sub);
 const old=m.north_referral_assignment;
 if(old&&(old.ambassador_id!==assignment.ambassador_id||old.north_agent_id!==assignment.north_agent_id||old.parent_agent_id!==assignment.parent_agent_id||(old.appsubmit_source||null)!==(assignment.appsubmit_source||null)))throw fail(409,'North referral assignment changed; reconcile with North before continuing');
 if(!old){m.north_referral_assignment={...assignment,recorded_at:new Date().toISOString()};await db.query("UPDATE entity_records SET record_json=? WHERE entity_name='Merchant' AND id=?",[JSON.stringify(m),id]);}
 await db.query(`INSERT INTO north_merchant_configs (scope_key,onboarding_status,onboarding_url,requested_at,updated_by) VALUES (?,'requested',?,CURRENT_TIMESTAMP,?) ON DUPLICATE KEY UPDATE onboarding_url=COALESCE(onboarding_url,VALUES(onboarding_url)),onboarding_status=IF(onboarding_status='not_started','requested',onboarding_status),requested_at=COALESCE(requested_at,CURRENT_TIMESTAMP),version=version+1`,[id,assignment.appsubmit_url||null,req.user.id]);
 await db.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address) VALUES (?,?,?,?,?)',[req.user.id,'north.onboarding.requested','Merchant',id,req.ip]);await db.commit();return {success:true,provider_submitted:false,onboarding_url:assignment.appsubmit_url||null,message:assignment.appsubmit_url?'Your ambassador’s North AppSubmit link is ready. Complete the application with North. Profile attachment does not confirm an approved merchant or residual income.':'Internal onboarding request recorded. Ask Super Admin to assign the North application link.'};
 }catch(e){await db.rollback();throw e;}finally{db.release();}
}));
router.post('/api/functions/getNorthPaymentReport',requireAuth,throttle(60),route(async req=>{
 const id=merchantId(req),isSuper=superRoles.has(req.user.role);if(id==='all'){if(!isSuper||req.merchantPreview)throw fail(403,'Super Admin permission required');}else if(id==='platform'){throw fail(403,'Open the support invoice to choose a platform payment method.');}else await merchant(req,id,true);
 const days=Number(req.body?.days||30);if(![7,30,90,365].includes(days))throw fail(400,'Choose a valid reporting period');
 const where=["a.config_scope<>'platform'",'a.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)'],values=[days];if(id==='platform'){where.push("a.config_scope='platform'");}else if(id!=='all'){where.push('a.merchant_id=?',"a.config_scope<>'platform'");values.push(id);}
 const page=Math.max(1,Math.min(10000,Number(req.body?.page)||1));if(!Number.isInteger(page))throw fail(400,'Valid report page required');
 const condition=where.join(' AND '),paid="((e.entity_name IN ('Order','OnlineOrder') AND JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.payment_status'))='paid') OR (e.entity_name='Invoice' AND JSON_UNQUOTE(JSON_EXTRACT(e.record_json,'$.status'))='paid'))";
 const reconcile="(a.state IN ('uncertain','reversal_pending','reversal_uncertain','reversal_declined') OR (a.state='creating' AND a.created_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 5 MINUTE)) OR (a.state='approved' AND NOT COALESCE("+paid+",FALSE)) OR (a.state='open' AND a.expires_at<UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000))";
 const join=" FROM north_payment_attempts a LEFT JOIN entity_records e ON a.target_key=CONCAT(LOWER(e.entity_name),':',e.id) AND e.entity_name IN ('Order','OnlineOrder','Invoice') WHERE "+condition;
 const [[summary]]=await northStore.query('SELECT COUNT(*) AS attempts,COALESCE(SUM(a.state=\'approved\'),0) AS approved,COALESCE(SUM(CASE WHEN a.state=\'approved\' THEN a.amount_cents ELSE 0 END),0) AS approved_cents,COALESCE(SUM('+reconcile+'),0) AS needs_reconciliation'+join,values);
 const [items]=await northStore.query('SELECT a.id,a.target_key,a.merchant_id,a.config_scope,a.amount_cents,a.state,a.receipt_reference,a.created_at,'+paid+' AS local_paid,'+reconcile+' AS needs_reconciliation'+join+' ORDER BY a.created_at DESC,a.id DESC LIMIT 50 OFFSET '+((page-1)*50),values);
 return {success:true,days,page,page_size:50,summary:{attempts:Number(summary.attempts),approved:Number(summary.approved),approved_amount:Number(summary.approved_cents)/100,needs_reconciliation:Number(summary.needs_reconciliation)},items:items.map(a=>({...a,receipt_reference:a.receipt_reference?'…'+String(a.receipt_reference).slice(-6):null,amount:Number(a.amount_cents)/100,local_paid:!!a.local_paid,needs_reconciliation:!!a.needs_reconciliation}))};
}));
export default router;
