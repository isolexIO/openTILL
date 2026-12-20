import {billingAction,pollBilling} from './support-renewals.js';
import invoiceRoutes,{siteInvoice,checkDueInvoices} from './site-invoices.js';
import {cardProfile,cardStatus,manageCards} from './site-card.js';
import {cardAdmin} from './card-gateways.js';
import {mainSiteRequest} from './site-commerce.js';
import {Router} from 'express';
import {requireAuth} from './auth.js';
import {fail,route,throttle} from './workflow-store.js';
import {rejectAdPreview} from './ad-commerce-auth.js';
import {siteAd} from './ad-commerce.js';
import {siteChip} from './chip-purchase-routes.js';
import {sitePlan} from './duc-subscription-routes.js';
import {manageSite,siteCheckout,checkSitePayments,publicSiteStatus} from './site-commerce.js';

const adapters=Object.freeze({ad:siteAd,chip:siteChip,plan:sitePlan,invoice:siteInvoice});
export const pollSitePayments=()=>Promise.allSettled([checkSitePayments(adapters),checkDueInvoices(),cardProfile().then(pollBilling)]);
const router=Router();
router.use(invoiceRoutes);
router.use('/api/site-commerce',(_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');next();});
router.get('/api/site-commerce/availability',throttle(180),route(publicSiteStatus));
router.get('/api/site-commerce/cards',throttle(180),route(async()=>cardStatus(await cardProfile())));
router.post('/api/site-commerce/support',requireAuth,throttle(25),route(async req=>{
  rejectAdPreview(req);
  return billingAction(req,await cardProfile());
}));
router.post('/api/site-commerce/cards',requireAuth,throttle(20),route(req=>{
  rejectAdPreview(req);
  cardAdmin(req);
  if(!mainSiteRequest(req))throw fail(403,'Manage site payments on main.opentill.io.');
  return manageCards(req);
}));
// This landing page has no order identifier, invoice token or payment authority.
router.get('/api/site-commerce/return/:result',(req,res)=>{
  if(!['complete','cancel'].includes(req.params.result))return res.sendStatus(404);
  const cancel=req.params.result==='cancel';
  res.set('X-Robots-Tag','noindex').type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>openTILL · Card checkout</title><main style="margin:12vh auto;padding:24px;max-width:32rem;font:18px/1.55 system-ui;color:#14213d"><b>openTILL · Isolex Corporation</b><h1>'+
    (cancel?'Checkout closed':'Check your payment')+'</h1><p>Close this tab and return to your original purchase or invoice. Choose <strong>Check payment</strong> to see the verified status.</p><p>'+
    (cancel?'You can resume or cancel an unpaid Stripe session there before choosing another method.':'Wait for confirmation before trying again. A paid Chip still needs your wallet signature.')+'</p></main></html>');
});
router.post('/api/site-commerce/profile',requireAuth,throttle(20),route(req=>{
  rejectAdPreview(req);
  return manageSite(req);
}));
router.post('/api/site-commerce/checkout',throttle(90),route(req=>{
  rejectAdPreview(req);
  const kind=req.body?.kind;
  if(typeof kind!=='string'||!Object.hasOwn(adapters,kind))throw fail(400,'Invalid site purchase.');
  return siteCheckout(req,adapters[kind]);
}));
export default router;
