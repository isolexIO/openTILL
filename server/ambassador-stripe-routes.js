import {assertConfiguredNorthProgram} from './north-agent-config.js';
import {usdcVault} from './ambassador-usdc-chain.js';
import {Router} from 'express';
import {randomUUID,createHash} from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,get,list,parse,route,throttle,transaction} from './workflow-store.js';
import {amountCents,residualCents,recipientReady,canExecute,matchingTransfer} from './ambassador-payout-policy.js';
const router=Router(),roots=new Set(['root_admin','super_admin']);
const prefix='/api/ambassador-payments';
export async function initializeAmbassadorStripe(){
 await pool.query(`CREATE TABLE IF NOT EXISTS ambassador_stripe_accounts (
 ambassador_id CHAR(36) PRIMARY KEY,account_id VARCHAR(100) UNIQUE NULL,identity_session_id VARCHAR(100) NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await pool.query(`CREATE TABLE IF NOT EXISTS ambassador_usd_payouts (
 id CHAR(36) PRIMARY KEY,ambassador_id CHAR(36) NOT NULL,kind VARCHAR(40) NOT NULL,source_key CHAR(64) UNIQUE NOT NULL,
 source_reference VARCHAR(200) NOT NULL,amount_cents BIGINT NOT NULL,currency VARCHAR(3) NOT NULL DEFAULT 'usd',
 agency_net_cents BIGINT NULL,share_bps INT NULL,terms_version INT NULL,funding_reference VARCHAR(200) NOT NULL,
 status VARCHAR(40) NOT NULL DEFAULT 'reviewed',destination VARCHAR(100) NULL,transfer_id VARCHAR(100) UNIQUE NULL,
 reviewed_by CHAR(36) NOT NULL,executed_by CHAR(36) NULL,attempted_at TIMESTAMP NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX(ambassador_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
function guard(req,res,next){
 const p=parse(req.user?.profile);
 if(req.merchantPreview||req.merchantContext||req.demoSession||p.is_demo||p.demo_session_id)return res.status(403).json({error:'Exit preview and demo sessions before managing ambassador payments'});
 if(!roots.has(req.user?.role)&&!['ambassador','dealer_admin'].includes(req.user?.role))return res.status(403).json({error:'Ambassador owner or Super Admin permission required'});next();
}
function root(req){if(!roots.has(req.user.role))throw fail(403,'Super Admin permission required');}
async function owner(req,db=pool,explicit){
 const [[u]]=await db.query('SELECT id,status,role,profile FROM users WHERE id=?',[req.user.id]);
 if(!u||u.status!=='active'||u.role!==req.user.role)throw fail(403,'Active account permission required');
 const p=parse(u.profile),isRoot=roots.has(u.role),own=p.ambassador_id||p.dealer_id;
 const wanted=explicit||req.body?.ambassador_id||own;
 const record=(await list(db,'Ambassador')).find(a=>a.id===wanted||a.legacy_dealer_id===wanted);
 if(!record||(!isRoot&&record.id!==own&&record.legacy_dealer_id!==own)||(!isRoot&&wanted!==record.id&&wanted!==record.legacy_dealer_id))throw fail(403,'Ambassador account permission required');
 if(record.is_demo||record.demo_session_id||record.is_deleted||['inactive','suspended','disabled','deleted','archived'].includes(record.status))throw fail(403,'An active non-demo ambassador is required');
 return record;
}
async function stripe(path,{method='GET',params={},key}={}){
 const secret=process.env.STRIPE_SECRET_KEY;
 if(!secret)throw fail(503,'Stripe Identity is not configured');
 const headers={Authorization:'Bearer '+secret,'Stripe-Version':'2024-06-20'};
 if(method!=='GET')headers['Content-Type']='application/x-www-form-urlencoded';
 if(key)headers['Idempotency-Key']=key;
 let response;try{response=await fetch('https://api.stripe.com/v1/'+path,{method,headers,...(method!=='GET'?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(15000)});}catch{throw fail(502,'Stripe did not respond. Refresh status before trying again');}
 const result=await response.json();if(!response.ok)throw fail(502,'Stripe could not complete this operation. Check the platform configuration or Stripe Dashboard');return result;
}
const reference=(v,label)=>{if(typeof v!=='string'||!v.trim()||v.length>200||/[\x00-\x1f]/.test(v))throw fail(400,label+' is required (maximum 200 characters; no sensitive data)');return v.trim();};
const callback='https://main.opentill.io/DealerDashboard?tab=payouts';
async function accountRow(id,db=pool,lock=false){const [[r]]=await db.query('SELECT * FROM ambassador_stripe_accounts WHERE ambassador_id=?'+(lock?' FOR UPDATE':''),[id]);return r;}
async function verification(id){
 const row=await accountRow(id),session=row?.identity_session_id?await stripe('identity/verification_sessions/'+row.identity_session_id):null;
 const verified=session?.status==='verified'&&session.metadata?.ambassador_id===id;
 const [[wallet]]=await pool.query('SELECT wallet FROM ambassador_usdc_wallets WHERE ambassador_id=?',[id]);
 return {identity_verified:verified,identity_status:session?.status||'not_started',payout_wallet:wallet?.wallet||null,payouts_ready:verified&&!!wallet?.wallet};
}
export {owner as ambassadorOwner,verification as ambassadorVerification};
router.use(prefix,requireAuth,guard,throttle(40));
router.post(prefix+'/status',route(async req=>{
 const a=await owner(req),state=await verification(a.id),[payouts]=await pool.query('SELECT id,kind,source_reference,amount_cents,currency,status,transfer_id,created_at FROM ambassador_usd_payouts WHERE ambassador_id=? ORDER BY created_at DESC LIMIT 200',[a.id]);
 return {success:true,...state,payouts,provider:'solana_usdc',currencies:['USDC'],earnings_currency:'USD',identity_provider:'stripe',duc_bonus_provider:'duc',bank_payment_confirmed:false};
}));
router.post(prefix+'/onboarding',route(async()=>{throw fail(410,'Stripe payout onboarding is retired. Verify identity and link a Solana USDC wallet instead');}));
router.post(prefix+'/identity',route(async req=>{
 const a=await owner(req);
 return transaction(pool,async db=>{
  await db.query('INSERT IGNORE INTO ambassador_stripe_accounts (ambassador_id) VALUES (?)',[a.id]);const r=await accountRow(a.id,db,true);
  if(r.identity_session_id){const old=await stripe('identity/verification_sessions/'+r.identity_session_id);if(old.metadata?.ambassador_id!==a.id)throw fail(409,'Identity session ownership mismatch');if(old.status==='verified'||old.status==='processing')return {success:true,status:old.status};if(old.url)return {success:true,url:old.url};if(old.status!=='canceled')throw fail(409,'Resume verification from Stripe or contact support');}
  const session=await stripe('identity/verification_sessions',{method:'POST',params:{type:'document','metadata[ambassador_id]':a.id,return_url:callback},key:'ambassador-identity-'+a.id+'-'+(r.identity_session_id||'initial')});
  await db.query('UPDATE ambassador_stripe_accounts SET identity_session_id=? WHERE ambassador_id=?',[session.id,a.id]);await audit(db,req,'ambassador.identity.started','Ambassador',a.id,{session_id:session.id});return {success:true,url:session.url};
 });
}));
router.post(prefix+'/admin',route(async req=>{
 root(req);const ambassadors=(await list(pool,'Ambassador')).filter(a=>!a.is_demo&&!a.is_deleted&&!['inactive','suspended','disabled','deleted','archived'].includes(a.status));
 const [payouts]=await pool.query('SELECT * FROM ambassador_usd_payouts ORDER BY created_at DESC LIMIT 500');
 const vault=await usdcVault().catch(()=>null);return {success:true,payout_vault:vault?.vault||null,ambassadors:ambassadors.map(a=>({id:a.id,name:a.business_name||a.name||a.id})),payouts,configured:!!process.env.STRIPE_SECRET_KEY};
}));
router.post(prefix+'/review',route(async req=>{
 root(req);if(req.body?.earnings_verified!==true||req.body?.funding_verified!==true)throw fail(400,'Verify earned compensation and received funding before recording a payable');
 const a=await owner(req),kind=req.body.kind;if(!['platform_commission','north_residual','north_bonus'].includes(kind))throw fail(400,'Choose an earnings category');
 const source=reference(req.body.source_reference,'Unique earnings or statement reference'),funding=reference(req.body.funding_reference,'Received-funds reference');
 return transaction(pool,async db=>{
  let amount,net=null,bps=null,version=null,profileSource=null;
  if(kind.startsWith('north_')){
   // Use the same lock order as AppSubmit assignment and merchant onboarding.
   const [[program]]=await db.query('SELECT * FROM north_agent_program WHERE id=1 FOR UPDATE');
   assertConfiguredNorthProgram(program);
   const [[profile]]=await db.query('SELECT * FROM ambassador_appsubmit_profiles WHERE ambassador_id=? FOR UPDATE',[a.id]);
   if(profile){
    if(!profile.active||profile.parent_agent_id!==program?.parent_agent_id||req.body.appsubmit_source!==profile.source_id)throw fail(409,'Match the verified North statement or merchant approval to this ambassador’s active AppSubmit source');
    profileSource=profile.source_id;
   }else{
    const [[sub]]=await db.query('SELECT * FROM north_subagent_accounts WHERE ambassador_id=? FOR UPDATE',[a.id]);
    if(sub?.state!=='approved'||sub?.payout_model!=='agency_usdc'||!sub?.agency_residuals_confirmed||!sub?.residual_reference)throw fail(409,'Attach the ambassador AppSubmit profile or confirm the USDC agency arrangement, then reconcile the actual North statement first');
   }
   const [[override]]=await db.query('SELECT * FROM north_ambassador_compensation WHERE ambassador_id=? FOR UPDATE',[a.id]);const [[defaults]]=await db.query('SELECT * FROM north_default_compensation WHERE id=1 FOR UPDATE');const terms=override||defaults;
   if(!terms?.enabled)throw fail(409,'Enable the agreed ambassador compensation terms first');version=Number(terms.version);
   if(kind==='north_residual'){try{net=amountCents(req.body.agency_net_usd);bps=Number(terms.residual_share_bps);amount=residualCents(net,bps);}catch(e){throw fail(400,e.message);}}
   else{amount=Number(terms.upfront_bonus_cents);if(req.body.merchant_approved!==true)throw fail(400,'Verify the qualifying merchant account was approved by North');}
  }else{try{amount=amountCents(req.body.amount_usd);}catch(e){throw fail(400,e.message);}}
  if(!Number.isSafeInteger(amount)||amount<=0)throw fail(400,'The agreed USD amount must be greater than zero');
  const id=randomUUID(),sourceKey=createHash('sha256').update(a.id+'|'+kind+'|'+source.toLowerCase()).digest('hex');
  try{await db.query('INSERT INTO ambassador_usd_payouts (id,ambassador_id,kind,source_key,source_reference,amount_cents,agency_net_cents,share_bps,terms_version,funding_reference,reviewed_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[id,a.id,kind,sourceKey,source,amount,net,bps,version,funding,req.user.id]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This earnings reference has already been recorded');throw e;}
  if(profileSource)await db.query('UPDATE ambassador_usd_payouts SET appsubmit_source=? WHERE id=?',[profileSource,id]);
  await audit(db,req,'ambassador.payable.reviewed','Ambassador',a.id,{payout_id:id,kind,appsubmit_source:profileSource,amount_cents:amount,source_reference:source,funding_reference:funding});return {success:true,id,amount_cents:amount};
 });
}));
router.post(prefix+'/execute',route(async req=>{root(req);throw fail(410,'Stripe transfers are retired. Use the verified USDC payout workflow');}));
router.post(prefix+'/reconcile',route(async req=>{
 root(req);const [[r]]=await pool.query('SELECT * FROM ambassador_usd_payouts WHERE id=?',[req.body?.payout_id]);if(!r||!r.destination||r.status.startsWith('usdc_'))throw fail(409,'No historical Stripe transfer to reconcile');
 const result=await stripe('transfers?transfer_group='+encodeURIComponent('opentill_'+r.id)+'&limit=100');const matches=result.data?.filter(t=>matchingTransfer(t,r))||[];
 if(matches.length!==1)throw fail(409,'No unique matching transfer found. Reconcile in Stripe before any retry; no new transfer was sent');
 const t=matches[0],status=t.reversed||t.amount_reversed?'reversed_or_partial':'transferred';
 await pool.query('UPDATE ambassador_usd_payouts SET status=?,transfer_id=? WHERE id=?',[status,t.id,r.id]);await audit(pool,req,'ambassador.payout.reconciled','Ambassador',r.ambassador_id,{payout_id:r.id,status,transfer_id:t.id});return {success:true,status,bank_payment_confirmed:false};
}));
export default router;

