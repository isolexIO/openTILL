import {signupReferrer,recordAttribution,referralInputs} from './signup-attribution.js';
import {provisionWalletCustomer} from './customer-wallet-access.js';
import {signupLocation,saveSignupLocation} from './signup-location.js';
import crypto from 'node:crypto';
export function signupDetails(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Object.assign(Error('Signup details required'),{status:400});
 if(raw.role==='merchant_owner'&&raw.wallet_first===true)return {...signupDetails({...raw,wallet_first:false,name:'Merchant',email:'pending@wallet.invalid',company:'My business'}),wallet_first:true};
 const role=String(raw.role||'customer'),name=String(raw.name||'').trim(),email=String(raw.email||'').trim().toLowerCase(),company=String(raw.company||'').trim();
 if(!['builder','ambassador','merchant_owner','customer'].includes(role))throw Object.assign(Error('This account type requires an invitation'),{status:400});
 if(!name||name.length>160||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||company.length>160||(role!=='customer'&&!company))throw Object.assign(Error('Name, valid contact email, and business or project name are required'),{status:400});
 const referral=referralInputs(raw);
 const place=signupLocation(raw.signup_location);
 return {role,name,email,company,...referral,...(place?{signup_location:place}:{})};
}
export async function createWalletAccount(conn,raw,address){
 const walletOnly=raw?.role==='merchant_owner'&&raw?.wallet_first===true;
 const data=signupDetails(walletOnly?{...raw,wallet_first:false,name:'Merchant',email:crypto.randomUUID()+'@wallet.invalid',company:'My business'}:raw);
 const [wallets]=await conn.query('SELECT user_id FROM user_wallets WHERE BINARY wallet_address=BINARY ?',[address]);
 const [emails]=await conn.query('SELECT id FROM users WHERE email=?',[data.email]);
 if(wallets.length){
  const [existing]=await conn.query('SELECT role FROM users WHERE id=?',[wallets[0].user_id]);
  const label={builder:'Builder',ambassador:'Ambassador',merchant_owner:'Merchant',customer:'Customer'}[existing[0]?.role];
  throw Object.assign(Error(`This wallet is already linked to ${label?'a '+label:'an openTILL'} account. Sign in with it, or switch to an unused wallet to create a separate account.`),{status:409,code:'WALLET_ALREADY_REGISTERED'});
 }
 if(emails.length)throw Object.assign(Error('This email already belongs to an openTILL account. Sign in with its wallet or use your account invitation. A separate account needs a different email.'),{status:409,code:'EMAIL_ALREADY_REGISTERED'});
 const id=crypto.randomUUID(),recordId=crypto.randomUUID(),stamp=new Date().toISOString(),profile={};let entity,record;
 if(data.role==='builder'){
  profile.builder_id=recordId;entity='Builder';record={id:recordId,user_id:id,user_email:data.email,full_name:data.name,company_name:data.company,support_email:data.email,status:'pending',created_date:stamp,updated_date:stamp};
 }else if(data.role==='ambassador'){
  profile.ambassador_id=recordId;profile.dealer_id=recordId;entity='Ambassador';record={id:recordId,user_id:id,name:data.company,owner_name:data.name,owner_email:data.email,slug:'amb-'+recordId.slice(0,8),status:'active',created_date:stamp,updated_date:stamp};
 }else if(data.role==='merchant_owner'){
  profile.merchant_id=recordId;profile.onboarding_required=true;entity='Merchant';record={id:recordId,user_id:id,business_name:data.company,display_name:data.company,owner_name:data.name,owner_email:data.email,status:'active',created_date:stamp,updated_date:stamp};
 }
 const ref=await signupReferrer(conn,data);
 if(entity==='Merchant' && ref?.type==='Ambassador'){record.ambassador_id=ref.id;record.dealer_id=ref.id;}
 const attribution=data.role==='customer'?null:await recordAttribution(conn,ref,id,data.role,entity?recordId:id,data.company);
 if(entity==='Ambassador'&&ref?.type==='Ambassador'){
  record.parent_ambassador_id=ref.id;record.referred_by_ambassador_id=ref.id;
  record.sub_ambassador_terms_version=attribution?.network_terms?.version||0;
 }
 const user={id,name:data.name,email:data.email,role:data.role,status:'active',profile};
 await conn.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',[id,data.name,data.email,'!wallet-only',data.role,'active',JSON.stringify(profile)]);
 if(entity)await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',[entity,recordId,JSON.stringify(record)]);
 await conn.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES (?,?)',[address,id]);
 if(data.role==='customer'){
  // An existing PIN customer keeps the original referral when a wallet is
  // added. Never award a second conversion before proving portal ownership.
  const fresh=await provisionWalletCustomer(conn,user);
  if(fresh)await recordAttribution(conn,ref,id,data.role,fresh.id,data.name);
 }
 await saveSignupLocation(conn,'user',id,data.signup_location);
 return user;
}
