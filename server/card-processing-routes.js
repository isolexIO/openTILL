import {Router} from 'express';
import {createStripeMerchantService} from './stripe-merchant-payments.js';
import {stripeMerchantCountry} from '../shared/stripe-merchant-policy.js';
import {requireAuth} from './auth.js';
import {route,throttle} from './workflow-store.js';
import {get} from './workflow-store.js';
import pool from './db.js';
import {recordId,strictKeys} from '../shared/card-gateway-policy.js';
import {northReadiness} from './north-payments.js';
import {northTerminalStatus} from './north-terminal-policy.js';
import {getCardGateways,saveCardGateway} from './card-gateways.js';
import {submitCardApplication,listCardApplications,reviewCardApplication,updateCardApplication,getCardTerminalSetup,saveCardTerminalSetup} from './card-processing.js';
const router=Router();
const stripeService=createStripeMerchantService(),stripeReadinessCache=new Map();
async function stripeReadiness(id){const now=Date.now(),old=stripeReadinessCache.get(id);if(old&&old.until>now)return old.value;const value=await stripeService.publicStatus(id);if(stripeReadinessCache.size>1000)stripeReadinessCache.clear();stripeReadinessCache.set(id,{value,until:now+15000});return value;}
router.post('/api/functions/getCardGateways',(req,res,next)=>{res.set('Cache-Control','no-store');next();},throttle(180),route(()=>getCardGateways()));
// Public checkout capability only; no credentials, device IDs, application contacts or referral IDs.
router.post('/api/functions/getMerchantCardRouting',throttle(180),route(async req=>{
  strictKeys(req.body,['merchant_id']);const id=recordId(req.body.merchant_id),m=await get(pool,'Merchant',id);
  const catalog=await getCardGateways();
  if(!m||m.status!=='active'||m.is_demo)return {...catalog,north_ready:false,terminal_ready:false,terminal_provider:null,requested_terminal_provider:null};
  const [[pref]]=await pool.query('SELECT provider FROM card_terminal_preferences WHERE merchant_id=?',[id]);
  const north=catalog.gateways.find(g=>g.id==='north').enabled?await northReadiness(id):null;
  const stripe=catalog.gateways.find(g=>g.id==='stripe')?.enabled?await stripeReadiness(id):null;
  return {...catalog,north_ready:!!north?.can_accept_payments,...northTerminalStatus(),stripe_ready:stripe?.ready===true,stripe_terminal_ready:stripe?.terminal_ready===true,currency:stripe?.currency||m.currency||m.settings?.currency||'USD',merchant_country:stripeMerchantCountry(m),terminal_provider:stripe?.terminal_ready?'stripe':null,requested_terminal_provider:pref?.provider||null};
}));
for(const [name,handler,limit] of [
  ['saveCardGateway',saveCardGateway,30],['submitCardApplication',submitCardApplication,10],
  ['listCardApplications',listCardApplications,90],['reviewCardApplication',reviewCardApplication,30],
  ['updateCardApplication',updateCardApplication,10],
  ['getCardTerminalSetup',getCardTerminalSetup,90],['saveCardTerminalSetup',saveCardTerminalSetup,20],
])router.post('/api/functions/'+name,requireAuth,throttle(limit),route(req=>handler(req)));
export default router;
