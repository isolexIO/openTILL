import { signupRoles, termsForChallenge, acceptanceStatement, saveTermsAcceptance, walletSigningMessage } from './signup-terms.js';
import { signupDetails, createWalletAccount } from './wallet-signup.js';
import { signupLocation, saveSignupLocation } from './signup-location.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import { normalizeWalletAddress, validWalletAddress, validWalletSignature, verifyWalletSignature } from './wallet-signature.js';
import pool from './db.js';
import { requireAuth, signToken, publicUser } from './auth.js';
import { merchantBinding } from './flock-entry.js';
import { operatorMembership } from './flock-store.js';
import { operatorActivation, checkOperatorActivation } from './flock-operator.js';
import { inviteWallet, tokenHash } from './wallet-invitations.js';
const router=Router();
const origin=new URL(process.env.PUBLIC_APP_URL||'https://main.opentill.io').origin;
const parse=value=>typeof value==='string'?JSON.parse(value):(value||{});
const fail=(res,status,error)=>res.status(status).json({error});
const rate=new Map();
function throttle(req,res,next){
 const t=Date.now(),key=req.ip||req.socket.remoteAddress,entry=rate.get(key)||{start:t,count:0};
 if(t-entry.start>60000){entry.start=t;entry.count=0;} entry.count++;rate.set(key,entry);
 if(rate.size>10000)for(const[k,v]of rate)if(t-v.start>120000)rate.delete(k);
 if(entry.count>25)return fail(res,429,'Too many wallet requests');next();
}
router.post('/invite',requireAuth,throttle,async(req,res,next)=>{
 try{
  if(req.merchantPreview)return fail(res,403,'Exit merchant preview first');
  const id=String(req.body.user_id||req.user.id);
  if(id!==req.user.id&&!['super_admin','root_admin','admin'].includes(req.user.role))return fail(res,403,'Administrator permission required');
  const [users]=await pool.query('SELECT id,email,status FROM users WHERE id=?',[id]);
  if(!users[0]||!['pending','active'].includes(users[0].status))return fail(res,404,'Account not eligible');
  const [linked]=await pool.query('SELECT wallet_address FROM user_wallets WHERE user_id=?',[id]);
  if(linked.length)return fail(res,409,'Account already has wallet access');
  await inviteWallet(users[0]);res.json({success:true,invitation_sent:true});
 }catch(e){next(e);}
});
router.post('/challenge',throttle,async(req,res,next)=>{
 try{
  const address=normalizeWalletAddress(req.body.address),purpose=req.body.purpose||'login';
  if(!validWalletAddress(address)||!['login','link','activate','signup','clock_in','clock_out'].includes(purpose))return fail(res,400,'Invalid wallet challenge');
  if(req.merchantPreview)return fail(res,403,'Exit merchant preview first');
  let userId=null,context={};
  if(purpose==='signup'){
   context.registration=signupDetails(req.body.registration);
   context.terms=await termsForChallenge(pool,context.registration.role,req.body.terms_acceptance);
   context.agreement=acceptanceStatement;
  }else if(purpose==='activate'){
   const token=String(req.body.invitation||'');
   if(!/^[a-f0-9]{64}$/.test(token))return fail(res,400,'Invalid invitation');
   const [tokens]=await pool.query('SELECT id,user_id FROM account_activation_tokens WHERE token_hash=? AND used_at IS NULL AND expires_at>?',[tokenHash(token),Date.now()]);
   if(!tokens[0])return fail(res,401,'Invitation expired or already used');
   userId=tokens[0].user_id;context.activation_hash=tokenHash(token);
   const place=signupLocation(req.body.registration?.signup_location);
   if(place)context.signup_location=place;
   const [users]=await pool.query('SELECT id,role,status,profile,email FROM users WHERE id=?',[userId]);
   if(tokens[0].id.startsWith('flock-'))context.flock_activation=await operatorActivation(pool,token,tokens[0].id,users[0]);
   if(users[0] && Object.hasOwn(signupRoles,users[0].role)){context.terms=await termsForChallenge(pool,users[0].role,req.body.terms_acceptance);context.agreement=acceptanceStatement;}
  }else if(purpose!=='login'){
   if(!req.user)return fail(res,401,'Sign in first');
   userId=req.user.id;
   if(purpose.startsWith('clock_')){
    const [linked]=await pool.query('SELECT wallet_address FROM user_wallets WHERE user_id=? AND wallet_address=?',[userId,address]);
    const profile=parse(req.user.profile);
    if(!linked.length||!profile.merchant_id)return fail(res,403,'Use the wallet linked to your merchant staff account');
    context.merchant_id=profile.merchant_id;context.shift_id=profile.current_time_entry_id||null;
   }
  }
  const nonce=crypto.randomBytes(32).toString('hex'),expires=Date.now()+300000;
  if(context.terms)context.format='consent-v1';
  const message=JSON.stringify({application:'openTILL',origin,wallet:address,purpose,account:userId,nonce,expires:new Date(expires).toISOString(),...context},null,2);
  await pool.query('INSERT INTO wallet_challenges (nonce_hash,wallet_address,purpose,user_id,message,expires_at) VALUES (?,?,?,?,?,?)',[tokenHash(nonce),address,purpose,userId,message,expires]);
  res.set('Cache-Control','no-store').json({nonce,message:walletSigningMessage(message)});
 }catch(e){next(e);}
});
router.post('/verify',throttle,async(req,res,next)=>{
 let conn;
 try{
  const{nonce,signature}=req.body;
  const address=normalizeWalletAddress(req.body.address);
  if(typeof nonce!=='string'||!/^[a-f0-9]{64}$/.test(nonce)||!validWalletAddress(address)||!validWalletSignature(address,signature))return fail(res,400,'Invalid wallet proof');
  if(req.merchantPreview)return fail(res,403,'Exit merchant preview first');
  conn=await pool.getConnection();await conn.beginTransaction();
  const [rows]=await conn.query('SELECT * FROM wallet_challenges WHERE nonce_hash=? FOR UPDATE',[tokenHash(nonce)]);const c=rows[0];
  const reject=async(status,message)=>{await conn.rollback();return fail(res,status,message);};
  if(!c||c.used_at||Number(c.expires_at)<=Date.now()||c.wallet_address!==address)return await reject(401,'Challenge expired or already used');
  await conn.query('UPDATE wallet_challenges SET used_at=NOW() WHERE nonce_hash=?',[tokenHash(nonce)]);
  const signingMessage=['signup','activate'].includes(c.purpose)?walletSigningMessage(c.message):c.message;
  if(!verifyWalletSignature(address,signingMessage,signature)){await conn.commit();return fail(res,401,'Invalid wallet signature');}
  let user,timeEntry;
  if(c.purpose==='signup'){
   user=await createWalletAccount(conn,JSON.parse(c.message).registration,address);
  }else if(c.purpose==='login'){
   // Separate lookups avoid legacy database table collation differences.
   const [wallets]=await conn.query('SELECT user_id FROM user_wallets WHERE BINARY wallet_address=BINARY ?',[address]);
   const [users]=await conn.query('SELECT * FROM users WHERE id=? FOR UPDATE',[wallets[0]?.user_id||'']);user=users[0];
   if(!user||user.status!=='active')return await reject(403,'Wallet is not linked to an active account. Use your invitation to activate wallet access.');
  }else{
   const [users]=await conn.query('SELECT * FROM users WHERE id=? FOR UPDATE',[c.user_id]);user=users[0];
   if(!user)return await reject(403,'Account unavailable');
   const profile=parse(user.profile);
   if(c.purpose==='activate'){
    const context=JSON.parse(c.message);
    const [tokens]=await conn.query('SELECT * FROM account_activation_tokens WHERE token_hash=? FOR UPDATE',[context.activation_hash]);const token=tokens[0];
    if(!token||token.user_id!==user.id||token.used_at||Number(token.expires_at)<=Date.now()||!['pending','active'].includes(user.status))return await reject(401,'Invitation expired or account unavailable');
    const flockInvite=token.id.startsWith('flock-');
    if(flockInvite)await checkOperatorActivation(conn,token,user,context.flock_activation);
    const [existing]=await conn.query('SELECT wallet_address FROM user_wallets WHERE user_id=? FOR UPDATE',[user.id]);
    if(existing.length)return await reject(409,'Account already activated with a wallet');
    await conn.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES (?,?)',[address,user.id]);
    await conn.query("UPDATE users SET status='active' WHERE id=?",[user.id]);user.status='active';
    await saveSignupLocation(conn,'user',user.id,context.signup_location);
    await conn.query('UPDATE account_activation_tokens SET used_at=NOW() WHERE user_id=? AND used_at IS NULL',[user.id]);
    // A Flock invitation never activates a merchant, employee or ambassador record.
    if(!flockInvite)for(const[entity,id]of [['Employee',profile.employee_record_id],['Merchant',user.role==='merchant_owner'?profile.merchant_id:null],['Ambassador',profile.ambassador_id]]){
     if(!id)continue;
     const [records]=await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE',[entity,id]);
     if(!records[0])throw new Error('Account record missing');
     const record=parse(records[0].record_json);record.status='active';if(entity==='Employee')record.is_active=true;
     await conn.query('UPDATE entity_records SET record_json=? WHERE entity_name=? AND id=?',[JSON.stringify(record),entity,id]);
    }
   }else{
    if(!req.user||req.user.id!==user.id||user.status!=='active'||req.merchantPreview)return await reject(401,'Account session required');
    if(c.purpose==='link'){
     await conn.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES (?,?)',[address,user.id]);
    }else if(c.purpose==='clock_in'||c.purpose==='clock_out'){
     const [wallets]=await conn.query('SELECT user_id FROM user_wallets WHERE BINARY wallet_address=BINARY ?',[address]);
     const context=JSON.parse(c.message);
     if(wallets[0]?.user_id!==user.id||!profile.merchant_id||profile.merchant_id!==context.merchant_id)return await reject(403,'Staff wallet or merchant mismatch');
     if((profile.current_time_entry_id||null)!==context.shift_id)return await reject(409,'Shift changed. Sign a fresh attendance message');
     let employee;
     if(profile.employee_record_id){
      const [employees]=await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Employee' AND id=? FOR UPDATE",[profile.employee_record_id]);employee=employees[0]&&parse(employees[0].record_json);
      if(!employee||employee.user_id!==user.id||employee.merchant_id!==profile.merchant_id||employee.is_active!==true)return await reject(403,'Staff account inactive');
     }
     const stamp=new Date().toISOString();
     if(c.purpose==='clock_in'){
      if(profile.currently_clocked_in||profile.current_time_entry_id)return await reject(409,'Already clocked in');
      timeEntry={id:crypto.randomUUID(),merchant_id:profile.merchant_id,user_id:user.id,user_name:user.name,clock_in:stamp,status:'clocked_in',created_date:stamp,clock_in_proof:{address,nonce,signature,message:c.message}};
      await conn.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('TimeEntry',?,?)",[timeEntry.id,JSON.stringify(timeEntry)]);
      profile.currently_clocked_in=true;profile.current_time_entry_id=timeEntry.id;
     }else{
      if(!profile.currently_clocked_in||!profile.current_time_entry_id)return await reject(409,'Not clocked in');
      const [entries]=await conn.query("SELECT record_json FROM entity_records WHERE entity_name='TimeEntry' AND id=? FOR UPDATE",[profile.current_time_entry_id]);timeEntry=entries[0]&&parse(entries[0].record_json);
      if(!timeEntry||timeEntry.user_id!==user.id||timeEntry.merchant_id!==profile.merchant_id||timeEntry.clock_out)return await reject(409,'Active shift unavailable');
      timeEntry.clock_out=stamp;timeEntry.hours_worked=(Date.parse(stamp)-Date.parse(timeEntry.clock_in))/3600000;timeEntry.status='clocked_out';timeEntry.clock_out_proof={address,nonce,signature,message:c.message};
      await conn.query("UPDATE entity_records SET record_json=? WHERE entity_name='TimeEntry' AND id=?",[JSON.stringify(timeEntry),timeEntry.id]);
      profile.currently_clocked_in=false;profile.current_time_entry_id='';
     }
     user.profile=profile;await conn.query('UPDATE users SET profile=? WHERE id=?',[JSON.stringify(profile),user.id]);
     if(employee){employee.currently_clocked_in=profile.currently_clocked_in;employee.current_time_entry_id=profile.current_time_entry_id;
      await conn.query("UPDATE entity_records SET record_json=? WHERE entity_name='Employee' AND id=?",[JSON.stringify(employee),profile.employee_record_id]);}
    }else return await reject(400,'Unsupported challenge');
   }
  }
  if(c.purpose==='signup'||c.purpose==='activate')await saveTermsAcceptance(conn,user,c,address,signature,tokenHash(nonce));
  await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,details) VALUES (?,?,?,?,?)',[user.id,`wallet_${c.purpose}`,timeEntry?'TimeEntry':'User',timeEntry?.id||user.id,JSON.stringify({address,nonce_hash:tokenHash(nonce)})]);
  const loginWallet=['signup','activate','login'].includes(c.purpose)?address:null;
  const binding=merchantBinding(user);
  if(!loginWallet && req.flockBinding && binding?.merchant!==req.flockBinding.merchant)return await reject(401,'Merchant session changed');
  await conn.commit();
  const account=publicUser(user);
  if(loginWallet)account.flock_operator=await operatorMembership(conn,{user,loginWallet}).catch(()=>false);
  res.json({success:true,user:account,token:signToken(user,loginWallet,binding),...(timeEntry?{time_entry:timeEntry}:{})});
 }catch(e){if(conn)await conn.rollback().catch(()=>{});if(e.code==='ER_DUP_ENTRY')return fail(res,409,'Wallet or account already linked');next(e);}finally{conn?.release();}
});
router.get('/linked',requireAuth,async(req,res,next)=>{try{const[wallets]=await pool.query('SELECT wallet_address,created_at FROM user_wallets WHERE user_id=?',[req.user.id]);res.json({wallets});}catch(e){next(e);}});
// Wallet-only accounts must always retain at least one way to sign in.
router.delete('/linked/:address',requireAuth,async(req,res,next)=>{let conn;try{conn=await pool.getConnection();await conn.beginTransaction();await conn.query('SELECT id FROM users WHERE id=? FOR UPDATE',[req.user.id]);const[wallets]=await conn.query('SELECT wallet_address FROM user_wallets WHERE user_id=?',[req.user.id]);if(wallets.length<=1){await conn.rollback();return fail(res,409,'Link another wallet before removing your last login wallet');}await conn.query('DELETE FROM user_wallets WHERE user_id=? AND wallet_address=?',[req.user.id,req.params.address]);await conn.commit();res.json({success:true});}catch(e){if(conn)await conn.rollback();next(e);}finally{conn?.release();}});
export default router;
