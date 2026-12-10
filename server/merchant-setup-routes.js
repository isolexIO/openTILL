import {Router} from 'express';import pool from './db.js';import {requireAuth} from './auth.js';import {merchantOwner} from '../shared/chip-policy.js';import {get,put,transaction,audit,route,fail,parse} from './workflow-store.js';
import {normalizeMerchantCountry} from '../shared/merchant-country.js';
import {stripeMerchantCountry} from '../shared/stripe-merchant-policy.js';
const router=Router();
export function setupFields(b){
 if(b.country!==undefined&&b.country!==''&&!normalizeMerchantCountry(b.country))throw fail(400,'Choose a valid legal business country');
 const fields={};for(const [k,max]of Object.entries({business_name:160,owner_name:160,owner_email:254,phone:40,address:500,business_type:60})){
  if(typeof b[k]!=='string'||b[k].length>max)throw fail(400,'Provide valid business details');fields[k]=b[k].trim();
 }fields.owner_email=fields.owner_email.toLowerCase();if(!fields.business_name||!fields.owner_name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.owner_email)||fields.owner_email.endsWith('.invalid'))throw fail(400,'Business name, contact name and valid email are required');
 for(const [key,max]of Object.entries({city:100,state:100,zip_code:20})){if(b[key]!==undefined){if(typeof b[key]!=='string'||b[key].length>max)throw fail(400,'Provide valid address details');fields[key]=b[key].trim();}}
 if(b.country)fields.country=normalizeMerchantCountry(b.country);
 if(!['cash_wallet','card_and_wallet'].includes(b.payment_preference))throw fail(400,'Choose your payment preference');fields.payment_preference=b.payment_preference;return fields;
}
router.get('/api/merchant/setup',requireAuth,route(async req=>{const m=await get(pool,'Merchant',merchantOwner(req));if(!m)throw fail(404,'Merchant not found');return {merchant:Object.fromEntries(['id','business_name','owner_name','owner_email','phone','address','city','state','zip_code','business_type','country','payment_preference','onboarding_completed_at'].map(k=>[k,m[k]||'']))};}));
router.post('/api/merchant/setup',requireAuth,route(async req=>transaction(pool,async db=>{
 const id=merchantOwner(req),m=await get(db,'Merchant',id,true);if(!m||m.is_demo||m.status!=='active')throw fail(403,'An active live merchant is required');const fields=setupFields(req.body||{});
 if(fields.country&&stripeMerchantCountry(m)&&fields.country!==stripeMerchantCountry(m)){const [bindings]=await db.query('SELECT merchant_id FROM stripe_merchant_accounts WHERE merchant_id=? LIMIT 1',[id]);if(bindings.length||m.stripe_connected_account_id||m.stripe_account_id||m.stripe_connect_id)throw fail(409,'A connected Stripe account locks its legal business country. Contact support before changing it.');}
 const[[other]]=await db.query('SELECT id FROM users WHERE email=? AND id<>? LIMIT 1',[fields.owner_email,req.user.id]);if(other)throw fail(409,'This email is already registered to another account');
 const completed=req.body.complete===true;const updated={...m,...fields,display_name:fields.business_name,...(completed?{onboarding_completed_at:new Date().toISOString()}: {})};
 await put(db,'Merchant',updated,true);await db.query('UPDATE users SET name=?,email=? WHERE id=?',[fields.owner_name,fields.owner_email,req.user.id]);await audit(db,req,completed?'merchant.setup.completed':'merchant.setup.saved','Merchant',id,{fields:Object.keys(fields)});return {success:true,completed};
})));
export default router;
