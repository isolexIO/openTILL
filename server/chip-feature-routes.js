import {Router} from 'express';
import {requireAuth} from './auth.js';
import {requireChipFeature} from './chip-feature-gate.js';
import pool from './db.js';
import {route,throttle} from './workflow-store.js';
import {loadDeliverySetup} from './delivery-prep.js';

const router=Router();
const setupPath='/api/merchant/delivery-prep';
router.use(setupPath,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
router.get(setupPath,requireAuth,throttle(60),route(req=>loadDeliverySetup(pool,req)));
router.put(setupPath,requireAuth,throttle(30),route(req=>loadDeliverySetup(pool,req,true)));
const id=/^[A-Za-z0-9_-]{1,100}$/;
// Opt-in protected integration entry point. Existing POS display routes are
// intentionally unchanged to avoid disabling live merchant operations.
// Explicit integration permission probes for every supported Chip.
// This does not turn on the underlying integrations or protect legacy POS routes.
const supported=['online_ordering','kitchen_display','customer_display',
 'paypal','moonpay_commerce','solana_pay','doordash','uber_eats',
 'external_terminals','ai_website_generator'];
for(const chipId of supported){
 router.get(`/api/merchant/:merchantId/chips/${chipId}/access`,
  requireAuth,
  (req,res,next)=>id.test(String(req.params.merchantId||''))?next():res.status(400).json({error:'Invalid merchant ID'}),
  requireChipFeature(chipId),
  (req,res)=>res.set('Cache-Control','no-store').json({
   success:true,merchant_id:req.params.merchantId,chip_id:chipId,
   authorized:true,operational_route:false
  })
 );
}
export default router;
