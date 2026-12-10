import pool from './db.js';
import {get,fail,transaction,audit} from './workflow-store.js';
import {assertUSDMerchant} from '../shared/currency.js';
import {requireCardGateway} from './card-gateways.js';
import {hasPayPalChip,requirePayPalConfig,authorizePayPalConfiguration} from './paypal-config.js';
import {createStripePOSPINService} from './stripe-pos-pin.js';

export function createPayPalMerchantTools({db=pool,chipFor=hasPayPalChip,gatewayFor=requireCardGateway,configFor=requirePayPalConfig,pinOptions={}}={}){
 async function authorizePIN(merchant,req,conn){
  if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
  assertUSDMerchant(merchant,'PayPal');
  await gatewayFor('paypal',conn);
  if(!await chipFor(merchant.id,conn))throw fail(403,'Activate the PayPal Chip before setting up counter payments');
 }
 const pin=createStripePOSPINService({...pinOptions,db,authorizeMerchant:authorizePIN,auditPrefix:'paypal'});
 async function routingStatus(req){
  const mid=authorizePayPalConfiguration(req);
  const [[preference]]=await db.query('SELECT preferred_card_provider,version FROM moonpay_commerce_configs WHERE merchant_id=?',[mid]);
  return {success:true,provider:preference?.preferred_card_provider||null,version:Number(preference?.version||0)};
 }
 async function routing(req){
  const mid=authorizePayPalConfiguration(req),body=req.body;
  if(!body||Object.keys(body).some(key=>!['merchant_id','version'].includes(key))||!Number.isSafeInteger(body.version)||body.version<0)throw fail(400,'Reload PayPal routing settings before saving');
  if(req.user.status!=='active'||req.actor||req.demoSession)throw fail(403,'An active owner session is required');
  await transaction(db,async conn=>{
   const merchant=await get(conn,'Merchant',mid,true);
   if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
   assertUSDMerchant(merchant,'PayPal');
   const config=await configFor(mid,{db:conn});
   if(config.environment!=='live'||config.currency!=='USD')throw fail(409,'Verify and enable your Live USD PayPal account first');
   const [[prior]]=await conn.query('SELECT preferred_card_provider,version FROM moonpay_commerce_configs WHERE merchant_id=? FOR UPDATE',[mid]);
   if(Number(prior?.version||0)!==body.version)throw fail(409,'Payment routing changed. Refresh before selecting PayPal');
   if(prior)await conn.query("UPDATE moonpay_commerce_configs SET preferred_card_provider='paypal',updated_by=?,version=version+1 WHERE merchant_id=?",[req.user.id,mid]);
   else await conn.query("INSERT INTO moonpay_commerce_configs(merchant_id,preferred_card_provider,updated_by) VALUES(?,'paypal',?)",[mid,req.user.id]);
   await audit(conn,req,'paypal.online.routing.selected','Merchant',mid,{previous_provider:prior?.preferred_card_provider||null,provider:'paypal'});
  });
  return {success:true};
 }
 return {pinStatus:pin.status,pinSetup:pin.setup,routing,routingStatus};
}
