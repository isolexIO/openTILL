import {CARD_INPUT_MESSAGE,hasPaymentCardData} from '../shared/payment-card-policy.js';

export function cardDataGuard(req,res,next) {
  if (hasPaymentCardData(req.body) || hasPaymentCardData(req.query)) {
    return res.status(400).set('Cache-Control','no-store').json({code:'CARD_DATA_NOT_ALLOWED',error:CARD_INPUT_MESSAGE});
  }
  next();
}

export function safePaymentParseErrors(err,req,res,next) {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).set('Cache-Control','no-store').json({error:'Invalid request body',code:'INVALID_BODY'});
  }
  next(err);
}

// Only run Google measurement in an opaque, isolated frame on Home. No parent
// DOM, login state, page URL parameters, referral data or payment events.
export function marketingMetrics(_req,res) {
  const nonce = crypto.randomUUID().replaceAll('-','');
  res.set('Content-Security-Policy', [
    "default-src 'none'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
    "sandbox allow-scripts", "script-src 'nonce-"+nonce+"' https://www.googletagmanager.com",
    'connect-src https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com',
    'img-src https://*.google-analytics.com https://www.googletagmanager.com',
  ].join('; ')).set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').type('html')
    .send('<!doctype html><html lang="en"><meta charset="utf-8"><title>openTILL Home</title>'+
      '<script nonce="'+nonce+'">window.dataLayer=[];function gtag(){dataLayer.push(arguments)}'+
      'gtag("consent","default",{ad_storage:"denied",analytics_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});'+
      'gtag("js",new Date());gtag("config","G-THS8JRL2G6",{page_location:"https://main.opentill.io/home",page_referrer:"",page_title:"openTILL Home"});</script>'+
      '<script async src="https://www.googletagmanager.com/gtag/js?id=G-THS8JRL2G6"></script></html>');
}
