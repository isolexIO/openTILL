import {Router,raw} from 'express';
import {requireAuth} from './auth.js';
import {route,throttle,fail} from './workflow-store.js';
import {createStripeMerchantService} from './stripe-merchant-payments.js';
import {verifyMerchantStripeSignature} from './stripe-merchant-api.js';

export const stripeMerchantService=createStripeMerchantService();
export function createStripeMerchantRouter(service=stripeMerchantService){
  const router=Router(),base='/api/merchant/stripe';
  router.use(base,throttle(40));
  for(const [path,handler] of [['status','status'],['surcharge','setSurcharge'],['terminal/confirm','confirmReader'],['routing','selectRouting'],['currency','confirmCurrency'],['onboarding','onboarding'],['dashboard','dashboard'],['readers','readers'],['terminal/location','location'],['terminal/register','registerReader'],['pos/prepare','preparePOS'],['terminal/start','startTerminal'],['terminal/cancel','cancelTerminal']]){
    router.post(base+'/'+path,requireAuth,route(req=>service[handler](req)));
  }
  router.post(base+'/payment/status',(req,res,next)=>req.body?.target_type==='order'?requireAuth(req,res,next):next(),route(req=>service.paymentStatus(req,req.body?.target_type)));
  router.post(base+'/online/prepare',route(req=>service.prepareOnline(req)));
  router.post(base+'/checkout',route(req=>service.hostedCheckout(req,req.body?.target_type)));
  return router;
}
export function createStripeMerchantWebhook(service=stripeMerchantService){
  const router=Router();
  router.post('/',raw({type:'application/json',limit:'512kb'}),async(req,res,next)=>{
    if(!process.env.STRIPE_CONNECT_WEBHOOK_SECRET)return res.status(503).json({error:'Stripe Connect webhook is not configured'});
    if(!verifyMerchantStripeSignature(req.body,req.get('stripe-signature'),process.env.STRIPE_CONNECT_WEBHOOK_SECRET))return res.status(400).json({error:'Invalid Stripe signature'});
    let event;try{event=JSON.parse(req.body.toString('utf8'));}catch{return res.status(400).json({error:'Invalid Stripe event'});}
    if(!/^evt_[A-Za-z0-9]+$/.test(event.id||''))return res.status(400).json({error:'Invalid Stripe event reference'});
    if(event.type!=='payment_intent.succeeded')return res.json({received:true,ignored:true});
    const id=event.data?.object?.metadata?.opentill_payment_id;
    // Legacy or unrelated connected account payments are not owned by this
    // restored workflow and cannot be converted into openTILL paid orders.
    if(!/^[a-f0-9]{64}$/.test(id||''))return res.json({received:true,ignored:true});
    if(!/^acct_[A-Za-z0-9]+$/.test(event.account||'')||typeof event.livemode!=='boolean')return res.status(400).json({error:'Connected account event required'});
    try{const result=await service.verify(id,event);if(!result.paid)throw fail(503,'Stripe payment verification is pending');res.json({received:true,paid:true});}
    catch(error){if(error.status)return res.status(error.status===404?503:error.status).json({error:'Stripe event requires verification or reconciliation'});next(error);}
  });
  return router;
}
export default createStripeMerchantRouter();
