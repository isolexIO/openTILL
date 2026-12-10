// MoonPay hosted Gateway top-ups only. Neither opening nor returning from the
// provider settles an openTILL order. Wallet balances and payments are independently
// verified by their existing Solana workflows.
import {createHmac,randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {PublicKey} from '@solana/web3.js';
export const DUC_ONRAMP_MINT='HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
export const DUC_ONRAMP_DOCS='https://dev.moonpay.com/widget/gateway-integration';
const API='https://api.moonpay.com';
const RETURN_URL='https://main.opentill.io/SMPFWallet?moonpay_return=1';
const MAX_RESPONSE_BYTES=32768;
const fail=(status,message,code)=>Object.assign(new Error(message),{status,code});
const keyValid=(value,prefix)=>typeof value==='string'&&new RegExp(`^${prefix}[A-Za-z0-9_-]{8,200}$`).test(value);
function configuration(env){
 const publishableKey=env.MOONPAY_PUBLISHABLE_KEY||'',secretKey=env.MOONPAY_SECRET_KEY||'';
 return {
  publishableKey,secretKey,
  publishableKeyPresent:keyValid(publishableKey,'pk_live_'),
  secretKeyPresent:keyValid(secretKey,'sk_live_'),
  gatewayApprovalRecorded:env.MOONPAY_GATEWAY_APPROVED==='true',
  ipEnforcementRecorded:env.MOONPAY_IP_ENFORCEMENT_APPROVED==='true',
  trustedProxyRecorded:env.MOONPAY_PROXY_IP_VERIFIED==='true',
  requestedEnabled:env.MOONPAY_DUC_TOPUP_ENABLED==='true',
  correctMint:!env.DUC_MINT_ADDRESS||env.DUC_MINT_ADDRESS===DUC_ONRAMP_MINT,
  sandboxPublishableKey:env.MOONPAY_SANDBOX_PUBLISHABLE_KEY||'',
  sandboxSecretKey:env.MOONPAY_SANDBOX_SECRET_KEY||'',
  sandboxEnabled:env.MOONPAY_SANDBOX_ENABLED==='true'
 };
}
function liveBlock(c){
 if(!c.correctMint)return 'mint_configuration_mismatch';
 if(!c.publishableKeyPresent||!c.secretKeyPresent)return 'partner_credentials_required';
 if(!c.gatewayApprovalRecorded)return 'gateway_approval_required';
 if(!c.ipEnforcementRecorded)return 'ip_enforcement_approval_required';
 if(!c.trustedProxyRecorded)return 'trusted_client_ip_configuration_required';
 if(!c.requestedEnabled)return 'disabled';
 return null;
}
function sandboxReady(c){
 return c.sandboxEnabled&&c.trustedProxyRecorded
  &&keyValid(c.sandboxPublishableKey,'pk_test_')&&keyValid(c.sandboxSecretKey,'sk_test_');
}
export function authorizeUser(req){
 if(!req.user?.id)throw fail(401,'Sign-in required','SIGN_IN_REQUIRED');
 if(req.merchantPreview||req.merchantContext||req.user.is_impersonating||req.user.demo_session||req.demoSession)throw fail(403,'Card top-ups are unavailable in preview or demo sessions.','ONRAMP_PREVIEW_FORBIDDEN');
}
export function authorizeDucOnrampAdmin(req){
 if(!req.user)throw fail(401,'Sign-in required','SIGN_IN_REQUIRED');
 if(!['root_admin','super_admin'].includes(req.user.role)||req.merchantPreview||req.merchantContext||req.user.is_impersonating||req.user.demo_session||req.demoSession)throw fail(403,'Super Admin permission outside preview and demo sessions is required.','ONRAMP_ADMIN_REQUIRED');
}
function clientIpUsable(value){try{canonicalOnrampIp(value);return true;}catch{return false;}}
function safeConfiguration(c,clientIp){
 return {
  client_ip_usable:clientIpUsable(clientIp),client_ip_source:'socket_or_verified_loopback_proxy',
  live_publishable_key_present:c.publishableKeyPresent,
  live_secret_key_present:c.secretKeyPresent,
  gateway_approval_recorded:c.gatewayApprovalRecorded,
  ip_enforcement_approval_recorded:c.ipEnforcementRecorded,
  trusted_client_ip_verified:c.trustedProxyRecorded,
  enable_requested:c.requestedEnabled,mint_matches:c.correctMint,
  hosted_gateway_integration_complete:true,
  sandbox_publishable_key_present:keyValid(c.sandboxPublishableKey,'pk_test_'),
  sandbox_secret_key_present:keyValid(c.sandboxSecretKey,'sk_test_'),
  sandbox_enabled:c.sandboxEnabled,sandbox_ready:sandboxReady(c),
  sandbox_asset:'SOL',sandbox_network:'devnet',sandbox_duc_supported:false
 };
}
function statusView(c,{administrative=false,catalog=null,reason=liveBlock(c),clientIp}={}){
 const ready=!reason&&catalog?.found===true;
 return {
  success:true,provider:'moonpay_gateway',network:'solana',mint:DUC_ONRAMP_MINT,
  ready,checkout_enabled:ready,top_up_only:true,pays_order:false,
  reason:ready?null:reason||'catalog_verification_required',
  message:ready
   ?'MoonPay can provide a live DUC purchase quote. Eligibility, verification, fees and final token delivery are determined by MoonPay. This does not pay an openTILL order.'
   :'Card-funded DUC top-ups require approved Live MoonPay Gateway access, IP enforcement and exact-token eligibility before activation.',
  documentation_url:DUC_ONRAMP_DOCS,
  ...(catalog?{catalog}:{}),
  ...(administrative?{configuration:safeConfiguration(c,clientIp)}:{})
 };
}

async function readBoundedJson(response) {
  if (Number(response.headers?.get('content-length')) > MAX_RESPONSE_BYTES) throw fail(502, 'MoonPay returned an unexpected response.', 'ONRAMP_PROVIDER_RESPONSE');
  // Read a bounded stream so a malformed provider response cannot exhaust memory.
  const reader = response.body?.getReader?.();
  if (!reader) throw fail(502, 'MoonPay returned an unexpected response.', 'ONRAMP_PROVIDER_RESPONSE');
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw fail(502, 'MoonPay returned an unexpected response.', 'ONRAMP_PROVIDER_RESPONSE');
      }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (e) {
    if (e.status) throw e;
    throw fail(502, 'MoonPay returned an unexpected response.', 'ONRAMP_PROVIDER_RESPONSE');
  } finally { reader.releaseLock(); }
}


// Cache only catalog metadata, never a customer URL, wallet, IP or provider error.
let catalogCache=null;
async function fetchDucCatalog(c,{fetchImpl=globalThis.fetch,force=false,clock=Date.now}={}){
 if(!force&&catalogCache?.key===c.publishableKey&&catalogCache.until>clock())return catalogCache.value;
 const url=new URL('/v1/defi/token',API);url.searchParams.set('apiKey',c.publishableKey);url.searchParams.set('contractAddress',DUC_ONRAMP_MINT);url.searchParams.set('networkCode','solana');
 let response;try{response=await fetchImpl(url.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});}catch{throw fail(502,'The MoonPay catalog could not be reached. Try again later.','ONRAMP_PROVIDER_UNAVAILABLE');}
 if(response.status===404){await response.body?.cancel?.().catch(()=>{});const value={found:false,checked_at:new Date(clock()).toISOString()};catalogCache={key:c.publishableKey,until:clock()+30000,value};return value;}
 if(!response.ok){await response.body?.cancel?.().catch(()=>{});throw fail(502,'MoonPay did not authorize or complete the catalog check. Verify partner access in the MoonPay dashboard.','ONRAMP_CATALOG_UNAVAILABLE');}
 const token=await readBoundedJson(response);
 if(!token||token.address!==DUC_ONRAMP_MINT||token.networkCode!=='solana'||!Number.isInteger(token.decimals)||token.decimals<0||token.decimals>18)throw fail(502,'MoonPay did not return the exact DUC token on Solana.','ONRAMP_TOKEN_MISMATCH');
 const value={found:true,mint:DUC_ONRAMP_MINT,network:'solana',decimals:token.decimals,checked_at:new Date(clock()).toISOString()};catalogCache={key:c.publishableKey,until:clock()+60000,value};return value;
}
export async function getDucOnrampStatus({env=process.env,administrative=false,fetchImpl=globalThis.fetch,clientIp}={}){
 const c=configuration(env),reason=liveBlock(c);if(reason)return statusView(c,{administrative,reason,clientIp});
 try{const catalog=await fetchDucCatalog(c,{fetchImpl});return statusView(c,{administrative,catalog,reason:catalog.found?null:'duc_not_available',clientIp});}catch{return statusView(c,{administrative,reason:'catalog_unavailable',clientIp});}
}
export async function checkDucOnrampCatalog(req,{env=process.env,fetchImpl=globalThis.fetch}={}){
 authorizeDucOnrampAdmin(req);const c=configuration(env);
 if(!c.correctMint)throw fail(409,'The configured DUC mint does not match this integration.','ONRAMP_MINT_MISMATCH');
 if(!c.publishableKeyPresent||!c.secretKeyPresent)throw fail(409,'Configure the approved MoonPay Live partner credentials on the server first.','ONRAMP_CREDENTIALS_REQUIRED');
 if(!c.gatewayApprovalRecorded)throw fail(409,'MoonPay must enable Gateway for the partner account before this check.','ONRAMP_APPROVAL_REQUIRED');
 const catalog=await fetchDucCatalog(c,{fetchImpl,force:true});return statusView(c,{administrative:true,catalog,reason:liveBlock(c)||(!catalog.found?'duc_not_available':null),clientIp:onrampIpDiagnostic(req,{env})});
}
export function canonicalOnrampIp(value){
 if(typeof value!=='string'||value.length>100||value!==value.trim()||value.includes(',')||value.includes('%')){
  throw fail(503,'A verified public client IP is required for MoonPay.','ONRAMP_CLIENT_IP_UNAVAILABLE');
 }
 let ip=value;
 const bracket=/^\[([0-9a-f:]+)\](?::\d{1,5})?$/i.exec(ip);
 if(bracket)ip=bracket[1];
 else if(/^\d+\.\d+\.\d+\.\d+:\d{1,5}$/.test(ip))ip=ip.slice(0,ip.lastIndexOf(':'));
 if(isIP(ip)===6){
  ip=new URL('http://['+ip+']/').hostname.slice(1,-1);
  if(ip.startsWith('::ffff:')){
   const parts=ip.slice(7).split(':');
   if(parts.length===2){
    const n=(parseInt(parts[0],16)*65536)+parseInt(parts[1],16);
    ip=[n>>>24,(n>>>16)&255,(n>>>8)&255,n&255].join('.');
   }
  }
 }
 const kind=isIP(ip);
 let privateIp=!kind;
 if(kind===4){
  const [a,b]=ip.split('.').map(Number);
  privateIp=a===0||a===10||a===127||a>=224||(a===169&&b===254)
   ||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127);
 }
 if(kind===6)privateIp=ip==='::'||ip==='::1'||/^(?:fc|fd|ff|fe[89ab])/i.test(ip);
 if(privateIp)throw fail(503,'A verified public client IP is required for MoonPay.','ONRAMP_CLIENT_IP_UNAVAILABLE');
 return ip;
}
export function resolveOnrampClientIp(req,{env=process.env}={}){
 const socket=req.socket?.remoteAddress;
 const loopback=typeof socket==='string'&&(
  socket==='::1'||(isIP(socket)===4&&socket.startsWith('127.'))
  ||(isIP(socket)===6&&(/^::ffff:127\./i.test(socket)||/^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/i.test(socket)))
 );
 if(loopback&&env.MOONPAY_TRUST_LOOPBACK_PROXY==='true'){
  // This opt-in is valid only after proving that the local hosting proxy appends
  // the real client address. An untrusted leading XFF value is never selected.
  const forwarded=req.headers?.['x-forwarded-for'];
  if(typeof forwarded!=='string'||forwarded.length>4096){
   throw fail(503,'A verified public client IP is required for MoonPay.','ONRAMP_CLIENT_IP_UNAVAILABLE');
  }
  return canonicalOnrampIp(forwarded.split(',').at(-1).trim());
 }
 // Direct connections never trust forwarding headers or Express's proxy-derived
 // req.ip. Private proxy peers remain unavailable unless explicitly reviewed.
 return canonicalOnrampIp(socket);
}
export function onrampIpDiagnostic(req,{env=process.env}={}){
 try{return resolveOnrampClientIp(req,{env});}catch{return null;}
}
export const moonPayHmac=(value,secretKey)=>createHmac('sha256',secretKey).update(value).digest('base64');
export function signMoonPayUrl(unsigned,secretKey){
 const signature=moonPayHmac(new URL(unsigned).search,secretKey);
 return unsigned+'&signature='+encodeURIComponent(signature);
}
function advisoryAmount(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='usd_amount'))throw fail(400,'Only a USD purchase estimate may be supplied.','ONRAMP_INVALID_INPUT');
 const input=body.usd_amount;if(input==null||input==='')return null;
 if(!['string','number'].includes(typeof input)||!/^\d{1,5}(?:\.\d{1,2})?$/.test(String(input))||Number(input)<1||Number(input)>10000)throw fail(400,'Enter a USD estimate between 1 and 10,000 with at most two decimal places.','ONRAMP_INVALID_AMOUNT');return Number(input).toFixed(2);
}
function solanaWallet(value){
 try{
  if(typeof value!=='string')return null;
  const key=new PublicKey(value);
  return PublicKey.isOnCurve(key.toBytes())?key.toBase58():null;
 }catch{return null;}
}
export async function verifiedCurrentWallet(req,db){
 const [[user]]=await db.query('SELECT id,status,profile FROM users WHERE id=? LIMIT 1',[req.user.id]);
 let profile;
 try{profile=typeof user?.profile==='string'?JSON.parse(user.profile):user?.profile||{};}
 catch{throw fail(409,'Reconnect your current Solana wallet before buying crypto.','ONRAMP_WALLET_REQUIRED');}
 if(!user||user.id!==req.user.id||user.status!=='active'||profile.is_demo||profile.demo_session||profile.demo_session_id){
  throw fail(403,'An active live account is required.','ONRAMP_ACCOUNT_REQUIRED');
 }
 const preferred=profile.smpf_wallet_address||profile.solana_wallet_address||profile.wallet_address;
 if(preferred){
  const address=solanaWallet(preferred);
  if(!address)throw fail(409,'Link and verify your current Solana wallet before buying crypto.','ONRAMP_WALLET_REQUIRED');
  const [[proof]]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ?',[user.id,address]);
  if(!proof||proof.wallet_address!==address){
   // Never substitute another linked address when the selected wallet lost proof.
   throw fail(409,'Link and verify your current Solana wallet before buying crypto.','ONRAMP_WALLET_REQUIRED');
  }
  return address;
 }
 // Wallet-only signups already have an ownership-verified login wallet but may
 // not yet have an SMPF profile field. Only one unambiguous Solana link is safe.
 const [links]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=? LIMIT 101',[user.id]);
 const candidates=[...new Set(links.map(link=>solanaWallet(link.wallet_address)).filter(Boolean))];
 if(links.length>100||candidates.length>1){
  throw fail(409,'Link your preferred SMPF wallet before buying crypto; this account has multiple verified wallets.','ONRAMP_WALLET_SELECTION_REQUIRED');
 }
 if(!candidates.length)throw fail(409,'Link and verify a Solana wallet before buying crypto.','ONRAMP_WALLET_REQUIRED');
 return candidates[0];
}
export async function getDucOnrampWallet(req,{db}={}){
 authorizeUser(req);
 const wallet=await verifiedCurrentWallet(req,db);
 return {success:true,wallet_address:wallet,mint:DUC_ONRAMP_MINT,network:'solana',ownership_verified:true};
}
function signedSession(c,{wallet,ip,usd,sandbox=false,id=randomUUID()}){
 const url=new URL(sandbox?'https://buy-sandbox.moonpay.com/':'https://buy.moonpay.com/v2/buy');
 const publicKey=sandbox?c.sandboxPublishableKey:c.publishableKey;
 const secretKey=sandbox?c.sandboxSecretKey:c.secretKey;
 url.searchParams.set('apiKey',publicKey);
 if(sandbox)url.searchParams.set('currencyCode','sol');
 else{
  url.searchParams.set('contractAddress',DUC_ONRAMP_MINT);
  url.searchParams.set('networkCode','solana');
 }
 url.searchParams.set('walletAddress',wallet);
 url.searchParams.set('baseCurrencyCode','usd');
 if(usd)url.searchParams.set('baseCurrencyAmount',usd);
 url.searchParams.set('redirectURL',RETURN_URL);
 url.searchParams.set('externalTransactionId',id);
 url.searchParams.set('allowedIpAddress',moonPayHmac(ip,secretKey));
 return {
  success:true,provider:sandbox?'moonpay_sandbox':'moonpay_gateway',
  environment:sandbox?'sandbox':'live',url:signMoonPayUrl(url.href,secretKey),
  wallet_address:wallet,usd_amount:usd,mint:sandbox?null:DUC_ONRAMP_MINT,
  token:sandbox?'SOL':'DUC',network:sandbox?'devnet':'solana',
  top_up_only:true,pays_order:false,amount_is_estimate:true
 };
}
export async function prepareDucOnramp(req,{env=process.env,db,fetchImpl=globalThis.fetch}={}){
 authorizeUser(req);
 const c=configuration(env);
 if(liveBlock(c))throw fail(503,'Live DUC top-ups are not activated. Complete the MoonPay setup requirements first.','ONRAMP_SETUP_REQUIRED');
 const usd=advisoryAmount(req.body||{});
 // Resolve from the actual socket and only the explicitly reviewed local proxy.
 // Never use a customer-supplied IP address from the request body.
 const ip=resolveOnrampClientIp(req,{env});
 const wallet=await verifiedCurrentWallet(req,db);
 const catalog=await fetchDucCatalog(c,{fetchImpl,force:true});
 if(!catalog.found)throw fail(409,'DUC is not available for this MoonPay Gateway integration.','ONRAMP_TOKEN_UNAVAILABLE');
 return signedSession(c,{wallet,ip,usd});
}
export async function prepareMoonPaySandbox(req,{env=process.env,db}={}){
 authorizeDucOnrampAdmin(req);
 authorizeUser(req);
 const c=configuration(env);
 if(!sandboxReady(c))throw fail(503,'Configure and enable the isolated MoonPay sandbox keys and verified client IP first.','ONRAMP_SANDBOX_SETUP_REQUIRED');
 const usd=advisoryAmount(req.body||{});
 const ip=resolveOnrampClientIp(req,{env});
 const wallet=await verifiedCurrentWallet(req,db);
 return signedSession(c,{wallet,ip,usd,sandbox:true});
}
