import {createHash} from 'node:crypto';
import pool from './db.js';
import {transaction,get,fail,audit} from './workflow-store.js';
import {requireCardGateway} from './card-gateways.js';
import {authorizeCommerceConfiguration,loadCommerceConfig} from './moonpay-commerce-config.js';
import {commerceCredentials,commerceId} from './moonpay-commerce-api.js';

const pending=()=>fail(409,'Check the Commerce account status before retrying. If MoonPay already created the account, sign in there and use its Merchant ID.');
export function platformChecks(env){
  let credentials=false;
  try{commerceCredentials(env); credentials=true;}catch{}
  return {
    credentials_present:!!(env.MOONPAY_COMMERCE_API_KEY&&env.MOONPAY_COMMERCE_API_SECRET),
    approval_recorded:env.MOONPAY_COMMERCE_PLATFORM_APPROVED==='true',
    credentials_configured:credentials,
    assisted_signup:credentials&&env.MOONPAY_COMMERCE_SIGNUP_ENABLED==='true',
    webhook_configured:(env.MOONPAY_COMMERCE_WEBHOOK_SECRET||'').length>=16,
    settlement_confirmed:env.MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED==='true',
    checkout_enabled:env.MOONPAY_COMMERCE_ENABLED==='true'
  };
}

export async function signupStatus(db,id,env){
  if(!platformChecks(env).assisted_signup)return {available:false};
  const [[row]]=await db.query('SELECT company_id FROM moonpay_commerce_signups WHERE merchant_id=?',[id]);
  return {available:!row,company_id:row?.company_id||null,pending:!!row&&!row.company_id};
}

// The provider's external sign-up endpoint returns a temporary login URL.
// Never store that URL or the response body in records, traces or audit events.
export function verifiedRedirect(value){
  try{
    const url=new URL(value);
    if(!['https://app.hel.io','https://moonpay.hel.io'].includes(url.origin)||url.pathname!=='/auth/external-login'||
      url.username||url.password||url.hash||[...url.searchParams.keys()].join(',')!=='token'||
      !/^[A-Za-z0-9_.-]{20,8192}$/.test(url.searchParams.get('token')||''))return null;
    return url.href;
  }catch{return null;}
}

export async function startCommerceSignup(req,{db=pool,env=process.env,fetchImpl=fetch}={}){
  const {id,admin}=authorizeCommerceConfiguration(req);
  if(admin||req.actor||req.user.status!=='active'||req.user.role!=='merchant_owner')throw fail(403,'Sign in as the merchant owner.');
  const input=req.body;
  if(!input||Array.isArray(input)||Object.keys(input).some(k=>!['merchant_id','consent','name','company','email'].includes(k))||
    input.consent!==true||![input.name,input.company,input.email].every(v=>typeof v==='string'&&v===v.trim()&&v.length>0&&v.length<=160&&!/[\x00-\x1f]/.test(v))||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)||/\.invalid$/i.test(input.email))throw fail(400,'Confirm the business, owner name and contact email before creating an account.');
  const credentials=commerceCredentials(env);
  if(!platformChecks(env).assisted_signup)throw fail(409,'Direct account creation is unavailable. Use the Commerce portal.');
  const externalId=createHash('sha256').update('opentill:merchant:'+id).digest('hex');
  await transaction(db,async conn=>{
    const merchant=await get(conn,'Merchant',id,true);
    if(!merchant||merchant.status!=='active'||merchant.is_demo||merchant.demo_session_id||merchant.user_id!==req.user.id)throw fail(403,'Active owner account required.');
    if(input.name!==req.user.name||input.company!==merchant.business_name||input.email!==req.user.email||
      input.name==='Merchant'||input.company==='My business')throw fail(409,'Finish your business and owner profile before continuing.');
    await requireCardGateway('moonpay_commerce',conn);
    const [[prior]]=await conn.query('SELECT merchant_id FROM moonpay_commerce_onboarding WHERE merchant_id=? FOR UPDATE',[id]);
    if(prior||(await loadCommerceConfig(id,conn,true))?.company_id)throw fail(409,'This business already has a connection or application.');
    try{
      await conn.query('INSERT INTO moonpay_commerce_signups (merchant_id,requested_by) VALUES (?,?)',[id,req.user.id]);
    }catch(e){if(e.code==='ER_DUP_ENTRY')throw pending();throw e;}
    await audit(conn,req,'commerce.signup.requested','Merchant',id,{consent:true});
  });
  // Reserve before the call. Never automatically retry a non-idempotent signup.
  try{
    const url=new URL('https://api.hel.io/v1/auth/external/sign-up');
    url.searchParams.set('apiKey',credentials.apiKey);
    const response=await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+credentials.secret,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({id:externalId,user:{name:input.name,email:input.email},company:{name:input.company,email:input.email,kycVerified:false}})});
    if(!response.ok)throw pending();
    const result=await response.json(),company=result?.company?.id;
    if(!commerceId(company))throw pending();
    await transaction(db,async conn=>{
      const [saved]=await conn.query('UPDATE moonpay_commerce_signups SET company_id=? WHERE merchant_id=? AND requested_by=? AND company_id IS NULL',[company,id,req.user.id]);
      if(saved.affectedRows!==1)throw pending();
      await audit(conn,req,'commerce.signup.created','Merchant',id,{company_id:company});
    });
    return {success:true,company_id:company,redirect_url:verifiedRedirect(result.redirectUrl)};
  }catch{throw pending();}
}
