import crypto from 'node:crypto';
import pool from './db.js';
import {get,put,transaction,fail,text,audit} from './workflow-store.js';
import {seal,unseal} from './north-core.js';
import {requirePayPalConfig} from './paypal-config.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';
import {callPayPalApi,paypalAmountCents,verifyPayPalOrder} from './paypal-api.js';
import {authorizeSolanaOrder} from './solana-order-access.js';
import {SOLANA_TARGETS,solanaTargetType,assertPayableSolanaTarget,invoiceTokenMatches} from './solana-pay-policy.js';
import {assertHostedCheckoutChannel} from './hosted-checkout-channel.js';
export {assertNoActivePayPalPayment} from './paypal-overlap.js';

const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const LEASE_MS=45000,REPLAY_MS=5*60*60*1000;
const terminal=new Set(['paid','cancelled','failed']);
const kind=type=>type==='online_order'?'onlineorder':type;
const secrets=()=>{if(typeof process.env.JWT_SECRET!=='string'||process.env.JWT_SECRET.length<32)throw fail(503,'PayPal checkout storage is unavailable');return process.env.JWT_SECRET;};
export function assertLivePayPalRequest(req){if(req.merchantPreview||req.merchantContext||req.user?.is_impersonating||req.user?.demo_session)throw fail(403,'Live payments are unavailable in merchant preview or demo sessions');}
function liveConfig(config){if(config.environment!=='live'||config.currency!=='USD')throw fail(409,'Sandbox payments cannot settle live merchant orders');return config;}
function matchesConfig(a,c){liveConfig(c);if(a.merchant_id!==c.merchantId||a.client_id!==c.clientId||a.paypal_merchant_id!==c.paypalMerchantId||a.environment!==c.environment||a.currency!==c.currency)throw fail(409,'Restore this checkout’s original PayPal connection before reconciliation','PAYPAL_CONFIG_CHANGED');}

export async function initializePayPalPayments(db=pool){
 await db.query(`CREATE TABLE IF NOT EXISTS paypal_payment_attempts (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 target_key VARCHAR(220) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 target_type VARCHAR(20) NOT NULL,target_id VARCHAR(100) NOT NULL,merchant_id VARCHAR(100) NOT NULL,
 client_id VARCHAR(250) NOT NULL,paypal_merchant_id VARCHAR(32) NOT NULL,environment VARCHAR(16) NOT NULL,currency CHAR(3) NOT NULL,
 amount_cents BIGINT NOT NULL,token_hash CHAR(64) NOT NULL,token_cipher TEXT NOT NULL,
 create_request_id CHAR(36) NOT NULL,capture_request_id CHAR(36) NOT NULL,
 paypal_order_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,capture_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
 state VARCHAR(30) NOT NULL DEFAULT 'creating',provider_status VARCHAR(40) NULL,
 lease_until BIGINT NOT NULL DEFAULT 0,capture_requested_at BIGINT NULL,last_checked_at BIGINT NOT NULL DEFAULT 0,
 created_at_ms BIGINT NOT NULL,updated_at_ms BIGINT NOT NULL,
 INDEX idx_paypal_merchant_state (merchant_id,state)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
async function attemptBy(db,id,lock=false){const [[a]]=await db.query('SELECT * FROM paypal_payment_attempts WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return a||null;}
async function update(db,a,patch,now=Date.now()){
 const allowed=new Set(['state','provider_status','paypal_order_id','capture_id','lease_until','capture_requested_at','last_checked_at']);
 if(Object.keys(patch).some(key=>!allowed.has(key)))throw fail(500,'Invalid checkout state update');
 const value={...patch,updated_at_ms:now},entries=Object.entries(value);
 await db.query('UPDATE paypal_payment_attempts SET '+entries.map(([key])=>key+'=?').join(',')+' WHERE id=?',[...entries.map(([,v])=>v),a.id]);
 return {...a,...value};
}
async function noOtherPayment(db,target,type){
 await assertNoActiveMoonPayCommercePayment({kind:kind(type),id:target.id,merchantId:target.merchant_id},db);
 const [[a]]=await db.query("SELECT id FROM north_payment_attempts WHERE target_key=? AND state IN ('creating','open','uncertain','approved','declined') LIMIT 1",[kind(type)+':'+target.id]);
 if(a)throw fail(409,'Resolve the existing North payment before starting PayPal','NORTH_PAYMENT_PENDING');
 if(target.solana_payment_reference){
  const intent=await get(db,'SolanaPaymentRequest',target.solana_payment_reference);
  if(!intent||intent.merchant_id!==target.merchant_id||intent.order_id!==target.id||(intent.target_type||'order')!==type)throw fail(409,'Existing Solana payment requires reconciliation','PAYMENT_RECONCILIATION_REQUIRED');
  if(intent.status==='pending')throw fail(409,'Reconcile the prior Solana Pay request before starting PayPal, even if its QR code has expired','SOLANA_PAYMENT_PENDING');
 }
}
function targetMatches(a,target,{settling=false}={}){
 const payable=settling&&a.target_type==='invoice'?{...target,valid_until:null}:target;
 const total=assertPayableSolanaTarget(payable,a.target_type);
 if(target.id!==a.target_id||target.merchant_id!==a.merchant_id||paypalAmountCents(total)!==Number(a.amount_cents))throw fail(409,'The checkout target changed. Merchant reconciliation is required.','PAYPAL_TARGET_CHANGED');
}
async function authorizeTarget(req,target,type,db){
 if(type==='order'){
  const proof=req.body?.mobile_token&&!req.body?.mobile_access_token?{...req,body:{...req.body,mobile_access_token:req.body.mobile_token}}:req;
  await authorizeSolanaOrder(proof,target,db);
 }
 if(type==='invoice'){
  if(!invoiceTokenMatches(target,req.body?.invoice_token))throw fail(404,'Invoice not found');
  const [agreements]=await db.query('SELECT invoice_id FROM north_recurring_agreements WHERE invoice_id=? LIMIT 1',[target.id]);
  if(agreements.length)throw fail(409,'This invoice has automatic billing terms; use its existing payment arrangement');
 }
 if(type==='online_order'){
  const key=text(req.body?.checkout_token,64);if(!/^[a-f0-9]{64}$/.test(key))throw fail(404,'Checkout not found');
  const access=await get(db,'PayPalOnlineAccess',digest(key));
  if(!target||!access||access.order_id!==target.id||access.merchant_id!==target.merchant_id)throw fail(404,'Checkout not found');
 }
}
function publicAttempt(a,token){
 const status=a.state==='open'&&a.provider_status==='DECLINED'?'declined':a.state;
 return {success:true,provider:'paypal',merchant_id:a.merchant_id,target_type:a.target_type,target_id:a.target_id,status,checkout_id:a.id,checkout_token:token,paypal_order_id:a.paypal_order_id||null,client_id:a.client_id,environment:a.environment,currency:a.currency,amount:Number(a.amount_cents)/100,checkout_url:'https://main.opentill.io/PayPalCheckout#'+new URLSearchParams({id:a.id,token}),...(a.state==='paid'?{capture_id:a.capture_id,transaction_id:a.capture_id}:{}),can_retry:false};
}
async function capability(req,db){
 assertLivePayPalRequest(req);const id=text(req.body?.checkout_id,36),token=text(req.body?.checkout_token,64);
 if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))throw fail(404,'Checkout not found');
 const a=await attemptBy(db,id);
 if(!a||!/^[a-f0-9]{64}$/.test(a.token_hash)||!crypto.timingSafeEqual(Buffer.from(digest(token)),Buffer.from(a.token_hash)))throw fail(404,'Checkout not found');
 return {a,token};
}

// Each external write has a committed reservation and its own durable request ID.
// A retry after PayPal's documented six-hour retention is never attempted automatically.
async function ensureProviderOrder(a,deps){
 const {dbPool,configFor,api,now}=deps;
 if(a.paypal_order_id||terminal.has(a.state)||a.state==='review_required')return a;
 const c=liveConfig(await configFor(a.merchant_id,{db:dbPool}));matchesConfig(a,c);
 const claim=await transaction(dbPool,async db=>{
  const target=await get(db,SOLANA_TARGETS[a.target_type],a.target_id,true),current=await attemptBy(db,a.id,true);
  if(current.paypal_order_id||Number(current.lease_until)>now()||terminal.has(current.state)||current.state==='review_required')return {a:current,run:false};
  targetMatches(current,target);await noOtherPayment(db,target,current.target_type);
  if(now()-Number(current.created_at_ms)>=REPLAY_MS)return {a:await update(db,current,{state:'review_required',lease_until:0},now()),run:false};
  return {a:await update(db,current,{state:'creating',lease_until:now()+LEASE_MS},now()),run:true};
 });
 a=claim.a;if(!claim.run)return a;
 try{
  const order=await api(c,'/v2/checkout/orders',{method:'POST',requestId:a.create_request_id,body:{intent:'CAPTURE',purchase_units:[{reference_id:a.id,custom_id:a.id,payee:{merchant_id:a.paypal_merchant_id},amount:{currency_code:a.currency,value:(Number(a.amount_cents)/100).toFixed(2)}}],application_context:{shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW'}}});
  verifyPayPalOrder(order,a);
  return await transaction(dbPool,async db=>{const current=await attemptBy(db,a.id,true);if(current.paypal_order_id&&current.paypal_order_id!==order.id)throw fail(409,'PayPal request identity changed');return update(db,current,{paypal_order_id:order.id,state:'open',provider_status:order.status,lease_until:0},now());});
 }catch(error){
  return transaction(dbPool,async db=>{const current=await attemptBy(db,a.id,true);if(current.paypal_order_id||terminal.has(current.state))return current;return update(db,current,{state:error.code==='PAYPAL_VERIFICATION_FAILED'?'review_required':'uncertain',lease_until:0},now());});
 }
}

async function reconcileOrder(req,a,order,deps){
 const {dbPool,now}=deps,result=verifyPayPalOrder(order,a);
 if(result.status==='paid'){
  if(a.environment!=='live')throw fail(409,'Sandbox payments cannot settle live merchant orders');
  return transaction(dbPool,async db=>{
   const target=await get(db,SOLANA_TARGETS[a.target_type],a.target_id,true),current=await attemptBy(db,a.id,true);
   if(current.state==='paid'){if(current.capture_id!==result.captureId)throw fail(409,'PayPal receipt changed');return current;}
   targetMatches(current,target,{settling:true});
   const [used]=await db.query('SELECT id FROM paypal_payment_attempts WHERE capture_id=? AND id<>? LIMIT 1',[result.captureId,current.id]);
   if(used.length)throw fail(409,'This PayPal capture already belongs to another checkout','PAYPAL_CAPTURE_REUSED');
   const paidAt=new Date(now()).toISOString();
   await put(db,SOLANA_TARGETS[current.target_type],{...target,status:current.target_type==='invoice'?'paid':current.target_type==='online_order'?'confirmed':'completed',payment_status:'paid',payment_method:target.paypal_counter_verified===true?'paypal':'card',payment_provider:'paypal',transaction_id:result.captureId,paid_at:paidAt,paypal_checkout_id:current.id,payment_details:{provider:'paypal',paypal_order_id:current.paypal_order_id,capture_id:result.captureId,amount:Number(current.amount_cents)/100,currency:current.currency,...(target.paypal_counter_verified===true?{channel:'customer_phone_qr'}:{})}},true);
   const settled=await update(db,current,{state:'paid',capture_id:result.captureId,provider_status:'COMPLETED',lease_until:0,last_checked_at:now()},now());
   await audit(db,req,'paypal.payment.verified',SOLANA_TARGETS[current.target_type],current.target_id,{checkout_id:current.id,paypal_order_id:current.paypal_order_id,capture_id:result.captureId,amount:Number(current.amount_cents)/100});return settled;
  });
 }
 return transaction(dbPool,async db=>{
  const current=await attemptBy(db,a.id,true);if(terminal.has(current.state))return current;
  const state=result.status==='cancelled'?'cancelled':result.status==='declined'?'failed':result.status==='pending'?'uncertain':current.capture_requested_at?'uncertain':'open';
  return update(db,current,{state,provider_status:result.providerStatus,last_checked_at:now(),...(Number(current.lease_until)<=now()?{lease_until:0}:{})},now());
 });
}
async function fetchAndReconcile(req,a,c,deps){
 const order=await deps.api(c,'/v2/checkout/orders/'+a.paypal_order_id);
 return {a:await reconcileOrder(req,a,order,deps),order};
}
async function handleCapture(req,a,order,deps,{explicit=false}={}){
 const {dbPool,configFor,api,now}=deps;
 if(terminal.has(a.state)||a.state==='review_required'||order.status!=='APPROVED'||(order.purchase_units[0].payments?.captures||[]).length)return a;
 if(!explicit&&!a.capture_requested_at)return a;
 const c=await configFor(a.merchant_id,{db:dbPool,existing:!!a.capture_requested_at});matchesConfig(a,c);
 const claim=await transaction(dbPool,async db=>{
  const target=await get(db,SOLANA_TARGETS[a.target_type],a.target_id,true),current=await attemptBy(db,a.id,true);
  if(terminal.has(current.state)||current.state==='review_required'||Number(current.lease_until)>now())return {a:current,run:false};
  targetMatches(current,target);await noOtherPayment(db,target,current.target_type);
  if(current.capture_requested_at&&now()-Number(current.capture_requested_at)>=REPLAY_MS)return {a:await update(db,current,{state:'review_required',lease_until:0},now()),run:false};
  // Recheck entitlement within the target lock before the first financial operation.
  if(!current.capture_requested_at)matchesConfig(current,await configFor(current.merchant_id,{db,lock:true}));
  return {a:await update(db,current,{state:'capturing',lease_until:now()+LEASE_MS,capture_requested_at:current.capture_requested_at||now()},now()),run:true};
 });
 a=claim.a;if(!claim.run)return a;
 try{
  await api(c,'/v2/checkout/orders/'+a.paypal_order_id+'/capture',{method:'POST',body:{},requestId:a.capture_request_id});
  // GET supplies the complete payee and purchase-unit binding, even when capture's response is minimal.
  return (await fetchAndReconcile(req,a,c,deps)).a;
 }catch(error){
  return transaction(dbPool,async db=>{const current=await attemptBy(db,a.id,true);if(terminal.has(current.state))return current;return update(db,current,{state:['PAYPAL_VERIFICATION_FAILED','PAYPAL_TARGET_CHANGED','PAYPAL_CAPTURE_REUSED'].includes(error.code)?'review_required':'uncertain',lease_until:0},now());});
 }
}
function dependencies(options={}){return {dbPool:options.dbPool||pool,configFor:options.configFor||requirePayPalConfig,api:options.api||callPayPalApi,now:options.now||Date.now};}
export async function createPayPalCheckout(req,options={}){
 assertLivePayPalRequest(req);const deps=dependencies(options),{dbPool,configFor,now}=deps,b=req.body||{},type=solanaTargetType(b.target_type),entity=SOLANA_TARGETS[type],id=text(type==='invoice'?b.invoice_id:b.order_id,100);
 // Only the server-only counter workflow may open this distinct phone-QR tender.
 // A request body flag cannot unblock legacy hosted-card POS endpoints.
 if(type!=='order'||options.posQR!==true)assertHostedCheckoutChannel(type);
 const target=await get(dbPool,entity,id);await authorizeTarget(req,target,type,dbPool);
 if(!target)throw fail(404,'Payment target not found');
 if(type==='order'&&(!req.user||target.paypal_counter_verified!==true||target.payment_channel!=='customer_phone_qr'||!/^[a-f0-9]{64}$/.test(target.paypal_counter_request_hash||'')))throw fail(403,'Prepare the customer-phone checkout from an authorized POS station first');
 const token=crypto.randomBytes(32).toString('hex');secrets();
 let a=await transaction(dbPool,async db=>{
  const current=await get(db,entity,id,true);await authorizeTarget(req,current,type,db);
  const targetKey=kind(type)+':'+id;
  const [[old]]=await db.query('SELECT * FROM paypal_payment_attempts WHERE target_key=? FOR UPDATE',[targetKey]);
  if(old){
   if(old.merchant_id!==current.merchant_id||Number(old.amount_cents)!==paypalAmountCents(type==='invoice'?current.amount:current.total))throw fail(409,'Existing PayPal checkout must be reconciled before changing its amount');
   if(old.state==='paid'){if(current.payment_provider!=='paypal'||current.transaction_id!==old.capture_id)throw fail(409,'Payment target requires reconciliation');return old;}
   matchesConfig(old,await configFor(current.merchant_id,{db,existing:true}));assertPayableSolanaTarget(current,type);return old;
  }
  const total=paypalAmountCents(assertPayableSolanaTarget(current,type)),c=liveConfig(await configFor(current.merchant_id,{db,lock:true}));
  await noOtherPayment(db,current,type);
  const attempt={id:crypto.randomUUID(),target_key:targetKey,target_type:type,target_id:id,merchant_id:current.merchant_id,client_id:c.clientId,paypal_merchant_id:c.paypalMerchantId,environment:c.environment,currency:c.currency,amount_cents:total,token_hash:digest(token),token_cipher:seal(token,secrets(),'paypal-checkout'),create_request_id:crypto.randomUUID(),capture_request_id:crypto.randomUUID(),paypal_order_id:null,capture_id:null,state:'creating',provider_status:null,lease_until:0,capture_requested_at:null,last_checked_at:0,created_at_ms:now(),updated_at_ms:now()};
  const columns=Object.keys(attempt);await db.query('INSERT INTO paypal_payment_attempts ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')',Object.values(attempt));
  await audit(db,req,'paypal.checkout.created',entity,id,{checkout_id:attempt.id,amount:total/100});return attempt;
 });
 a=await ensureProviderOrder(a,deps);
 return publicAttempt(a,unseal(a.token_cipher,secrets(),'paypal-checkout'));
}
async function inspectCheckout(req,options,explicit){
 const deps=dependencies(options),{dbPool,configFor,now}=deps;let {a,token}=await capability(req,dbPool);
 if(terminal.has(a.state))return publicAttempt(a,token);
 if(!a.paypal_order_id){a=await ensureProviderOrder(a,deps);return publicAttempt(a,token);}
 if(Number(a.lease_until)>now())return publicAttempt(a,token);
 if(!explicit&&now()-Number(a.last_checked_at)<2500)return publicAttempt(a,token);
 const c=await configFor(a.merchant_id,{db:dbPool,existing:true});matchesConfig(a,c);
 try{
  const fresh=await fetchAndReconcile(req,a,c,deps);a=fresh.a;
  a=await handleCapture(req,a,fresh.order,deps,{explicit});
 }catch(error){
  if(error.code!=='PAYPAL_RESPONSE_UNCERTAIN')throw error;
  a=await transaction(dbPool,async db=>{const current=await attemptBy(db,a.id,true);return terminal.has(current.state)?current:update(db,current,{state:Number(current.lease_until)>now()?current.state:'uncertain',last_checked_at:now()},now());});
 }
 return publicAttempt(a,token);
}
export const getPayPalCheckout=(req,options={})=>inspectCheckout(req,options,false);
export const capturePayPalCheckout=(req,options={})=>inspectCheckout(req,options,true);

export async function reconcilePayPalPayments(options={}){
 const deps=dependencies(options),[rows]=await deps.dbPool.query("SELECT * FROM paypal_payment_attempts WHERE capture_requested_at IS NOT NULL AND state IN ('capturing','uncertain','open') AND lease_until<=? ORDER BY updated_at_ms ASC LIMIT 10",[deps.now()]);
 const result={checked:0,paid:0,pending:0,needs_attention:0};
 for(const a of rows){
  result.checked++;
  try{
   const token=unseal(a.token_cipher,secrets(),'paypal-checkout');
   const status=await getPayPalCheckout({body:{checkout_id:a.id,checkout_token:token},ip:null},deps);
   if(status.status==='paid')result.paid++;else if(status.status==='review_required')result.needs_attention++;else result.pending++;
  }catch{result.needs_attention++;}
 }
 return result;
}
let workerStarted=false;
export function startPayPalReconciliation(options={}){
 if(workerStarted)return;workerStarted=true;let busy=false;
 const run=async()=>{if(busy)return;busy=true;try{await reconcilePayPalPayments(options);}catch{/* Retry on the next bounded pass; never log provider responses or capabilities. */}finally{busy=false;}};
 const timer=setInterval(run,30000);timer.unref?.();void run();
 return ()=>{clearInterval(timer);workerStarted=false;};
}
