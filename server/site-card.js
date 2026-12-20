import {billingEvents,inspectFirstCycle,notifyBilling} from './support-renewals.js';
// Isolex's own sales only. Never send Stripe-Account, transfers or application fees.
import pool from './db.js';
import {audit,fail,transaction} from './workflow-store.js';
import {seal,unseal} from './north-core.js';
import {merchantStripeRequest,stripeMerchantEnvironment,verifyMerchantStripeSignature} from './stripe-merchant-api.js';
const stripe=(path,options={})=>merchantStripeRequest(path,{...options,siteCheckoutVersion:true});

export const provider='stripe_site';
export const endpoint='https://main.opentill.io/api/webhooks/site-card';
const events=['checkout.session.completed','checkout.session.expired',...billingEvents];
const kinds=Object.freeze({chip:'Chip license',ad:'Advertising campaign',plan:'One month of support',invoice:'One-time invoice'});
const problem=()=>fail(409,'Stripe checkout could not be verified. Check the original payment before trying again.');
const secret=()=>{
  if((process.env.JWT_SECRET||'').length<32)throw problem();
  return process.env.JWT_SECRET;
};
let initialized;
export function ensureCards(){
  return initialized||=(async()=>{
    await pool.query('CREATE TABLE IF NOT EXISTS site_card_profile (id TINYINT PRIMARY KEY,version INT UNSIGNED NOT NULL DEFAULT 0,enabled BOOLEAN NOT NULL DEFAULT FALSE,chips BOOLEAN NOT NULL DEFAULT FALSE,envelope TEXT NULL,received_at TIMESTAMP NULL) ENGINE=InnoDB');
    await pool.query('INSERT IGNORE INTO site_card_profile(id) VALUES (1)');
  })().catch(e=>{initialized=null;throw e;});
}
export async function cardProfile(db=pool,lock=false){
  await ensureCards();
  const [[row]]=lock?await db.query('SELECT * FROM site_card_profile WHERE id=1 FOR UPDATE'):await db.query('SELECT * FROM site_card_profile WHERE id=1');
  const config=row.envelope?JSON.parse(unseal(row.envelope,secret(),'site-card-v1')):{};
  let live=false;
  try{live=stripeMerchantEnvironment()==='live';}catch{}
  return {...config,version:Number(row.version),enabled:!!Number(row.enabled),chips:!!Number(row.chips),received_at:row.received_at,
    ready:!!(live&&config.account&&config.hook&&config.signing)};
}
export function cardStatus(p){
  return {success:true,configured:!!p.ready,available:!!(p.ready&&p.enabled),chips:!!(p.ready&&p.enabled&&p.chips),minimum_cents:50};
}
export const cardAllowed=(p,kind)=>Object.hasOwn(kinds,kind)&&cardStatus(p).available&&(kind!=='chip'||p.chips);
function adminStatus(p){
  return {...cardStatus(p),enabled:p.enabled,chip_enabled:p.chips,version:p.version,received_at:p.received_at,endpoint};
}
export async function checkAccount(expected,api=stripe){
  const a=await api('account');
  if(!/^acct_[A-Za-z0-9]+$/.test(a.id)||expected&&expected!==a.id||a.default_currency!=='usd'||
     !a.charges_enabled||!a.payouts_enabled||a.capabilities?.card_payments!=='active')throw problem();
  return a.id;
}
function verifyHook(hook){
  if(hook.url!==endpoint||hook.status!=='enabled'||hook.livemode!==true||!/^we_[A-Za-z0-9]+$/.test(hook.id)||
     !events.every(e=>hook.enabled_events?.includes(e)))throw problem();
}
// One-time operations provisioner. The returned signing secret goes straight to encrypted storage.
export async function provisionSiteCard(){
  if(stripeMerchantEnvironment()!=='live')throw problem();
  const account=await checkAccount();
  const key=secret();
  await ensureCards();
  return transaction(pool,async db=>{
    const current=await cardProfile(db,true);
    if(current.hook){
      if(current.account!==account||!current.ready)throw problem();
      verifyHook(await stripe('webhook_endpoints/'+current.hook));
      return {registered:true};
    }
    const hooks=await stripe('webhook_endpoints?limit=100');
    if(hooks.has_more)throw problem();
    const existing=hooks.data.find(h=>h.url===endpoint);
    if(existing)throw problem();
    const hook=await stripe('webhook_endpoints',{method:'POST',key:'opentill-site-card-v1-'+account,
      params:{url:endpoint,...Object.fromEntries(events.map((v,i)=>['enabled_events['+i+']',v])),connect:'false',
        'metadata[scope]':'opentill_platform_v1',description:'openTILL site purchases'}});
    verifyHook(hook);
    if(typeof hook.secret!=='string'||hook.secret.length<20)throw problem();
    const envelope=seal(JSON.stringify({account,hook:hook.id,signing:hook.secret}),key,'site-card-v1');
    await db.query('UPDATE site_card_profile SET envelope=?,version=version+1 WHERE id=1',[envelope]);
    await audit(db,{ip:null},'site.commerce.card.register','SiteCardProfile','1',{registered:true});
    return {registered:true};
  });
}
export async function manageCards(req){
  const input=req.body||{},before=await cardProfile();
  if(input.action==='read')return adminStatus(before);
  if(input.action!=='save'||typeof input.enabled!=='boolean'||typeof input.chips!=='boolean')throw fail(400,'Choose a site checkout setting.');
  if(input.enabled){
    if(!before.ready)throw problem();
    await checkAccount(before.account);
    verifyHook(await stripe('webhook_endpoints/'+before.hook));
  }
  return transaction(pool,async db=>{
    const p=await cardProfile(db,true);
    if(p.version!==input.version||p.version!==before.version)throw fail(409,'Refresh payment settings before saving.');
    await db.query('UPDATE site_card_profile SET enabled=?,chips=?,version=version+1 WHERE id=1',[input.enabled,input.chips]);
    await audit(db,req,'site.commerce.card.settings','SiteCardProfile','1',{enabled:input.enabled,chips:input.chips,version:p.version+1});
    return adminStatus(await cardProfile(db));
  });
}
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
const sessionId=s=>typeof s==='string'&&/^cs_live_[A-Za-z0-9]{10,180}$/.test(s);
export function hostedCardURL(url,id){
  if(!sessionId(id)||typeof url!=='string'||url.length>8192||/[\s\\]/.test(url))throw problem();
  // Stripe issues both checkout paths. Match the entire origin, path and reserved session.
  const base=url.split(/[?#]/,1)[0];
  if(!['https://checkout.stripe.com/c/pay/'+id,'https://checkout.stripe.com/g/pay/'+id].includes(base))throw problem();
  return url;
}
function checkAttempt(a){
  if(a.recurring&&(a.kind!=='plan'||a.consent_version!=='support-monthly-v1'||a.consent_cents!==a.amount_cents))throw problem();
  if(a.provider!==provider||!uuid(a.id)||!Object.hasOwn(kinds,a.kind)||!Number.isSafeInteger(a.amount_cents)||
     a.amount_cents<50||a.amount_cents>99999999||!/^acct_[A-Za-z0-9]+$/.test(a.card_account))throw problem();
}
function matchesMeta(m,a){return m?.opentill_site===a.id&&m?.kind===a.kind;}
function checkSession(s,a){
  checkAttempt(a);
  if(!sessionId(s.id)||a.session_id&&s.id!==a.session_id||s.object!=='checkout.session'||s.livemode!==true||
    s.client_reference_id!==a.id||!matchesMeta(s.metadata,a)||s.mode!==(a.recurring?'subscription':'payment')||s.currency!=='usd'||
    s.amount_total!==a.amount_cents||s.amount_subtotal!==a.amount_cents||s.expires_at!==Math.floor(a.expires_at_ms/1000)||
    !a.recurring&&s.subscription||s.payment_method_types?.length!==1||s.payment_method_types[0]!=='card')throw problem();
}
export async function createCard(a,api=stripe){
  checkAttempt(a);
  const redirect='https://main.opentill.io/api/site-commerce/return/';
  const params={mode:'payment',client_reference_id:a.id,'payment_method_types[0]':'card',
    'adaptive_pricing[enabled]':'false','line_items[0][quantity]':'1','line_items[0][price_data][currency]':'usd',
    'line_items[0][price_data][unit_amount]':String(a.amount_cents),
    'line_items[0][price_data][product_data][name]':'openTILL · '+kinds[a.kind],
    'metadata[opentill_site]':a.id,'metadata[kind]':a.kind,
    'payment_intent_data[metadata][opentill_site]':a.id,'payment_intent_data[metadata][kind]':a.kind,
    expires_at:String(Math.floor(a.expires_at_ms/1000)),success_url:redirect+'complete',cancel_url:redirect+'cancel'};
  if(a.recurring){
    delete params['payment_intent_data[metadata][opentill_site]'];
    delete params['payment_intent_data[metadata][kind]'];
    params.mode='subscription';
    params['line_items[0][price_data][recurring][interval]']='month';
    params['subscription_data[metadata][opentill_site]']=a.id;
    params['subscription_data[metadata][kind]']='plan';
    params['subscription_data[metadata][consent_version]']=a.consent_version;
    params['custom_text[submit][message]']='Monthly support renews until canceled. Stop renewals in openTILL Subscriptions.';
  }
  const s=await api('checkout/sessions',{method:'POST',key:'site-'+a.id,params});
  checkSession(s,a);
  if(s.status!=='open'||s.payment_status!=='unpaid')throw problem();
  return {session_id:s.id,url:hostedCardURL(s.url,s.id),state:'open'};
}
export async function inspectCard(a,p,cancel=false,api=stripe){
  checkAttempt(a);
  if(!p.ready||a.card_account!==p.account||!sessionId(a.session_id))throw problem();
  const path='checkout/sessions/'+a.session_id;
  // Expiry races a possible successful payment. Always retrieve the authoritative result.
  if(cancel&&a.state==='open')await api(path+'/expire',{method:'POST',key:'expire-site-'+a.id}).catch(()=>{});
  const s=await api(path+'?expand%5B%5D=payment_intent.latest_charge');
  checkSession(s,a);
  const pi=s.payment_intent;
  if(s.status==='expired'&&s.payment_status==='unpaid'&&(!pi||pi.status==='canceled'&&!pi.amount_received))return {status:'expired'};
  if(s.status==='open'&&s.payment_status==='unpaid')return {status:'open'};
  if(s.status==='complete'&&s.payment_status==='unpaid'&&pi?.status==='processing')return {status:'pending'};
  if(a.recurring)return inspectFirstCycle(a,s,api);
  const ch=pi?.latest_charge;
  if(s.status!=='complete'||s.payment_status!=='paid'||!/^pi_[a-zA-Z0-9]{8,72}$/.test(pi?.id)||pi.livemode!==true||
     pi.status!=='succeeded'||pi.currency!=='usd'||pi.amount!==a.amount_cents||pi.amount_received!==a.amount_cents||
     pi.transfer_data||pi.application_fee_amount||pi.on_behalf_of||!matchesMeta(pi.metadata,a)||
     !/^ch_[a-zA-Z0-9]+$/.test(ch?.id)||ch.payment_intent!==pi.id||ch.livemode!==true||ch.status!=='succeeded'||
     ch.paid!==true||ch.captured!==true||ch.amount!==a.amount_cents||ch.amount_captured!==a.amount_cents||
     ch.currency!=='usd'||ch.refunded!==false||ch.amount_refunded!==0||ch.disputed!==false||
     ch.payment_method_details?.type!=='card'||ch.transfer||ch.destination)throw problem();
  return {status:'paid',signature:'stripe:'+pi.id,charge:ch.id};
}
export function createSiteCardHook({load=cardProfile,notify=wakeCard}={}){
  return async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!req.get('stripe-signature')||!Buffer.isBuffer(req.body))return res.sendStatus(400);
    try{
      const p=await load();
      if(!p.ready||!verifyMerchantStripeSignature(req.body,req.get('stripe-signature'),p.signing))return res.sendStatus(400);
      const e=JSON.parse(req.body.toString('utf8')),s=e?.data?.object;
      if(!e.account&&e.livemode===true&&s?.livemode===true&&billingEvents.includes(e.type))await notifyBilling(e);
      if(!e.account&&e.livemode===true&&['checkout.session.completed','checkout.session.expired'].includes(e.type)&&s?.livemode===true&&s.object==='checkout.session'&&
         sessionId(s.id)&&uuid(s.metadata?.opentill_site)&&s.client_reference_id===s.metadata.opentill_site)
        await notify(s.client_reference_id);
      return res.status(200).json({received:true});
    }catch{return res.sendStatus(503);}
  };
}
async function wakeCard(id){
  // Signed events only advance the next check. They never supply the amount or authorize fulfillment.
  await pool.query("UPDATE site_commerce_attempts SET checked=0 WHERE id=? AND charge_id IS NULL AND state IN ('open','pending')",[id]);
  await pool.query('UPDATE site_card_profile SET received_at=UTC_TIMESTAMP() WHERE id=1');
}
