import {northStore} from './north-store.js';
import {seal,unseal} from './north-core.js';
import {audit,fail,parse} from './workflow-store.js';
import {readNorthDemoPrivateJson} from './north-demo-config.js';
import {checkoutKeyIssue} from '../shared/north-checkout-key.mjs';

const uuid=s=>typeof s==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
const prefix='checkout-v1:';
const purpose=id=>'production-checkout:'+id;
const binding=(scope,c)=>JSON.stringify([scope,c.environment,c.checkoutId,c.profileId,c.mid]);
export const linkedCheckout=value=>typeof value==='string'&&value.startsWith(prefix);
const unavailable=()=>fail(409,'Review the certified production checkout and its merchant binding before continuing.');
export async function initializeCheckoutRegistry(db=northStore){
 await db.query(`CREATE TABLE IF NOT EXISTS north_certified_checkouts (
   checkout_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
   credential_cipher TEXT NOT NULL,approval_ref VARCHAR(200) NOT NULL,
   version INT UNSIGNED NOT NULL DEFAULT 1, updated_by CHAR(36) NOT NULL,
   updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export async function verifiedAdmin(db,req){
 const u=req.user;
 const allowed=actor=>['root_admin','super_admin'].includes(actor?.role)&&actor?.status==='active'&&
  !actor.is_impersonating&&!actor.demo_session&&!parse(actor.profile).is_demo&&!parse(actor.profile).demo_session_id;
 if(!allowed(u)||req.actor||req.merchantContext||req.demoSession||req.merchantPreview)
   throw fail(403,'Sign in directly as an active Super Admin.');
 const [[actor]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=? FOR UPDATE',[u.id]);
 if(!allowed(actor)||actor.id!==u.id||actor.role!==u.role)throw fail(403,'Current Super Admin permission required.');
}
export async function listCheckouts(db=northStore){
 const [rows]=await db.query('SELECT checkout_id,approval_ref,version,updated_at FROM north_certified_checkouts ORDER BY updated_at DESC');
 return rows.map(r=>({checkoutId:r.checkout_id,approvalReference:r.approval_ref,version:Number(r.version),updated_at:r.updated_at}));
}
export async function registerCheckout(db,req,secret=process.env.JWT_SECRET){
 await verifiedAdmin(db,req);
 const b=req.body||{},id=b.checkoutId,key=b.privateKey;
 if(!uuid(id)||id!==id.toLowerCase()||b.confirmProduction!==true||typeof b.approvalReference!=='string'||
    !b.approvalReference.trim()||b.approvalReference.length>200||/[\x00-\x1f]/.test(b.approvalReference)||
    !Number.isSafeInteger(b.version)||b.version<0)throw fail(400,'Confirm the published checkout ID, production key and certification reference.');
 const issue=checkoutKeyIssue(key,id);
 if(issue)throw fail(400,issue);
 if(b.approvalReference.includes(key))throw fail(400,'Keep credentials out of the certification reference.');
 const [[old]]=await db.query('SELECT version FROM north_certified_checkouts WHERE checkout_id=? FOR UPDATE',[id]);
 if(b.version!==Number(old?.version||0))throw fail(409,'The checkout changed. Refresh before saving.');
 if(old&&b.confirmRotation!==true)throw fail(409,'Confirm the key change for all linked merchants.');
 const cipher=seal(key,secret,purpose(id));
 if(old)await db.query('UPDATE north_certified_checkouts SET credential_cipher=?,approval_ref=?,updated_by=?,version=version+1 WHERE checkout_id=?',[cipher,b.approvalReference.trim(),req.user.id,id]);
 else await db.query('INSERT INTO north_certified_checkouts(checkout_id,credential_cipher,approval_ref,updated_by) VALUES(?,?,?,?)',[id,cipher,b.approvalReference.trim(),req.user.id]);
 await audit(db,req,'north.checkout.'+(old?'rotated':'registered'),'NorthCheckout',id,{version:b.version+1});
 return {success:true,version:b.version+1};
}
export async function rejectDemoProfile(c,file=process.env.NORTH_DEMO_CONFIG_FILE){
 if(c.environment!=='production'||!c.profileId)return;
 const equal=v=>!!v&&String(v).toLowerCase()===c.profileId.toLowerCase();
 if(equal(process.env.NORTH_DEMO_PROFILE_ID))throw fail(409,'A sandbox profile cannot be used for production.');
 if(!file)return;
 const d=await readNorthDemoPrivateJson(file);
 if(equal(d?.profile_id))throw fail(409,'A sandbox profile cannot be used for production.');
}
export async function merchantCipher(db,id,c,previous,body,secret=process.env.JWT_SECRET){
 // An emergency pause must not require a working credential or a fresh provider confirmation.
 if(!c.enabled&&!c.privateKey&&previous?.scope_key===id&&previous.environment===c.environment&&
    previous.checkout_id===c.checkoutId&&previous.profile_id===c.profileId&&previous.merchant_mid===c.mid&&
    linkedCheckout(previous.private_key_cipher)&&body.useCertifiedCheckout===true)return previous.private_key_cipher;
 await rejectDemoProfile(c);
 if(body.useCertifiedCheckout===true){
   if(c.privateKey||c.environment!=='production'||!uuid(c.checkoutId)||!c.mid||!c.profileId||!c.approvalReference||
     !c.certified||c.onboardingStatus!=='approved'||body.productionProfileConfirmed!==true)throw unavailable();
   const [[row]]=await db.query('SELECT checkout_id,version,credential_cipher FROM north_certified_checkouts WHERE checkout_id=? FOR UPDATE',[c.checkoutId]);
   if(!row||row.checkout_id!==c.checkoutId||Number(row.version)!==body.checkoutVersion)throw unavailable();
   try{if(!unseal(row.credential_cipher,secret,purpose(c.checkoutId)))throw unavailable();}catch{throw unavailable();}
   return prefix+seal(binding(id,c),secret,'production-profile');
 }
 if(c.privateKey){
   if(c.environment==='production'){
     const issue=checkoutKeyIssue(c.privateKey,c.checkoutId);
     if(issue)throw fail(400,issue);
   }
   return seal(c.privateKey,secret,'credential');
 }
 if(!previous?.private_key_cipher)return null;
 if(linkedCheckout(previous.private_key_cipher)||previous.environment!==c.environment||previous.checkout_id!==(c.checkoutId||null))
   throw fail(409,'Select the certified checkout or enter the key for this environment and checkout.');
 return previous.private_key_cipher;
}
export async function checkoutSecret(db,row,c,secret=process.env.JWT_SECRET){
 const value=row.private_key_cipher;
 if(!value)return null;
 if(!linkedCheckout(value))return unseal(value,secret,'credential');
 try{
   if(c.environment!=='production'||!uuid(c.checkoutId)||unseal(value.slice(prefix.length),secret,'production-profile')!==binding(row.scope_key,c))throw unavailable();
   const [[key]]=await db.query('SELECT credential_cipher FROM north_certified_checkouts WHERE checkout_id=?',[c.checkoutId]);
   if(!key?.credential_cipher)throw unavailable();
   return unseal(key.credential_cipher,secret,purpose(c.checkoutId));
 }catch{throw unavailable();}
}
export async function persistNorthMerchant(db,id,c,cipher,existing,actor){
 const fields=[c.mid||null,c.checkoutId||null,c.profileId||null,cipher,c.environment,'USD',c.enabled,c.certified,c.onboardingStatus,c.onboardingUrl,c.approvalReference||null,actor];
 // A unique MID / checkout-profile collision must fail, never update the other account.
 if(!existing)return db.query(`INSERT INTO north_merchant_configs (scope_key,merchant_mid,checkout_id,profile_id,private_key_cipher,environment,currency,enabled,certified,onboarding_status,onboarding_url,approval_reference,updated_by)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,[id,...fields]);
 const [result]=await db.query(`UPDATE north_merchant_configs SET merchant_mid=?,checkout_id=?,profile_id=?,private_key_cipher=?,environment=?,currency=?,enabled=?,certified=?,onboarding_status=?,onboarding_url=?,approval_reference=?,updated_by=?,version=version+1
   WHERE scope_key=? AND version=?`,[...fields,id,existing.version]);
 if(result.affectedRows!==1)throw fail(409,'North settings changed. Refresh the merchant before saving.');
}
