import {createHash} from 'node:crypto';
import pool from './db.js';
import {seal,unseal} from './north-core.js';
import {commerceId,verifyCommerceWebhook} from './moonpay-commerce-api.js';

export const siteEndpoint='https://main.opentill.io/api/webhooks/moonpay-site';
const purpose='site-commerce-webhook-v1';
const hash=s=>createHash('sha256').update(s).digest('hex');
const secret=()=>{
  if ((process.env.JWT_SECRET||'').length<32) throw Error('Webhook key unavailable');
  return process.env.JWT_SECRET;
};
let initialized;
export function ensureHook(){
  return initialized||=(async()=>{
    await pool.query('CREATE TABLE IF NOT EXISTS site_commerce_hook (id TINYINT PRIMARY KEY, state VARCHAR(16) NOT NULL, envelope TEXT NULL, checked_at TIMESTAMP NULL, received_at TIMESTAMP NULL) ENGINE=InnoDB');
    await pool.query('CREATE TABLE IF NOT EXISTS site_commerce_hook_targets (paylink CHAR(24) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, attempt CHAR(36) NOT NULL UNIQUE, token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, notified_at TIMESTAMP NULL) ENGINE=InnoDB');
  })().catch(err=>{initialized=null;throw err;});
}
export async function readHook(db=pool){
  await ensureHook();
  const [[row]]=await db.query('SELECT state,envelope,received_at FROM site_commerce_hook WHERE id=1');
  if(row?.state!=='registered'||!row.envelope)return null;
  const hook=JSON.parse(unseal(row.envelope,secret(),purpose));
  if(hook.targetUrl!==siteEndpoint||!commerceId(hook.company)||!hook.sharedToken)throw Error('Endpoint requires review');
  return {...hook,received_at:row.received_at};
}
export async function hookInfo(){
  const hook=await readHook();
  return {endpoint_configured:!!hook,endpoint_last_event:hook?.received_at||null};
}
// Invoked only by the authorized server deployment command. Never expose
// registration, destination or the one-time secret to browser clients.
export async function provisionSiteHook({db=pool,apiKey,secret:bearer,send=fetch}){
  if(!apiKey||!bearer)throw Error('Missing Commerce credentials');
  const key=secret();
  const url=new URL('https://api.hel.io/v1/webhook/paylink/api-key');
  url.searchParams.set('apiKey',apiKey);
  const request={name:'openTILL site purchases',targetUrl:siteEndpoint};
  const [claim]=await db.query("INSERT IGNORE INTO site_commerce_hook(id,state) VALUES (1,'creating')");
  if(claim.affectedRows!==1)throw Error('Registration already exists or needs review');
  const response=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+bearer,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(request)});
  if(!response.ok)throw Object.assign(Error('Provider did not confirm registration'),{providerStatus:response.status});
  const data=await response.json();
  if(!data||typeof data.sharedToken!=='string'||data.sharedToken.length<16||data.sharedToken.length>4096)throw Error('Missing webhook secret');
  const hook={id:data.id,company:data.company?.id||data.company,targetUrl:data.targetUrl,sharedToken:data.sharedToken};
  const valid=commerceId(hook.company)&&commerceId(hook.id)&&!data.paylink&&hook.targetUrl===siteEndpoint;
  // Preserve any returned token encrypted even if the response needs manual review.
  const envelope=seal(JSON.stringify(hook),key,purpose);
  const [saved]=await db.query("UPDATE site_commerce_hook SET state=?,envelope=?,checked_at=UTC_TIMESTAMP() WHERE id=1 AND state='creating'",[valid?'registered':'review',envelope]);
  if(saved.affectedRows!==1||!valid)throw Error('Endpoint needs review');
  return {registered:true};
}
export async function linkAttempt(db,a){
  if(!commerceId(a.paylink_id)||!a.charge_token)throw Error('Incomplete Commerce charge');
  await db.query('INSERT INTO site_commerce_hook_targets(paylink,attempt,token_hash) VALUES (?,?,?)',[a.paylink_id,a.id,hash(a.charge_token)]);
}
export async function notifySite(event,db=pool){
  const id=event?.transactionObject?.paylinkId;
  if(event?.event!=='CREATED'||!commerceId(id))return false;
  const token=event.chargeToken;
  if(token!=null&&(typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token)))return false;
  // A signed message can only move an existing charge to the front of the
  // reconciliation queue once. No money, identity, status or price comes from it.
  const [result]=await db.query(
    "UPDATE site_commerce_hook_targets t JOIN site_commerce_attempts a ON a.id=t.attempt SET t.notified_at=UTC_TIMESTAMP(),a.checked=0 WHERE t.paylink=? AND (? IS NULL OR t.token_hash=?) AND t.notified_at IS NULL AND a.charge_id IS NOT NULL AND a.state IN ('verifying','open','pending','review')",
    [id,token??null,token?hash(token):null]);
  if(result.affectedRows>0)await db.query('UPDATE site_commerce_hook SET received_at=UTC_TIMESTAMP() WHERE id=1');
  return result.affectedRows>0;
}
export function createSiteHook({load=readHook,notify=notifySite}={}){
  return async(req,res)=>{
    res.set('Cache-Control','no-store');
    const signature=req.get('x-signature');
    if(!Buffer.isBuffer(req.body)||!/^[a-f0-9]{64}$/.test(signature||''))return res.sendStatus(401);
    try{
      const hook=await load();
      if(!verifyCommerceWebhook(req.body,signature,hook?.sharedToken))return res.sendStatus(401);
      let event;
      try{event=JSON.parse(req.body.toString('utf8'));}catch{return res.sendStatus(400);}
      await notify(event);
      return res.status(200).json({success:true});
    }catch{return res.sendStatus(503);}
  };
}
