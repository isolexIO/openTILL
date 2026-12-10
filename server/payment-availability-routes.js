import {Router} from 'express';
import {requireAuth} from './auth.js';
import {fail,route,throttle} from './workflow-store.js';
import {getPaymentAvailability,savePaymentAvailability,requirePaymentAvailable} from './payment-availability.js';
import {publicPaymentGateways} from './public-payment-gateways.js';
import {getCardGateways} from './card-gateways.js';
const router=Router();
router.post('/api/functions/getPaymentAvailability',route(()=>getPaymentAvailability()));
router.get('/api/public/payment-availability',route(()=>getPaymentAvailability()));
router.get('/api/public/payment-gateways',(req,res,next)=>{
 res.set('Cache-Control','no-store');
 next();
},route(async()=>{
 const [availability,gateways]=await Promise.all([getPaymentAvailability(),getCardGateways()]);
 return publicPaymentGateways(availability,process.env,Date.now(),gateways);
}));
router.post('/api/functions/savePaymentAvailability',requireAuth,throttle(20),route(req=>savePaymentAvailability(req)));
// Legacy EBT clients must never treat an approval code entered in the browser
// as verified settlement. Availability does not constitute processor approval.
router.post('/api/functions/processEBTPayment',requireAuth,throttle(20),route(async()=>{
 await requirePaymentAvailable('ebt');
 throw fail(503,'EBT processing requires an approved, configured provider integration.','EBT_NOT_CONFIGURED');
}));
export default router;
