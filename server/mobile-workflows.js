import {confirmNorthSession} from './north-payments.js';
import {directNorthPayment} from './north-direct.js';
import {Router} from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {stripe} from './stripe-setup-workflows.js';
import {get,list,put,transaction,audit,scope,text,fields,fail,route,throttle} from './workflow-store.js';
const router=Router(),digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const secret=()=>{if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw fail(503,'Mobile session configuration unavailable');return process.env.JWT_SECRET;};
const safeStation=s=>fields(s,['id','merchant_id','station_id','name','layout_type','location_id','allow_mobile_cashier_controls','mobile_display_timeout']);
async function stationByToken(db,token){
  if(!/^[a-f0-9]{64}$/.test(token||''))throw fail(401,'Invalid mobile station link');
  const s=(await list(db,'Station')).find(s=>typeof s.mobile_station_token==='string'&&s.mobile_station_token.length===token.length&&crypto.timingSafeEqual(Buffer.from(s.mobile_station_token),Buffer.from(token)));
  if(!s||s.mobile_access_enabled!==true||s.is_active===false||s.mobile_token_expires_at&&Date.parse(s.mobile_token_expires_at)<Date.now())throw fail(401,'Mobile station link is disabled or expired');
  return s;
}
async function mobileContext(req,db=pool,cashier=true){
  let proof;try{proof=jwt.verify(req.body?.mobile_access_token||'',secret(),{issuer:'opentill-smpf',audience:'mobile-station'});}catch{throw fail(401,'Open the station link and unlock it again');}
  const station=await get(db,'Station',proof.station_id);
  if(!station||station.mobile_access_enabled!==true||station.is_active===false||digest(station.mobile_station_token||'')!==proof.link_hash||Number(station.mobile_session_version||0)!==proof.version)throw fail(401,'Mobile station session has been revoked');
  if(cashier&&(!proof.cashier||station.allow_mobile_cashier_controls!==true))throw fail(403,'Unlock this station with its PIN or a merchant staff account to use cashier controls');
  const merchant=await get(db,'Merchant',station.merchant_id);if(!merchant||merchant.status!=='active')throw fail(403,'Merchant is unavailable');return {station,merchant,proof};
}
router.post('/api/functions/manageStationMobile',requireAuth,throttle(20),route(async req=>transaction(pool,async db=>{
  const b=req.body||{},s=await get(db,'Station',text(b.station_id,100),true);if(!s)throw fail(404,'Station not found');scope(req,'merchant',s.merchant_id);
  const stamp=new Date().toISOString();
  if(['generate_token','regenerate_token'].includes(b.action)){s.mobile_station_token=crypto.randomBytes(32).toString('hex');s.mobile_token_created_at=stamp;s.mobile_token_expires_at=null;s.mobile_access_enabled=true;s.mobile_session_version=Number(s.mobile_session_version||0)+1;}
  else if(b.action==='toggle_mobile_access'){if(typeof b.config?.enabled!=='boolean')throw fail(400,'Access setting must be true or false');s.mobile_access_enabled=b.config.enabled;s.mobile_session_version=Number(s.mobile_session_version||0)+1;}
  else if(b.action==='set_pin'){if(b.pin!==null&&!/^\d{4,12}$/.test(b.pin||''))throw fail(400,'Station PIN must contain 4 to 12 digits');s.mobile_pin_hash=b.pin?await bcrypt.hash(b.pin,12):null;s.mobile_session_version=Number(s.mobile_session_version||0)+1;}
  else if(b.action==='disconnect_all_mobile'){s.mobile_session_version=Number(s.mobile_session_version||0)+1;}
  else throw fail(400,'Unknown mobile station action');
  await put(db,'Station',s,true);await audit(db,req,'station.mobile.'+b.action,'Station',s.id);
  return {success:true,token:s.mobile_station_token,mobile_token_created_at:s.mobile_token_created_at,mobile_token_expires_at:s.mobile_token_expires_at};
})));
router.post('/api/functions/resolveMobileStation',throttle(10),route(async req=>{
  const s=await stationByToken(pool,req.body?.token),merchant=await get(pool,'Merchant',s.merchant_id);if(!merchant||merchant.status!=='active')throw fail(404,'Merchant unavailable');
  let staff=false;if(req.user){try{scope(req,'merchant',s.merchant_id);staff=true;}catch{}}
  let pinVerified=false;
  if(s.mobile_pin_hash){
    if(!req.body.pin&&!staff)return {success:true,pin_required:true,station:safeStation(s),merchant:{business_name:merchant.business_name}};
    if(req.body.pin){if(String(s.mobile_pin_hash).startsWith('$2'))pinVerified=await bcrypt.compare(String(req.body.pin),s.mobile_pin_hash);else if(/^[a-f0-9]{64}$/.test(s.mobile_pin_hash))pinVerified=crypto.timingSafeEqual(Buffer.from(digest(String(req.body.pin))),Buffer.from(s.mobile_pin_hash));if(!pinVerified)throw fail(401,'Invalid station PIN');}
  }
  const cashier=(staff||pinVerified)&&s.allow_mobile_cashier_controls===true;
  const access=jwt.sign({station_id:s.id,merchant_id:s.merchant_id,link_hash:digest(s.mobile_station_token),version:Number(s.mobile_session_version||0),cashier},secret(),{issuer:'opentill-smpf',audience:'mobile-station',expiresIn:'30m'});
  const products=(await list(pool,'Product')).filter(p=>p.merchant_id===s.merchant_id&&p.is_active!==false&&(!p.location_id||p.location_id===s.location_id)).map(p=>fields(p,['id','name','price','department','image_url','barcode','sku','tax_rate','is_active','is_open_item','ebt_eligible','age_restricted','minimum_age']));
  const departments=(await list(pool,'Department')).filter(p=>p.merchant_id===s.merchant_id&&p.is_active!==false).map(p=>fields(p,['id','name','color','image_url','sort_order']));
  const settings=merchant.settings||{};
  return {success:true,pin_required:false,mobile_access_token:access,cashier_enabled:cashier,station:safeStation(s),merchant:{id:merchant.id,business_name:merchant.business_name,display_name:merchant.display_name,address:merchant.address,is_demo:merchant.is_demo===true,settings:fields(settings,['tax_rate','solana_pay','stripe_enabled','kitchen_display','pricing_and_surcharge','age_verification'])},products,departments,customers:[]};
}));
for(const name of ['registerDeviceSession','updateDeviceHeartbeat','disconnectDeviceSession']){
  router.post('/api/functions/'+name,(req,res,next)=>{
    if(!req.body?.mobile_access_token)return next();
    return route(async req=>transaction(pool,async db=>{
      const {station,merchant,proof}=await mobileContext(req,db,false);
      await get(db,'Station',station.id,true);
      if(name==='registerDeviceSession'){
        const active=(await list(db,'DeviceSession')).filter(s=>s.mobile_station_record_id===station.id&&s.status==='online'&&Date.parse(s.last_heartbeat||s.created_date)>Date.now()-90000);
        if(active.length>=Math.max(1,Math.min(20,Number(station.max_mobile_connections)||3)))throw fail(409,'This station has reached its mobile connection limit');
        const id=crypto.randomUUID(),session=await put(db,'DeviceSession',{id,session_id:id,merchant_id:merchant.id,station_id:station.station_id,mobile_station_record_id:station.id,device_type:'mobile',device_name:text(req.body.device_name,100)||'Mobile POS',status:'online',last_heartbeat:new Date().toISOString(),mobile_session_version:proof.version});
        return {success:true,session_id:session.session_id};
      }
      const session=await get(db,'DeviceSession',text(req.body.session_id,100),true);
      if(!session||session.mobile_station_record_id!==station.id||session.mobile_session_version!==proof.version)throw fail(404,'Mobile session not found');
      await put(db,'DeviceSession',{...session,status:name==='disconnectDeviceSession'?'offline':'online',last_heartbeat:new Date().toISOString()},true);return {success:true};
    }))(req,res,next);
  });
}
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
export function priceMobileOrder(input,products,settings,station){
  if(!Array.isArray(input.items)||!input.items.length||input.items.length>100)throw fail(400,'Order must contain 1 to 100 items');
  if(!['cash','card','solana_pay'].includes(input.payment_method))throw fail(400,'Unsupported mobile payment method');
  const items=input.items.map(item=>{
    const product=products.find(p=>p.id===item.product_id),quantity=Number(item.quantity);
    if(!Number.isFinite(quantity)||quantity<=0||quantity>1000)throw fail(400,'Invalid item quantity');
    if(item.is_open_item){if(station.allow_open_items!==true)throw fail(403,'Open-priced items require station permission');const unit=Number(item.unit_price);if(!Number.isFinite(unit)||unit<0||unit>10000)throw fail(400,'Invalid open-item amount');return {product_id:null,product_name:text(item.product_name,160)||'Open item',quantity,unit_price:round(unit),item_total:round(unit*quantity),is_open_item:true};}
    if(!product||product.is_active===false||product.pricing_type==='weight')throw fail(400,'Item is unavailable for mobile checkout');
    const price=Number(product.price);if(!Number.isFinite(price)||price<0||price>100000)throw fail(409,'Catalog contains invalid pricing');
    return {product_id:product.id,product_name:product.name,quantity,unit_price:round(price),item_total:round(price*quantity),ebt_eligible:product.ebt_eligible===true,age_restricted:product.age_restricted===true,minimum_age:product.minimum_age||null};
  });
  const subtotal=round(items.reduce((n,i)=>n+i.item_total,0)),discount=Number(input.discount_amount||0),maxDiscount=Number(station.max_mobile_discount_percentage||0);
  if(!Number.isFinite(discount)||discount<0||discount>subtotal*maxDiscount/100+0.001)throw fail(403,'Discount exceeds this station’s permission');
  const taxable=round(subtotal-discount),taxRate=Number(settings.tax_rate??0.08);if(!Number.isFinite(taxRate)||taxRate<0||taxRate>1)throw fail(409,'Merchant tax rate is invalid');
  const tax=round(taxable*taxRate),pricing=settings.pricing_and_surcharge||{};
  let surcharge=0;if(input.payment_method==='card'&&pricing.enable_dual_pricing){const rate=pricing.region==='CA'?0.024:0.035;surcharge=round(0.05+taxable*rate);}
  const total=round(taxable+tax+surcharge);if(total<=0||total>999999.99)throw fail(400,'Order total is invalid');
  if(!Number.isFinite(Number(input.total))||Math.abs(Number(input.total)-total)>0.02)throw fail(409,'Catalog pricing changed. Refresh the cart before paying');
  return {items,subtotal,discount_amount:round(discount),tax_amount:tax,surcharge_amount:surcharge,total};
}
router.post('/api/functions/createMobileOrder',throttle(30),route(async req=>transaction(pool,async db=>{
  const {station,merchant}=await mobileContext(req,db),input=req.body?.order_data||{};
  await get(db,'Merchant',merchant.id,true);
  const products=(await list(db,'Product')).filter(p=>p.merchant_id===merchant.id&&(!p.location_id||p.location_id===station.location_id));
  const priced=priceMobileOrder(input,products,merchant.settings||{},station);
  if(priced.items.some(i=>i.age_restricted)&&!input.age_verification?.verified)throw fail(400,'Complete the age-verification check before checkout');
  const cash=input.payment_method==='cash'&&input.status==='completed',received=Number(input.payment_details?.cash_received||0);
  if(cash&&(!Number.isFinite(received)||received<priced.total))throw fail(400,'Cash received is less than the amount due');
  const order=await put(db,'Order',{...priced,merchant_id:merchant.id,station_id:station.station_id,station_record_id:station.id,order_number:'MOBILE-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),customer_name:'Walk-in Customer',payment_method:input.payment_method,status:cash?'completed':'pending',payment_status:cash?'paid':'unpaid',table_number:text(input.table_number,30),sent_to_kitchen:input.sent_to_kitchen===true,sent_to_customer_display:input.sent_to_customer_display===true,is_demo:merchant.is_demo===true,payment_details:cash?{cash_received:round(received),change_due:round(received-priced.total)}:{},age_verification:input.age_verification?fields(input.age_verification,['verified','method','verified_at','verified_age']):undefined});
  await audit(db,req,'mobile.order.created','Order',order.id,{station_id:station.id,total:order.total,cash});return {success:true,order};
})));
// Historical confirmations remain available; new mobile POS card payments use a terminal.
router.post('/api/functions/createMobileStripeCheckout',throttle(10),route(async req=>{
 await mobileContext(req);
 throw fail(409,'POS card payments require a configured physical terminal. Hosted checkout is for online orders and invoices.','POS_TERMINAL_REQUIRED');
}));
router.post('/api/functions/completeMobileOrder',throttle(30),route(async req=>transaction(pool,async db=>{
  const {station,merchant}=await mobileContext(req,db),order=await get(db,'Order',text(req.body?.order_id,100),true);
  if(!order||order.merchant_id!==merchant.id||order.station_record_id!==station.id)throw fail(404,'Order not found');
  if(order.payment_status==='paid')return {success:true,order};
  if(merchant.is_demo===true&&req.body.payment_details?.demo===true){const updated=await put(db,'Order',{...order,status:'completed',payment_status:'demo',payment_details:{demo:true,mock:true}},true);return {success:true,order:updated};}
  if(req.body.payment_method!=='card'||!order.mobile_stripe_session_id)throw fail(409,'Payment must be verified by the payment provider before completing this order');
  const session=await stripe('checkout/sessions/'+order.mobile_stripe_session_id,{account:order.mobile_stripe_account});
  if(session.metadata?.order_id!==order.id||session.metadata?.merchant_id!==merchant.id||session.amount_total!==Math.round(order.total*100)||session.currency!=='usd'||session.payment_status!=='paid'||session.status!=='complete')throw fail(409,'Stripe has not confirmed this order’s payment');
  const updated=await put(db,'Order',{...order,status:'completed',payment_status:'paid',payment_details:{stripe_session_id:session.id,stripe_payment_intent_id:session.payment_intent}},true);await audit(db,req,'mobile.order.payment.verified','Order',order.id,{stripe_session_id:session.id});return {success:true,order:updated};
})));

router.post('/api/functions/createMobileNorthCheckout',throttle(10),route(async req=>{
 await mobileContext(req);
 throw fail(409,'POS card payments require a configured physical terminal. Hosted checkout is for online orders and invoices.','POS_TERMINAL_REQUIRED');
}));

export async function dispatchMobileTerminalPayment(req,db,send=directNorthPayment){
 if(req.merchantPreview)throw fail(403,'Payments unavailable in preview');
 const {station,merchant}=await mobileContext(req,db);
 const o=await get(db,'Order',text(req.body?.order_id,100),true);
 if(!o||o.merchant_id!==merchant.id||o.station_record_id!==station.id)throw fail(404,'Order not found');
 if(merchant.is_demo===true||o.is_demo===true)throw fail(409,'Demo POS uses simulated terminal payments only');
 const [[preference]]=await db.query('SELECT provider FROM card_terminal_preferences WHERE merchant_id=?',[merchant.id]);
 if(preference?.provider&&preference.provider!=='north')throw fail(409,'North is not the selected terminal provider. Complete your preferred provider setup in openTILL Payments.');
 if(o.payment_status==='paid'&&o.payment_details?.provider==='north'&&o.payment_details?.channel==='terminal'&&o.transaction_id)return {success:true,status:'paid',session_id:o.transaction_id,order:o};
 if(o.status!=='pending'||o.payment_method!=='card'||o.payment_status!=='unpaid'||o.transaction_id||o.paid_at||o.wallet_checkout_session_id||o.mobile_stripe_session_id||o.stripe_payment_intent_id||o.stripe_payment?.id)throw fail(409,'Order is not available for a new terminal payment');
 // The durable North attempt owns duplicate/uncertain-result protection. No
 // browser amount, device ID, approval or receipt is accepted as proof of payment.
 const result=await send({kind:'order',id:o.id,merchantId:merchant.id,amount:o.total,mode:'terminal'});
 let order=o;
 if(result.status==='paid'){
  order=await put(db,'Order',{...o,status:'completed',payment_status:'paid',payment_method:'card',transaction_id:result.session_id,payment_details:{provider:'north',channel:'terminal',north_reference:result.session_id},paid_at:new Date().toISOString()},true);
  await audit(db,req,'north.mobile.terminal.payment.verified','Order',o.id,{attempt_id:result.session_id,station_id:station.id});
 }
 return {success:true,status:result.status,session_id:result.session_id,order};
}
router.post('/api/functions/startMobileNorthTerminalPayment',throttle(10),route(req=>transaction(pool,db=>dispatchMobileTerminalPayment(req,db))));

export async function readMobileTerminalPaymentStatus(req,db){
 if(req.merchantPreview)throw fail(403,'Payments unavailable in preview');
 const {station,merchant}=await mobileContext(req,db);
 // Serialize with dispatch. An absent durable attempt is meaningful only after
 // any in-flight sender releases this same order lock.
 const order=await get(db,'Order',text(req.body?.order_id,100),true);
 if(!order||order.merchant_id!==merchant.id||order.station_record_id!==station.id)throw fail(404,'Order not found');
 if(merchant.is_demo===true||order.is_demo===true)throw fail(409,'Demo POS uses simulated terminal payments only');
 if(order.payment_status==='paid'&&order.payment_details?.provider==='north'&&order.payment_details?.channel==='terminal'&&order.transaction_id)return {success:true,status:'paid',session_id:order.transaction_id,order};
 const [[attempt]]=await db.query('SELECT id,state,merchant_id,amount_cents FROM north_payment_attempts WHERE target_key=?',['order:'+order.id]);
 if(attempt&&(attempt.merchant_id!==merchant.id||Number(attempt.amount_cents)!==Math.round(Number(order.total)*100)))throw fail(409,'Terminal payment needs merchant reconciliation');
 const eligible=order.status==='pending'&&order.payment_status==='unpaid'&&order.payment_method==='card'&&!order.transaction_id&&!order.paid_at;
 const status=eligible&&!attempt?'not_started':eligible&&attempt?.state==='declined'?'declined':'pending';
 return {success:true,status,session_id:attempt?.id||null,order};
}
router.post('/api/functions/getMobileTerminalPaymentStatus',throttle(30),route(req=>transaction(pool,db=>readMobileTerminalPaymentStatus(req,db))));

router.post('/api/functions/confirmMobileNorthCheckout',throttle(30),route(req=>transaction(pool,async db=>{
 const {station,merchant}=await mobileContext(req,db),o=await get(db,'Order',text(req.body?.order_id,100),true);
 if(!o||merchant.is_demo===true||o.merchant_id!==merchant.id||o.station_record_id!==station.id||['cancelled','refunded','void'].includes(o.status))throw fail(404,'Order not found');
 const result=await confirmNorthSession({kind:'order',id:o.id,merchantId:merchant.id,amount:o.total,attemptId:text(req.body?.session_id,100)});
 if(result.status==='paid'&&o.payment_status!=='paid'){await put(db,'Order',{...o,status:'completed',payment_status:'paid',payment_method:'card',payment_details:{provider:'north',north_reference:result.session_id},paid_at:new Date().toISOString()},true);await audit(db,req,'north.mobile.payment.verified','Order',o.id,{attempt_id:result.session_id});}
 return {success:true,status:result.status,session_id:result.session_id};
})));

export default router;
