import crypto from 'node:crypto';
import fs from 'node:fs';
import {merchantStripeRequest} from './stripe-merchant-api.js';

// Reviewed Dashboard evidence, not a live pricing API or a merchant-specific
// quote. Updating this snapshot requires another verified Dashboard review.
const verifiedSnapshot=Object.freeze(JSON.parse(fs.readFileSync(new URL('./config/stripe-platform-pricing.json',import.meta.url),'utf8')));
const identityTTL=5*60*1000;
const unavailable=()=>({configured:false,platform_fee_percent:null,source:'stripe_connect_pricing',verified_at:null,scope:'default',processing_rate_percent:null,processing_flat_fee:null,currency:null});
const fingerprint=key=>crypto.createHash('sha256').update(key).digest('hex');

export function createStripePlatformPricingResolver({api=merchantStripeRequest,env=()=>process.env,clock=Date.now,snapshot=verifiedSnapshot}={}) {
  const reviewed=Object.freeze({...snapshot});
  let cached=null,pending=null;
  const currentKey=()=>String(env()?.STRIPE_SECRET_KEY||'');
  const validSnapshot=reviewed.source==='stripe_connect_pricing'&&reviewed.scope==='default'&&reviewed.enabled===true&&/^acct_[A-Za-z0-9]+$/.test(reviewed.platform_account_id||'')&&typeof reviewed.default_fee_percent==='number'&&Number.isFinite(reviewed.default_fee_percent)&&reviewed.default_fee_percent>=0&&reviewed.default_fee_percent<=100&&reviewed.fixed_fee===null&&typeof reviewed.checked_at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(reviewed.checked_at)&&Number.isFinite(Date.parse(reviewed.checked_at));
  return async function processingRates() {
    const key=currentKey();
    if(!validSnapshot||!/^sk_live_/.test(key))return unavailable();
    const identity=fingerprint(key),now=clock();let matches;
    if(cached?.fingerprint===identity&&now>=cached.checkedAt&&now<cached.expiresAt)matches=cached.matches;
    else {
      let request=pending;
      if(request?.fingerprint!==identity){
        request={fingerprint:identity,promise:(async()=>{
          try {
            // No Stripe-Account header: inspect the platform authenticated by
            // this exact key. Never return its ID, secret or account details.
            const account=await api('account',{env:{STRIPE_SECRET_KEY:key}});
            return account?.id===reviewed.platform_account_id;
          } catch {return false;}
        })()};
        pending=request;
      }
      try {matches=await request.promise;} finally {if(pending===request)pending=null;}
      if(fingerprint(currentKey())!==identity)return unavailable();
      const checkedAt=clock();cached={fingerprint:identity,matches,checkedAt,expiresAt:checkedAt+identityTTL};
    }
    if(!matches||fingerprint(currentKey())!==identity)return unavailable();
    // Display only. Eligibility and the actual application fee remain Stripe's
    // decision; no payment request reads this DTO or overrides fee collection.
    return {...unavailable(),configured:true,platform_fee_percent:reviewed.default_fee_percent,verified_at:reviewed.checked_at};
  };
}

export const stripePlatformPricing=createStripePlatformPricingResolver();
