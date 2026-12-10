import {Router} from 'express';
import {requireAuth} from './auth.js';
import {requireChipFeature} from './chip-feature-gate.js';

const router=Router();
const id=/^[A-Za-z0-9_-]{1,100}$/;
// Opt-in protected integration entry point. Existing POS display routes are
// intentionally unchanged to avoid disabling live merchant operations.
// Explicit integration permission probes for every supported Chip.
// This does not turn on the underlying integrations or protect legacy POS routes.
const supported=['online_ordering','kitchen_display','customer_display',
 'stripe_payments','paypal','solana_pay','doordash','uber_eats',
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
