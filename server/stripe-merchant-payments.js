import crypto from 'node:crypto';
import {assertStripeBase,assertReaderIntent,assertNoClientSurcharge} from './stripe-base-quote.js';
import {surchargePreference,payReview,saveSurchargePreference,readerQuote,cardFingerprint,assertConfirmedSurcharge} from './stripe-surcharge.js';
import pool from './db.js';
import {get,list,put,parse,fail,transaction,audit} from './workflow-store.js';
import {getCardGateways,requireCardGateway} from './card-gateways.js';
import {requirePaymentAvailable} from './payment-availability.js';
import {pricePayPalPOS,pricePayPalOnline} from './paypal-pricing.js';
import {invoiceTokenMatches} from './solana-pay-policy.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';
import {merchantStripeRequest,stripeMerchantEnvironment} from './stripe-merchant-api.js';
import {requireStripeStaffProof} from './stripe-staff-proof.js';
import {stripeMerchantCountry,assertInternationalStripeMerchant,assertStripeAccountReady,stripeCurrency,stripeAmount,assertStripePaymentReceipt,stripeInternetReaderSupported,stripeInternetReaderReady} from '../shared/stripe-merchant-policy.js';
import {stripePlatformPricing} from './stripe-platform-pricing.js';

const roots=new Set(['root_admin','super_admin']);
const recordId=value=>{if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(value))throw fail(400,'Valid merchant or order ID required');return value;};
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const entities={order:'Order',online_order:'OnlineOrder',invoice:'Invoice'};
const accountId=merchant=>merchant.stripe_connected_account_id||merchant.stripe_account_id||merchant.stripe_connect_id||null;
const callback='https://main.opentill.io/OpenTILLPayments?tab=stripe';

export async function initializeStripeMerchantPayments(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS stripe_merchant_accounts(merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,environment VARCHAR(8) NOT NULL,account_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,country CHAR(2) NOT NULL,location_id VARCHAR(100) NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(merchant_id,environment),UNIQUE KEY unique_account(account_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS stripe_merchant_payments(id CHAR(64) PRIMARY KEY,merchant_id VARCHAR(100) NOT NULL,target_type VARCHAR(20) NOT NULL,target_id VARCHAR(100) NOT NULL,account_id VARCHAR(100) NOT NULL,environment VARCHAR(8) NOT NULL,currency CHAR(3) NOT NULL,amount_cents BIGINT UNSIGNED NOT NULL,payment_intent_id VARCHAR(100) UNIQUE NULL,checkout_session_id VARCHAR(100) UNIQUE NULL,checkout_url TEXT NULL,reader_id VARCHAR(100) NULL,reader_attempt INT UNSIGNED NOT NULL DEFAULT 0,status VARCHAR(30) NOT NULL DEFAULT 'prepared',request_hash CHAR(64) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,UNIQUE KEY one_target(target_type,target_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS stripe_merchant_events(event_id VARCHAR(100) PRIMARY KEY,account_id VARCHAR(100) NOT NULL,payment_id CHAR(64) NOT NULL,processed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

export function stripeMerchantActor(req,{setup=false}={}){
  const profile=parse(req.user?.profile);
  if(!req.user||req.user.status!=='active')throw fail(401,'Sign in with an active account');
  if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.user.is_impersonating||req.user.demo_session||profile.is_demo||profile.demo_session_id)throw fail(403,'Exit demo and merchant preview before using live Stripe payments');
  const id=recordId(req.body?.merchant_id);
  const own=req.user.merchant_id||profile.merchant_id||profile.merchantId;
  const roles=setup?['merchant_owner']:['merchant_owner','merchant_admin','merchant_manager'];
  if(!roots.has(req.user.role)&&(!roles.includes(req.user.role)||own!==id))throw fail(403,setup?'Merchant owner permission required':'Merchant payment permission required');
  return id;
}

export function createStripeMerchantService({db=pool,api=merchantStripeRequest,environment=stripeMerchantEnvironment,gateway=requireCardGateway,gateways=getCardGateways,paymentAvailable=requirePaymentAvailable,staffProof=requireStripeStaffProof,processingRates=stripePlatformPricing}={}){
  async function binding(mid,conn=db,lock=false){const [[row]]=await conn.query('SELECT * FROM stripe_merchant_accounts WHERE merchant_id=? AND environment=?'+(lock?' FOR UPDATE':''),[mid,environment()]);return row||null;}
  async function merchant(mid,conn=db,lock=false){const value=await get(conn,'Merchant',recordId(mid),lock);assertInternationalStripeMerchant(value);return value;}
  async function connected(m,conn=db){
    const row=await binding(m.id,conn),id=row?.account_id||accountId(m);
    if(!/^acct_[A-Za-z0-9]+$/.test(id||''))throw fail(409,'Connect this merchant’s Stripe account first');
    const account=await api('accounts/'+id);
    if(account.id!==id)throw fail(409,'Stripe account reference mismatch');
    assertInternationalStripeMerchant(m,account);
    // An existing database binding is authoritative. A legacy alias alone must
    // carry positive provider ownership metadata before we adopt or use it.
    if(!row&&(account.metadata?.opentill_id!==m.id||(account.metadata?.opentill_entity!==undefined&&account.metadata.opentill_entity!=='Merchant')))throw fail(403,'Legacy Stripe account ownership is not verified; ask Super Admin to reconcile the merchant account mapping');
    const [matches]=await conn.query('SELECT merchant_id FROM stripe_merchant_accounts WHERE account_id=? AND merchant_id<>?',[id,m.id]);
    if(matches.length)throw fail(403,'Stripe account belongs to another merchant');
    const [duplicate]=await conn.query("SELECT id FROM entity_records WHERE entity_name='Merchant' AND id<>? AND (JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.stripe_connected_account_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.stripe_account_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.stripe_connect_id'))=?) LIMIT 1",[m.id,id,id,id]);
    if(duplicate.length)throw fail(403,'Stripe account is assigned to multiple merchants; reconcile the account mapping');
    return {account,row};
  }
  async function saveBinding(m,account,conn,locationId){
    const row=await binding(m.id,conn,true);
    if(row){
      if(row.account_id!==account.id)throw fail(409,'Stripe account mapping changed; reconcile before continuing');
      if(locationId)await conn.query('UPDATE stripe_merchant_accounts SET location_id=? WHERE merchant_id=? AND environment=? AND account_id=?',[locationId,m.id,environment(),account.id]);
    }else{
      try{await conn.query('INSERT INTO stripe_merchant_accounts(merchant_id,environment,account_id,country,location_id) VALUES(?,?,?,?,?)',[m.id,environment(),account.id,stripeMerchantCountry(m),locationId||null]);}
      catch(error){if(error.code==='ER_DUP_ENTRY')throw fail(409,'Stripe account is already assigned; reconcile the account mapping');throw error;}
    }
  }
  async function paymentReady(m,conn=db){
    await gateway('stripe',conn);await paymentAvailable('card',conn);
    const result=await connected(m,conn);const currency=assertStripeAccountReady(m,result.account);
    if(environment()!=='live')throw fail(409,'Stripe test mode cannot settle live merchant orders. Use a dedicated Stripe test fixture');
    if(!process.env.STRIPE_CONNECT_WEBHOOK_SECRET)throw fail(503,'Configure the Stripe Connect webhook before accepting payments');
    return {...result,currency};
  }
  async function status(req){
    const mid=stripeMerchantActor(req),m=await get(db,'Merchant',mid);
    if(!m)throw fail(404,'Merchant not found');
    const country=stripeMerchantCountry(m),eligible=!!country&&m.status==='active'&&m.is_demo!==true&&!m.demo_session_id;
    const enabled=(await gateways(db)).gateways.some(item=>item.id==='stripe'&&item.enabled===true);
    const base={success:true,eligible,country,enabled,can_manage:roots.has(req.user.role)||req.user.role==='merchant_owner',chip_required:false,catalog_currency:m.currency||m.settings?.currency||null,reader_program:false,processing_rates:await processingRates()};
    let mode;try{mode=environment();}catch{return {...base,configured:false,ready:false,reason:'Platform Stripe credentials are not configured'};}
    if(!eligible)return {...base,configured:true,ready:false,environment:mode,reason:!country?'Save the merchant’s legal business country in business settings before connecting Stripe':'An active non-demo merchant is required'};
    if(!accountId(m)&&!await binding(mid))return {...base,configured:true,connected:false,ready:false,environment:mode,reason:'Connect Stripe and complete verification'};
    const {account,row}=await connected(m);let currency=null,ready=false,reason=null;
    const [[terminalPreference]]=await db.query('SELECT provider,version FROM card_terminal_preferences WHERE merchant_id=?',[mid]);
    const [[onlinePreference]]=await db.query('SELECT preferred_card_provider,version FROM moonpay_commerce_configs WHERE merchant_id=?',[mid]);
    try{currency=assertStripeAccountReady(m,account);await paymentAvailable('card',db);if(!enabled)throw fail(409,'openTILL PAY is disabled by Super Admin');if(mode!=='live')throw fail(409,'Stripe is in test mode');if(!process.env.STRIPE_CONNECT_WEBHOOK_SECRET)throw fail(409,'Stripe Connect webhook is not configured');ready=true;}catch(error){reason=error.message;}
    const surcharge=await surchargePreference(db,m,mode,payReview(m,account,row?.location_id,mode));
    return {...base,surcharge,configured:true,connected:true,account_id:account.id,environment:mode,currency,account_currency:account.default_currency||null,terminal_provider:terminalPreference?.provider||null,terminal_version:Number(terminalPreference?.version||0),online_provider:onlinePreference?.preferred_card_provider||null,online_version:Number(onlinePreference?.version||0),charges_enabled:account.charges_enabled===true,payouts_enabled:account.payouts_enabled===true,details_submitted:account.details_submitted===true,requirements_due_count:account.requirements?.currently_due?.length||0,location_id:row?.location_id||m.stripe_terminal_location_id||null,ready,reason};
  }
  async function setSurcharge(req){
    const mid=stripeMerchantActor(req,{setup:true});
    return transaction(db,async conn=>{
      const m=await merchant(mid,conn,true);
      let review=null;
      if(req.body.enabled===true){
        const {account,row}=await paymentReady(m,conn);
        review=payReview(m,account,row?.location_id,environment());
      }
      return saveSurchargePreference(conn,req,m,environment(),review);
    });
  }

  // The plan is created under the same locks as the reservation. A retry
  // cannot switch from collect-only to automatic authorization.
  async function planReader(conn,req,m,ready,id){
    const review=payReview(m,ready.account,ready.row?.location_id,environment());
    if(!review||!review.reader_ids.includes(req.body.reader_id))return;
    const pref=await surchargePreference(conn,m,environment(),review,true);
    if(pref.enabled)await put(conn,'StripeReaderPlan',{id,merchant_id:m.id,account_id:ready.account.id,
      location_id:review.location_id,reader_id:req.body.reader_id,review:review.fingerprint,version:pref.version});
  }

  async function inspectReader(conn,order,attempt,plan,ready,lock=false){
    const options={account:attempt.account_id,surchargePreview:true};
    const [reader,payment]=await Promise.all([
      api('terminal/readers/'+attempt.reader_id,options),
      api('payment_intents/'+attempt.payment_intent_id+'?expand%5B%5D=payment_method',options),
    ]);
    if(reader.id!==attempt.reader_id || !stripeInternetReaderSupported(reader) ||
      !payment.payment_method?.id || payment.status!=='requires_confirmation')
      throw fail(409,'Waiting for the card reader. Check the payment before continuing.');
    const m=await merchant(order.merchant_id,conn,lock);
    const review=payReview(m,ready.account,ready.row?.location_id,environment());
    const pref=await surchargePreference(conn,m,environment(),review,lock);
    const quote=readerQuote({order,attempt,reader,payment,plan,review,pref});
    return {quote,payment};
  }

  async function confirmReader(req){
    const mid=stripeMerchantActor(req);
    assertNoClientSurcharge(req.body);
    if(req.body.accepted!==true||!/^[a-f0-9]{64}$/.test(req.body.quote_id||''))throw fail(400,'Confirm the displayed card total first.');
    const reserved=await transaction(db,async conn=>{
      const order=await target(req,'order',conn);
      await staffProof(req,{merchantId:mid,stationId:order.station_record_id||order.station_id,db:conn});
      const m=await merchant(mid,conn,true),ready=await paymentReady(m,conn);
      const [[attempt]]=await conn.query("SELECT * FROM stripe_merchant_payments WHERE target_type='order' AND target_id=? FOR UPDATE",[order.id]);
      if(!attempt || attempt.environment!==environment() || attempt.merchant_id!==mid ||
        attempt.currency!==ready.currency || attempt.account_id!==ready.account.id ||
        attempt.status!=='processing'||!attempt.payment_intent_id||!attempt.reader_id)
        throw fail(409,'No matching reader payment is awaiting approval.');
      const plan=await get(conn,'StripeReaderPlan',attempt.id,true);
      if(!plan || plan.accepted || plan.location_id!==ready.row?.location_id)
        throw fail(409,'Check the current payment before confirming again.');
      const {quote,payment}=await inspectReader(conn,order,attempt,plan,ready,true);
      if(quote.id!==req.body.quote_id)throw fail(409,'The quoted fee or total changed. Review the latest amount.');
      const accepted={...plan,accepted:true,quote_id:quote.id,base_cents:quote.base_cents,fee_cents:quote.fee_cents,
        total_cents:quote.total_cents,expires_at:quote.expires_at,method:cardFingerprint(payment.payment_method)};
      let updated=payment;
      if(quote.fee_cents){
        // Keep Stripe's own network/funding validation ON. Never send an
        // undisclosed increase or change the amount via a capture adjustment.
        updated=await api('payment_intents/'+payment.id,{method:'POST',account:attempt.account_id,
          surchargePreview:true,key:'opentill-amount-'+quote.id,params:{amount:String(quote.total_cents),
            'amount_details[surcharge][amount]':String(quote.fee_cents),
            'amount_details[surcharge][enforce_validation]':'enabled','expand[0]':'payment_method'}});
        assertReaderIntent(updated,{...attempt,amount_cents:quote.total_cents});
        if(updated.status!=='requires_confirmation'||updated.payment_method?.card_present?.funding!=='credit')
          throw fail(409,'The card or reader changed. Cancel and start again.');
      }
      assertConfirmedSurcharge(updated,accepted);
      if(Date.now()>=quote.expires_at)throw fail(409,'Card approval expired. Cancel the payment and try again.');
      await put(conn,'StripeReaderPlan',accepted,true);
      await conn.query("UPDATE stripe_merchant_payments SET amount_cents=?,status='confirming' WHERE id=?",[quote.total_cents,attempt.id]);
      await put(conn,'Order',{...order,total:quote.total_cents/100,surcharge_amount:quote.fee_cents/100,
        surcharge_label:quote.fee_cents?'Credit card surcharge':''},true);
      await audit(conn,req,'stripe.reader.total.accepted','Order',order.id,{payment_id:attempt.id,quote_id:quote.id,
        base_cents:quote.base_cents,fee_cents:quote.fee_cents,total_cents:quote.total_cents,review:plan.review});
      return {attempt,quote};
    });
    const {attempt,quote}=reserved;
    if(Date.now()>=quote.expires_at)throw fail(409,'Card approval expired. Cancel and start again.');
    await api('terminal/readers/'+attempt.reader_id+'/confirm_payment_intent',{method:'POST',account:attempt.account_id,
      surchargePreview:true,key:'opentill-confirm-'+quote.id,params:{payment_intent:attempt.payment_intent_id}});
    return {success:true,paid:false,status:'processing',payment_id:attempt.id};
  }
  async function selectRouting(req){
    const mid=stripeMerchantActor(req,{setup:true});
    if(!Number.isSafeInteger(req.body.terminal_version)||!Number.isSafeInteger(req.body.online_version))throw fail(400,'Reload the current payment settings before selecting Stripe');
    return transaction(db,async conn=>{
      const m=await merchant(mid,conn,true);await paymentReady(m,conn);
      const [[terminal]]=await conn.query('SELECT provider,version FROM card_terminal_preferences WHERE merchant_id=? FOR UPDATE',[mid]);
      const [[online]]=await conn.query('SELECT preferred_card_provider,version FROM moonpay_commerce_configs WHERE merchant_id=? FOR UPDATE',[mid]);
      if(Number(terminal?.version||0)!==req.body.terminal_version||Number(online?.version||0)!==req.body.online_version)throw fail(409,'Payment preferences changed. Refresh before selecting Stripe');
      if(terminal)await conn.query("UPDATE card_terminal_preferences SET provider='stripe',updated_by=?,version=version+1 WHERE merchant_id=?",[req.user.id,mid]);
      else await conn.query("INSERT INTO card_terminal_preferences(merchant_id,provider,updated_by) VALUES(?,'stripe',?)",[mid,req.user.id]);
      if(online)await conn.query("UPDATE moonpay_commerce_configs SET preferred_card_provider='stripe',updated_by=?,version=version+1 WHERE merchant_id=?",[req.user.id,mid]);
      else await conn.query("INSERT INTO moonpay_commerce_configs(merchant_id,preferred_card_provider,updated_by) VALUES(?,'stripe',?)",[mid,req.user.id]);
      await audit(conn,req,'stripe.merchant.routing.selected','Merchant',mid,{previous_terminal:terminal?.provider||null,previous_online:online?.preferred_card_provider||null,provider:'stripe'});
      return {success:true,provider:'stripe'};
    });
  }
  async function publicStatus(mid){
    try{
      const m=await merchant(mid),{account,row,currency}=await paymentReady(m),location=row?.location_id||m.stripe_terminal_location_id;
      const found=location?await api('terminal/readers?location='+encodeURIComponent(location)+'&limit=100',{account:account.id}):{data:[]};
      return {success:true,eligible:true,ready:true,terminal_ready:currency===account.default_currency&&(found.data||[]).some(reader=>stripeInternetReaderReady(reader,location)),currency:currency.toUpperCase(),country:stripeMerchantCountry(m)};
    }catch{return {success:true,ready:false,terminal_ready:false};}
  }
  async function confirmCurrency(req){
    const mid=stripeMerchantActor(req,{setup:true}),currency=String(req.body.currency||'').toUpperCase();
    if(req.body.confirm_catalog_values!==true||! /^[A-Z]{3}$/.test(currency))throw fail(400,'Confirm the currency already used by your catalog prices; this does not convert prices');
    return transaction(db,async conn=>{
      const m=await merchant(mid,conn,true),{account}=await connected(m,conn),prior=String(m.currency||m.settings?.currency||'USD').toUpperCase();
      if(String(req.body.expected_currency||'').toUpperCase()!==prior)throw fail(409,'Catalog currency changed. Reload before saving');
      stripeCurrency({...m,currency},account);
      const spec=await api('country_specs/'+stripeMerchantCountry(m));
      if(!Array.isArray(spec.supported_payment_currencies)||!spec.supported_payment_currencies.includes(currency.toLowerCase()))throw fail(409,'Stripe does not support this payment currency for the merchant country');
      if(currency.toLowerCase()!==account.default_currency)throw fail(409,'Select the Stripe account’s local settlement currency for Terminal support');
      if(currency!==prior){
        const checks=[
          ["SELECT id FROM stripe_merchant_payments WHERE merchant_id=? AND status NOT IN ('paid','cancelled') LIMIT 1"],
          ["SELECT id FROM paypal_payment_attempts WHERE merchant_id=? AND state NOT IN ('paid','cancelled','failed') LIMIT 1"],
          ["SELECT id FROM moonpay_commerce_attempts WHERE merchant_id=? AND state NOT IN ('paid','cancelled','failed','expired') LIMIT 1"],
          ["SELECT id FROM north_payment_attempts WHERE merchant_id=? AND state NOT IN ('paid','cancelled','voided','refunded','declined') LIMIT 1"],
          ["SELECT id FROM entity_records WHERE entity_name='SolanaPaymentRequest' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.status'))='pending' LIMIT 1"],
        ];
        for(const [sql] of checks){const [rows]=await conn.query(sql,[mid]);if(rows.length)throw fail(409,'Reconcile pending merchant payments before changing catalog currency');}
      }
      await put(conn,'Merchant',{...m,currency,settings:{...m.settings,currency}},true);
      await audit(conn,req,'merchant.catalog.currency.confirmed','Merchant',mid,{before:prior,currency,numeric_prices_converted:false});return {success:true,currency};
    });
  }
  async function onboarding(req){
    const mid=stripeMerchantActor(req,{setup:true});if(!roots.has(req.user.role))await gateway('stripe',db);
    const id=await transaction(db,async conn=>{
      const m=await merchant(mid,conn,true),row=await binding(mid,conn,true);let id=row?.account_id||accountId(m),account;
      if(id){account=(await connected(m,conn)).account;}
      else{
        const country=stripeMerchantCountry(m);
        await api('country_specs/'+country);
        account=await api('accounts',{method:'POST',key:'opentill-merchant-'+environment()+'-'+mid,params:{type:'express',country,'capabilities[card_payments][requested]':'true','capabilities[transfers][requested]':'true','metadata[opentill_entity]':'Merchant','metadata[opentill_id]':mid,...(m.owner_email?{email:m.owner_email}:{})}});id=account.id;
        if(!/^acct_[A-Za-z0-9]+$/.test(id||''))throw fail(502,'Stripe did not return a connected account');
        assertInternationalStripeMerchant(m,account);
      }
      await saveBinding(m,account,conn);
      await put(conn,'Merchant',{...m,stripe_connected_account_id:id,stripe_account_id:id},true);
      await audit(conn,req,'stripe.merchant.connected','Merchant',mid,{account_id:id,country:stripeMerchantCountry(m),environment:environment()});return id;
    });
    const link=await api('account_links',{method:'POST',params:{account:id,type:'account_onboarding',return_url:callback,refresh_url:callback+'&refresh=1'}});
    if(!/^https:\/\/(?:connect|dashboard)\.stripe\.com\//.test(link.url||''))throw fail(502,'Stripe did not return a valid onboarding link');
    return {success:true,url:link.url};
  }
  async function dashboard(req){const mid=stripeMerchantActor(req,{setup:true}),m=await merchant(mid),{account}=await connected(m);const link=await api('accounts/'+account.id+'/login_links',{method:'POST'});return {success:true,url:link.url};}
  async function readers(req){const mid=stripeMerchantActor(req),m=await merchant(mid),{account,row}=await connected(m);const location=row?.location_id||m.stripe_terminal_location_id;if(!location)return {success:true,readers:[],location_id:null};const result=await api('terminal/readers?location='+encodeURIComponent(location)+'&limit=100',{account:account.id});return {success:true,location_id:location,readers:(result.data||[]).map(reader=>({id:reader.id,label:reader.label,status:reader.status,device_type:reader.device_type,supported:stripeInternetReaderSupported(reader),ready:stripeInternetReaderReady(reader,location)}))};}
  async function location(req){
    const mid=stripeMerchantActor(req,{setup:true});await gateway('stripe',db);
    return transaction(db,async conn=>{
      const m=await merchant(mid,conn,true),{account,row}=await connected(m,conn);let id=row?.location_id||m.stripe_terminal_location_id;
      if(!id){
        const a=typeof m.address==='object'?m.address:{line1:m.address,city:m.city,state:m.state,postal_code:m.zip_code||m.postal_code};
        if(!a?.line1||!a.city||!a.postal_code)throw fail(409,'Save the complete merchant street address, city and postal code first');
        const params={display_name:String(m.business_name||m.display_name||'openTILL Merchant').slice(0,100),'address[country]':stripeMerchantCountry(m)};
        for(const key of ['line1','line2','city','state','postal_code'])if(a[key])params[`address[${key}]`]=String(a[key]).slice(0,200);
        const created=await api('terminal/locations',{method:'POST',account:account.id,key:'opentill-location-'+environment()+'-'+mid,params});id=created.id;
      }
      if(!/^tml_[A-Za-z0-9]+$/.test(id||''))throw fail(502,'Stripe Terminal location is unavailable');
      await saveBinding(m,account,conn,id);
      await audit(conn,req,'stripe.terminal.location','Merchant',mid,{location_id:id});return {success:true,location_id:id};
    });
  }
  async function registerReader(req){
    const mid=stripeMerchantActor(req,{setup:true});await gateway('stripe',db);const m=await merchant(mid),{account,row}=await connected(m);
    const location=row?.location_id||m.stripe_terminal_location_id,code=req.body.registration_code;
    if(!location||typeof code!=='string'||!/^[A-Za-z0-9-]{3,100}$/.test(code))throw fail(400,'Set up the Terminal location and enter a reader registration code');
    const reader=await api('terminal/readers',{method:'POST',account:account.id,key:'opentill-reader-'+hash(mid+':'+code),params:{registration_code:code,location,label:String(req.body.label||'openTILL register').slice(0,100)}});
    await audit(db,req,'stripe.terminal.reader','Merchant',mid,{reader_id:reader.id});return {success:true,reader:{id:reader.id,label:reader.label,status:reader.status}};
  }
  async function preparePOS(req){
    const mid=stripeMerchantActor(req),key=req.body.checkout_key,input=req.body.order_data;
    if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!input||typeof input!=='object')throw fail(400,'Valid checkout key and cart are required');
    assertNoClientSurcharge(req.body);
    const id=req.body.order_id?recordId(req.body.order_id):'stripe-'+hash(mid+':'+key),requestHash=hash(JSON.stringify({station:req.body.station_id,input}));
    return transaction(db,async conn=>{
      const m=await merchant(mid,conn,true),{currency}=await paymentReady(m,conn);
      const staff=await staffProof(req,{merchantId:mid,stationId:req.body.station_id,db:conn});
      const prior=await get(conn,'Order',id,true);if(prior){
        if(prior.merchant_id!==mid)throw fail(403,'Order belongs to another merchant');
        if(prior.stripe_request_hash){assertStripeBase('order',prior);if(prior.stripe_request_hash!==requestHash)throw fail(409,'Cart changed; reconcile the existing checkout before preparing another');return {success:true,order:prior};}
        const displayCard=prior.status==='payment_in_progress' && prior.station_record_id && prior.payment_status==='unpaid' &&
          (prior.customer_approved===true||prior.items?.every(i=>i.tippable===false)) &&
          prior.payment_method==='card' && !prior.payment_provider && !prior.payment_details?.pending &&
          !prior.north_reference && !prior.wallet_checkout_session_id && !prior.mobile_stripe_session_id;
        if(!req.body.order_id||(!displayCard&&!['pending','preview','approval','ready_for_payment'].includes(prior.status))||!['','unpaid','pending'].includes(String(prior.payment_status||''))||prior.transaction_id||prior.paid_at||prior.stripe_merchant_payment_id||prior.stripe_payment?.id||prior.stripe_payment_intent_id||prior.stripe_checkout_session_id||prior.solana_payment_reference||String(prior.currency||'USD').toLowerCase()!==currency)throw fail(409,'Existing order must be an unpaid draft in this catalog currency');
        const overlap={kind:'order',id:prior.id,merchantId:mid};await assertNoActivePayPalPayment(overlap,conn);await assertNoActiveMoonPayCommercePayment(overlap,conn);
        const [[north]]=await conn.query("SELECT id FROM north_payment_attempts WHERE target_key=? AND state IN ('creating','open','uncertain','approved','declined') LIMIT 1",['order:'+prior.id]);if(north)throw fail(409,'Reconcile the existing North checkout first');
      }
      const station=(await list(conn,'Station')).find(item=>item.merchant_id===mid&&(item.id===req.body.station_id||item.station_id===req.body.station_id)&&item.is_active!==false);
      if(!station)throw fail(403,'An active station belonging to this merchant is required');
      if(prior&&prior.station_record_id!==station.id&&![station.id,station.station_id].includes(prior.station_id))throw fail(403,'Order belongs to another station');
      const products=(await list(conn,'Product')).filter(item=>item.merchant_id===mid&&(!item.location_id||item.location_id===station.location_id));
      const groups=(await list(conn,'ModifierGroup')).filter(item=>item.merchant_id===mid);
      const quote=pricePayPalPOS({...input,merchant_id:mid},products,m.settings||{},staff.canApplyDiscounts===true,{modifierGroups:groups,allowOpenItems:staff.canOpenItems===true&&station.allow_open_items===true});
      assertNoClientSurcharge(quote);
      if(prior&&prior.status!=='payment_in_progress'&&prior.surcharge_amount!=null&&Number(prior.surcharge_amount)!==0)
        throw fail(409,'Remove the previous card fee before preparing this order.');
      if(prior?.status==='payment_in_progress'){
        assertNoClientSurcharge(prior);
        if(!Array.isArray(prior.items)||prior.items.length!==quote.items.length||
          prior.items.some((item,i)=>item.product_id!==quote.items[i].product_id||
            Number(item.quantity)!==quote.items[i].quantity||
            Math.round(Number(item.item_total)*100)!==Math.round(quote.items[i].item_total*100))||
          ['subtotal','tax_amount','discount_amount','tip_amount','total'].some(k=>Number(prior[k]??0)!==quote[k]))
          throw fail(409,'The display order changed. Review the cart with the customer again.');
      }
      const order=await put(conn,'Order',{...prior,...quote,surcharge_label:'',surcharge_amount:0,id,merchant_id:mid,currency:currency.toUpperCase(),station_id:station.station_id||station.id,station_record_id:station.id,location_id:station.location_id||null,order_number:prior?.order_number||'OT-'+Date.now(),status:'ready_for_payment',payment_status:'unpaid',payment_method:'card',stripe_request_hash:requestHash,stripe_pricing_verified:true,created_by:prior?.created_by||req.user.id},!!prior);
      await audit(conn,req,'stripe.pos.prepared','Order',id,{amount:quote.total,currency});return {success:true,order};
    });
  }
  async function target(req,type,conn=db){
    if(!entities[type])throw fail(400,'Unsupported Stripe payment target');
    const id=recordId(type==='invoice'?req.body.invoice_id:req.body.order_id),value=await get(conn,entities[type],id,true);
    if(type==='invoice'){if(!invoiceTokenMatches(value,req.body.token||req.body.invoice_token))throw fail(404,'Invoice not found');}
    else if(type==='online_order'){
      const access=await get(conn,'StripeOnlineAccess',hash(String(req.body.checkout_key||'')));
      if(!access||access.order_id!==id||access.merchant_id!==value?.merchant_id)throw fail(404,'Online order not found');
    }else if(!value||value.merchant_id!==stripeMerchantActor(req))throw fail(404,'Order not found');
    if(!value||value.is_demo||value.invoice_type==='subscription_plan_change'||value.recurring_agreement_id)throw fail(409,'This payment target requires its separate payment workflow');
    return value;
  }
  async function createAttempt(req,type){
    assertNoClientSurcharge(req.body);
    return transaction(db,async conn=>{
      const value=await target(req,type,conn),m=await merchant(value.merchant_id,conn,true),ready=await paymentReady(m,conn);
      const [[old]]=await conn.query('SELECT * FROM stripe_merchant_payments WHERE target_type=? AND target_id=? FOR UPDATE',[type,value.id]);
      if(old){if(['paid','cancelled','confirming'].includes(old.status)||['cancelled','void','paid','refunded','completed'].includes(value.status)||value.payment_status==='paid'||old.id!==value.stripe_merchant_payment_id)throw fail(409,'Check the existing payment before trying again.');assertStripeBase(type,value);if(old.merchant_id!==m.id||old.account_id!==ready.account.id||old.environment!==environment()||old.currency!==ready.currency||Number(old.amount_cents)!==stripeAmount(type==='invoice'?value.amount:value.total))throw fail(409,'Existing Stripe checkout details changed; reconcile the original payment');return old;}
      const [[preference]]=await conn.query(type==='order'?'SELECT provider FROM card_terminal_preferences WHERE merchant_id=?':'SELECT preferred_card_provider FROM moonpay_commerce_configs WHERE merchant_id=?',[m.id]);
      const selected=type==='order'?preference?.provider:preference?.preferred_card_provider;
      if(selected&&selected!=='stripe')throw fail(409,'Another payment provider is selected. The merchant owner must select Stripe in payment settings first');
      if(['paid','completed','cancelled','canceled','void','refunded'].includes(value.status)||value.paid_at||!['','unpaid','pending'].includes(String(value.payment_status||''))||value.transaction_id||value.stripe_payment?.id||value.wallet_checkout_session_id||value.mobile_stripe_session_id||value.stripe_checkout_session_id||value.stripe_payment_intent_id)throw fail(409,'Reconcile the existing payment before starting another checkout');
      if(type==='order'&&(value.stripe_pricing_verified!==true||value.status!=='ready_for_payment'))throw fail(409,'Prepare this cart through the verified Stripe checkout first');
      if(type==='invoice'&&value.valid_until&&(!Number.isFinite(Date.parse(value.valid_until))||Date.parse(value.valid_until)<Date.now()))throw fail(409,'Invoice link expired');
      const overlap={kind:type==='online_order'?'onlineorder':type,id:value.id,merchantId:m.id};
      await assertNoActivePayPalPayment(overlap,conn);await assertNoActiveMoonPayCommercePayment(overlap,conn);
      const [[north]]=await conn.query("SELECT id FROM north_payment_attempts WHERE target_key=? AND state IN ('creating','open','uncertain','approved','declined') LIMIT 1",[overlap.kind+':'+value.id]);
      if(north||value.solana_payment_reference)throw fail(409,'Reconcile the existing payment request before starting Stripe');
      if(type==='invoice'){const [recurring]=await conn.query('SELECT invoice_id FROM north_recurring_agreements WHERE invoice_id=? LIMIT 1',[value.id]);if(recurring.length)throw fail(409,'This invoice already has an automatic billing arrangement');}
      const currency=String(value.currency||'USD').toLowerCase();if(currency!==ready.currency)throw fail(409,'Payment currency differs from the merchant’s Stripe currency; historical records without a currency remain USD');
      const amount=assertStripeBase(type,value),id=hash(environment()+':'+type+':'+value.id),requestHash=hash([m.id,ready.account.id,currency,amount].join(':'));
      await conn.query('INSERT INTO stripe_merchant_payments(id,merchant_id,target_type,target_id,account_id,environment,currency,amount_cents,request_hash) VALUES(?,?,?,?,?,?,?,?,?)',[id,m.id,type,value.id,ready.account.id,environment(),currency,amount,requestHash]);
      if(type==='order')await planReader(conn,req,m,ready,id);
      // Reserve the target before contacting Stripe, so another provider cannot
      // start while a Stripe API response is delayed or the process restarts.
      await put(conn,entities[type],{...value,payment_provider:'stripe',stripe_merchant_payment_id:id},true);
      return {id,merchant_id:m.id,target_type:type,target_id:value.id,account_id:ready.account.id,environment:environment(),currency,amount_cents:amount,request_hash:requestHash,status:'prepared',created_at:new Date()};
    });
  }
  async function intent(attempt,surchargePreview=false){
    if(attempt.payment_intent_id)return api('payment_intents/'+attempt.payment_intent_id,{account:attempt.account_id,surchargePreview});
    if(!Number.isFinite(new Date(attempt.created_at).getTime())||Date.now()-new Date(attempt.created_at).getTime()>23*60*60*1000)throw fail(409,'This unconfirmed Stripe request requires reconciliation before another provider request');
    const payment=await api('payment_intents',{method:'POST',surchargePreview,account:attempt.account_id,key:'opentill-merchant-intent-'+attempt.id,params:{...(surchargePreview?{'amount_details[surcharge][enforce_validation]':'enabled'}:{}),amount:String(attempt.amount_cents),currency:attempt.currency,'payment_method_types[0]':'card_present',capture_method:'automatic','metadata[opentill_payment_id]':attempt.id,'metadata[merchant_id]':attempt.merchant_id,'metadata[target_id]':attempt.target_id}});
    assertReaderIntent(payment,attempt);
    await db.query('UPDATE stripe_merchant_payments SET payment_intent_id=? WHERE id=? AND (payment_intent_id IS NULL OR payment_intent_id=?)',[payment.id,attempt.id,payment.id]);
    return payment;
  }
  async function startTerminal(req){
    const mid=stripeMerchantActor(req),order=await target(req,'order');
    await staffProof(req,{merchantId:mid,stationId:order.station_record_id||order.station_id,db});
    const attempt=await createAttempt(req,'order');
    const m=await merchant(attempt.merchant_id),{account,row}=await connected(m);
    if(attempt.currency!==account.default_currency)throw fail(409,'Stripe Terminal requires this account’s local settlement currency');
    const readerId=req.body.reader_id;if(!/^tmr_[A-Za-z0-9]+$/.test(readerId||''))throw fail(400,'Choose a configured Stripe internet reader');
    const reader=await api('terminal/readers/'+readerId,{account:account.id}),location=row?.location_id||m.stripe_terminal_location_id;
    if(!stripeInternetReaderSupported(reader))throw fail(409,'Use a supported openTILL PAY internet reader: WisePOS E, S700, S710 or T600');
    if(!location||reader.location!==location||reader.status!=='online')throw fail(409,'Reader must be online at this merchant’s configured location');
    if(attempt.reader_id&&attempt.reader_id!==readerId)throw fail(409,'This payment is already assigned to another reader');
    const plan=await get(db,'StripeReaderPlan',attempt.id);
    if(plan&&(plan.accepted||plan.reader_id!==readerId||plan.location_id!==location))throw fail(409,'Check the original reader payment before retrying.');
    const payment=await intent(attempt,!!plan);
    assertReaderIntent(payment,attempt);
    if((payment.amount_details?.surcharge?.amount??0)!==0)throw fail(409,'Unexpected card fee. Cancel the reader payment and retry.');
    if(payment.status==='succeeded')return verify(attempt.id);
    if(!['requires_payment_method','requires_confirmation'].includes(payment.status))return {success:true,payment_id:attempt.id,status:payment.status,paid:false};
    if(reader.action?.status==='in_progress'){
      if(plan&&reader.action.type==='collect_payment_method'&&reader.action.collect_payment_method?.payment_intent===payment.id)return {success:true,payment_id:attempt.id,status:'collecting',paid:false};
      if(reader.action.type!=='process_payment_intent'||reader.action.process_payment_intent?.payment_intent!==payment.id)throw fail(409,'This reader is busy with another payment');
      return {success:true,payment_id:attempt.id,status:'processing',paid:false};
    }
    const retry=reader.action?.status==='failed'&&reader.action.type==='process_payment_intent'&&reader.action.process_payment_intent?.payment_intent===payment.id;
    const generation=await transaction(db,async conn=>{const [[current]]=await conn.query('SELECT * FROM stripe_merchant_payments WHERE id=? FOR UPDATE',[attempt.id]);if(!current||!['prepared','processing'].includes(current.status)||current.payment_intent_id!==payment.id||Number(current.amount_cents)!==payment.amount)throw fail(409,'The payment changed. Check status before retrying.');if(current.reader_id&&current.reader_id!==readerId)throw fail(409,'This payment is already assigned to another reader');if(Number(current.reader_attempt||0)!==Number(attempt.reader_attempt||0))return null;const generation=Number(current.reader_attempt||0)+(retry?1:0);await conn.query('UPDATE stripe_merchant_payments SET reader_id=?,status=?,reader_attempt=? WHERE id=?',[readerId,'processing',generation,attempt.id]);return generation;});
    if(generation===null)return {success:true,payment_id:attempt.id,status:'processing',paid:false};
    if(plan){
      await api('terminal/readers/'+readerId+'/collect_payment_method',{method:'POST',account:account.id,
        surchargePreview:true,key:'opentill-collect-'+attempt.id+'-'+generation,
        params:{payment_intent:payment.id,'collect_config[enable_customer_cancellation]':'true','collect_config[skip_tipping]':'true'}});
    }else await api('terminal/readers/'+readerId+'/process_payment_intent',{method:'POST',account:account.id,key:'opentill-terminal-'+attempt.id+'-'+generation,params:{payment_intent:payment.id}});
    await audit(db,req,'stripe.terminal.started','Order',attempt.target_id,{payment_id:attempt.id,reader_id:readerId});
    return {success:true,payment_id:attempt.id,status:'processing',paid:false};
  }
  async function cancelTerminal(req){
    const mid=stripeMerchantActor(req),value=await target(req,'order');
    await staffProof(req,{merchantId:mid,stationId:value.station_record_id||value.station_id,db});
    const attempt=await transaction(db,async conn=>{
      const current=await get(conn,'Order',value.id,true);
      const [[saved]]=await conn.query("SELECT * FROM stripe_merchant_payments WHERE target_type='order' AND target_id=? FOR UPDATE",[value.id]);
      if(saved){
        if(saved.merchant_id!==mid||current.merchant_id!==mid||saved.id!==current.stripe_merchant_payment_id)throw fail(403,'Payment merchant mismatch');
        if(saved.status==='cancelled')return null;
        // The reader is dispatched only after the PaymentIntent ID is stored
        // and the locked generation check above has succeeded.
        if(!saved.payment_intent_id&&!saved.reader_id&&saved.status==='prepared'&&current.payment_status==='unpaid'){
          await conn.query("UPDATE stripe_merchant_payments SET status='cancelled' WHERE id=? AND status<>'paid'",[saved.id]);
          await put(conn,'Order',{...current,status:'cancelled'},true);
          await audit(conn,req,'stripe.pos.cancelled','Order',value.id,{before_dispatch:true});
          return null;
        }
        return saved;
      }
      if(current.merchant_id!==mid||current.stripe_pricing_verified!==true||current.status!=='ready_for_payment'||current.payment_status!=='unpaid'||current.stripe_merchant_payment_id)throw fail(409,'Check the payment status before cancellation');
      const overlap={kind:'order',id:value.id,merchantId:mid};await assertNoActivePayPalPayment(overlap,conn);await assertNoActiveMoonPayCommercePayment(overlap,conn);
      if(current.payment_provider&&current.payment_provider!=='stripe'||current.transaction_id||current.solana_payment_reference||current.north_reference)throw fail(409,'Reconcile the existing payment first');
      await put(conn,'Order',{...current,status:'cancelled'},true);await audit(conn,req,'stripe.pos.cancelled','Order',value.id);return null;
    });
    if(!attempt)return {success:true,status:'cancelled',paid:false};
    const plan=await get(db,'StripeReaderPlan',attempt.id);
    let payment=await intent(attempt,!!plan);const paymentId=payment.id;
    if(payment.status==='succeeded')return verify(attempt.id);
    if(payment.status!=='canceled'){
      if(attempt.reader_id){const reader=await api('terminal/readers/'+attempt.reader_id,{account:attempt.account_id});if(reader.action?.status==='in_progress'){
        if(!['process_payment_intent','collect_payment_method','confirm_payment_intent'].includes(reader.action.type)||reader.action[reader.action.type]?.payment_intent!==paymentId)throw fail(409,'The reader is processing a different payment; reconcile this order without cancelling that reader action');
        await api('terminal/readers/'+attempt.reader_id+'/cancel_action',{method:'POST',account:attempt.account_id,key:'opentill-cancel-reader-'+attempt.id});
      }}
      payment=await api('payment_intents/'+paymentId+'/cancel',{method:'POST',account:attempt.account_id,key:'opentill-cancel-intent-'+attempt.id});
    }
    if(payment.id!==paymentId||payment.status!=='canceled'||payment.metadata?.opentill_payment_id!==attempt.id)throw fail(409,'Stripe has not confirmed cancellation; check status before charging again');
    await transaction(db,async conn=>{const current=await get(conn,'Order',value.id,true);if(current.payment_status==='paid')throw fail(409,'The order is already paid');await conn.query("UPDATE stripe_merchant_payments SET status='cancelled' WHERE id=? AND status<>'paid'",[attempt.id]);await put(conn,'Order',{...current,status:'cancelled',payment_status:'unpaid'},true);await audit(conn,req,'stripe.terminal.cancelled','Order',value.id,{payment_id:attempt.id});});
    return {success:true,status:'cancelled',paid:false};
  }
  async function verify(id,event=null){
    const [[attempt]]=await db.query('SELECT * FROM stripe_merchant_payments WHERE id=?',[id]);if(!attempt)throw fail(404,'Payment not found');
    if(event&&(event.account!==attempt.account_id||event.livemode!==(attempt.environment==='live')))throw fail(409,'Stripe event account or environment mismatch');
    let paymentId=attempt.payment_intent_id;
    if(!paymentId&&event?.type==='payment_intent.succeeded'&&/^pi_[A-Za-z0-9]+$/.test(event.data?.object?.id||''))paymentId=event.data.object.id;
    if(!paymentId&&attempt.checkout_session_id){const session=await api('checkout/sessions/'+attempt.checkout_session_id,{account:attempt.account_id});if(session.metadata?.opentill_payment_id!==id||session.amount_total!==Number(attempt.amount_cents)||session.currency!==attempt.currency)throw fail(409,'Stripe checkout reference mismatch');if(session.payment_status!=='paid')return {success:true,status:'pending',paid:false};paymentId=session.payment_intent;await db.query('UPDATE stripe_merchant_payments SET payment_intent_id=? WHERE id=? AND payment_intent_id IS NULL',[paymentId,id]);}
    if(!paymentId)return {success:true,status:attempt.status,paid:false};
    const plan=attempt.target_type==='order'?await get(db,'StripeReaderPlan',attempt.id):null;
    const payment=await api('payment_intents/'+paymentId,{account:attempt.account_id,surchargePreview:!!plan});
    if(payment.status!=='succeeded')return {success:true,status:payment.status,paid:false};
    if(plan)assertConfirmedSurcharge(payment,plan);
    else if((payment.amount_details?.surcharge?.amount??0)!==0)throw fail(409,'Unexpected card fee requires reconciliation.');
    assertStripePaymentReceipt(payment,{...attempt,payment_intent_id:paymentId});
    return transaction(db,async conn=>{
      const value=await get(conn,entities[attempt.target_type],attempt.target_id,true);
      const [[locked]]=await conn.query('SELECT * FROM stripe_merchant_payments WHERE id=? FOR UPDATE',[id]);
      if(!value||value.merchant_id!==locked.merchant_id||value.stripe_merchant_payment_id!==id||stripeAmount(locked.target_type==='invoice'?value.amount:value.total)!==Number(locked.amount_cents)||String(value.currency||locked.currency).toLowerCase()!==locked.currency||['cancelled','canceled','void','refunded'].includes(value.status)||value.payment_status==='refunded')throw fail(409,'Payment target changed; merchant reconciliation is required');
      if(plan && (Number(value.surcharge_amount||0)!==plan.fee_cents/100 || plan.total_cents!==Number(locked.amount_cents)))throw fail(409,'Review the surcharge before recording this payment.');
      if(locked.status!=='paid'){
        if(value.payment_status==='paid')throw fail(409,'Another payment already settled this target');
        await put(conn,entities[locked.target_type],{...value,status:locked.target_type==='invoice'?'paid':locked.target_type==='online_order'?'confirmed':'completed',payment_status:'paid',payment_method:'card',payment_provider:'stripe',transaction_id:paymentId,stripe_payment_intent_id:paymentId,stripe_payment:{id:paymentId,account:locked.account_id,amount:Number(locked.amount_cents),currency:locked.currency,status:'succeeded'},payment_details:{provider:'stripe',payment_intent_id:paymentId},paid_at:new Date().toISOString()},true);
        await conn.query("UPDATE stripe_merchant_payments SET payment_intent_id=?,status='paid' WHERE id=?",[paymentId,id]);
        await audit(conn,{user:null,ip:null},'stripe.merchant.payment.verified',entities[locked.target_type],locked.target_id,{payment_id:id,payment_intent_id:paymentId,amount_cents:Number(locked.amount_cents),currency:locked.currency});
      }
      if(event)await conn.query('INSERT IGNORE INTO stripe_merchant_events(event_id,account_id,payment_id) VALUES(?,?,?)',[event.id,event.account,id]);
      return {success:true,status:'paid',paid:true,order_id:locked.target_id,payment_id:id};
    });
  }
  async function paymentStatus(req,type){const value=await target(req,type),[[attempt]]=await db.query('SELECT * FROM stripe_merchant_payments WHERE target_type=? AND target_id=?',[type,value.id]);const result=attempt?await verify(attempt.id):{success:true,status:'not_started',paid:false};let retry=false;
    if(type==='order'&&!result.paid&&attempt?.reader_id&&result.status==='requires_confirmation'){
      const plan=await get(db,'StripeReaderPlan',attempt.id);
      if(plan&&!plan.accepted){
        const m=await merchant(value.merchant_id),ready=await paymentReady(m);
        const {quote}=await inspectReader(db,value,attempt,plan,ready);
        return {...result,order:value,reader_id:attempt.reader_id,quote,remaining_ms:Math.max(0,quote.expires_at-Date.now())};
      }
    }
    if(type==='order'&&!result.paid&&attempt?.reader_id&&result.status==='requires_payment_method'){const reader=await api('terminal/readers/'+attempt.reader_id,{account:attempt.account_id});if(reader.action?.status==='failed'&&['collect_payment_method','confirm_payment_intent'].includes(reader.action.type)
      &&reader.action[reader.action.type]?.payment_intent===attempt.payment_intent_id)
        throw fail(409,'Reader did not approve this card. Cancel this payment before starting another.');
      retry=reader.action?.status==='failed'&&reader.action.type==='process_payment_intent'&&reader.action.process_payment_intent?.payment_intent===attempt.payment_intent_id;}return {...result,...(type==='order'?{order:await get(db,'Order',value.id),reader_id:attempt?.reader_id||null,retry_available:retry}:{})};}
  async function hostedCheckout(req,type){
    if(!['invoice','online_order'].includes(type))throw fail(409,'POS payments require a physical Terminal reader');
    const attempt=await createAttempt(req,type);if(attempt.checkout_url){
      const session=await api('checkout/sessions/'+attempt.checkout_session_id,{account:attempt.account_id});
      if(session.id!==attempt.checkout_session_id||session.metadata?.opentill_payment_id!==attempt.id||session.amount_total!==Number(attempt.amount_cents)||session.currency!==attempt.currency)throw fail(409,'Stripe checkout reference mismatch');
      if(session.payment_status==='paid')return verify(attempt.id);
      if(session.status!=='open')throw fail(409,'This checkout expired or closed. Contact the merchant for a new invoice or order after reconciliation');
      return {success:true,url:attempt.checkout_url,payment_id:attempt.id};
    }
    if(!Number.isFinite(new Date(attempt.created_at).getTime())||Date.now()-new Date(attempt.created_at).getTime()>23*60*60*1000)throw fail(409,'This unconfirmed checkout requires reconciliation before another provider request');
    const back=new URL('https://main.opentill.io/StripeCheckout');back.hash=new URLSearchParams({type,id:attempt.target_id,access:type==='invoice'?(req.body.token||req.body.invoice_token):req.body.checkout_key}).toString();
    const params={mode:'payment','payment_method_types[0]':'card','line_items[0][price_data][currency]':attempt.currency,'line_items[0][price_data][unit_amount]':String(attempt.amount_cents),'line_items[0][price_data][product_data][name]':type==='invoice'?'Merchant invoice':'Merchant online order','line_items[0][quantity]':'1','metadata[opentill_payment_id]':attempt.id,'payment_intent_data[metadata][opentill_payment_id]':attempt.id,'payment_intent_data[metadata][merchant_id]':attempt.merchant_id,'payment_intent_data[metadata][target_id]':attempt.target_id,success_url:back.href+'&result=return',cancel_url:back.href+'&result=cancel'};
    const session=await api('checkout/sessions',{method:'POST',account:attempt.account_id,key:'opentill-merchant-checkout-'+attempt.id,params});
    if(!/^cs_[A-Za-z0-9_]+$/.test(session.id||'')||!/^https:\/\/checkout\.stripe\.com\//.test(session.url||''))throw fail(502,'Stripe checkout is unavailable');
    await db.query('UPDATE stripe_merchant_payments SET checkout_session_id=?,checkout_url=? WHERE id=? AND checkout_session_id IS NULL',[session.id,session.url,attempt.id]);return {success:true,url:session.url,payment_id:attempt.id};
  }
  async function prepareOnline(req){
    const input=req.body.order_data,key=req.body.checkout_key;if(!input||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw fail(400,'Valid cart and checkout key required');
    assertNoClientSurcharge(req.body);
    const {order_number:_ignoredOrderNumber,...stableInput}=input;
    const mid=recordId(input.merchant_id),access=hash(key),id='stripe-online-'+hash(mid+':'+key),requestHash=hash(JSON.stringify(stableInput));
    return transaction(db,async conn=>{
      const m=await merchant(mid,conn,true),{currency}=await paymentReady(m,conn);
      if(m.settings?.online_ordering?.enabled!==true||!['pickup','delivery'].includes(input.fulfillment_type)||input.fulfillment_type==='delivery'&&m.settings.online_ordering.delivery_enabled!==true)throw fail(409,'Choose an available online order fulfillment method');
      if(Number(input.discount_amount||0)||input.payment_details?.reward_id)throw fail(409,'Online Stripe checkout requires catalog pricing without reward discounts');
      const prior=await get(conn,'StripeOnlineAccess',access,true);if(prior){if(prior.request_hash!==requestHash||prior.merchant_id!==mid)throw fail(409,'Cart changed; start a fresh checkout');return {success:true,order:await get(conn,'OnlineOrder',prior.order_id)};}
      for(const field of ['customer_name','customer_phone'])if(typeof input[field]!=='string'||!input[field].trim()||input[field].length>160)throw fail(400,'Customer name and phone are required');
      if(input.fulfillment_type==='delivery'&&(typeof input.delivery_address!=='string'||!input.delivery_address.trim()||input.delivery_address.length>500))throw fail(400,'Delivery address required');
      const products=(await list(conn,'Product')).filter(item=>item.merchant_id===mid),groups=(await list(conn,'ModifierGroup')).filter(item=>item.merchant_id===mid);
      const quote=pricePayPalOnline(input.items,products,{...m.settings,merchant_id:mid},input.fulfillment_type,groups);
      if(stripeAmount(input.total)!==stripeAmount(quote.total))throw fail(409,'Catalog pricing changed. Refresh the cart');
      const order=await put(conn,'OnlineOrder',{...quote,id,merchant_id:mid,currency:currency.toUpperCase(),order_number:'ON-'+Date.now(),customer_name:input.customer_name.trim(),customer_phone:input.customer_phone.trim(),customer_email:String(input.customer_email||'').slice(0,254),delivery_address:String(input.delivery_address||'').slice(0,500),fulfillment_type:input.fulfillment_type,status:'pending',payment_status:'unpaid',payment_method:'card',stripe_pricing_verified:true});
      await put(conn,'StripeOnlineAccess',{id:access,order_id:id,merchant_id:mid,request_hash:requestHash});return {success:true,order};
    });
  }
  return {status,publicStatus,setSurcharge,confirmReader,selectRouting,confirmCurrency,onboarding,dashboard,readers,location,registerReader,preparePOS,startTerminal,cancelTerminal,paymentStatus,hostedCheckout,prepareOnline,verify};
}
