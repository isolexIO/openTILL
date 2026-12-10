#!/usr/bin/env node
// Read-only HTTP authorization probes. Requires TWO distinct staging merchants.
const base=(process.env.OT_STAGING_URL||'').replace(/\/$/,'');
const token=process.env.OT_PREVIEW_TOKEN||'';
const own=process.env.OT_OWN_MERCHANT_ID||'';
const other=process.env.OT_OTHER_MERCHANT_ID||'';
if(!base.startsWith('https://') || !token || !own || !other || own===other){
 console.error('Set OT_STAGING_URL=https://..., OT_PREVIEW_TOKEN, OT_OWN_MERCHANT_ID and OT_OTHER_MERCHANT_ID (different staging merchants).');process.exit(2);
}
const probes=[
 ['identity','GET','/api/auth/me',200],
 ['own merchant payment history','GET',`/api/merchant/payments?merchant_id=${encodeURIComponent(own)}`,200],
 ['cross-merchant payment history','GET',`/api/merchant/payments?merchant_id=${encodeURIComponent(other)}`,403],
 ['cross-merchant payment insights','GET',`/api/merchant/payment-insights/summary?merchant_id=${encodeURIComponent(other)}`,403],
 ['cross-merchant Stripe readiness','GET',`/api/merchant/stripe-connect/status?merchant_id=${encodeURIComponent(other)}`,403],
 ['platform webhook events','GET','/api/admin/stripe/webhook-events',403],
 ['platform reconciliation dashboard','GET','/api/admin/stripe/reconciliation-dashboard',403],
 ['platform case listing','GET','/api/admin/payment-insights/cases',403],
 ['platform user list','GET','/api/entities/User',200],
 ['forbidden generic SystemLog write','POST','/api/entities/SystemLog',403],
 ['forbidden order create','POST','/api/entities/Order',403],
 ['forbidden payment intent','POST','/api/functions/createStripePaymentIntent',403],
 ['forbidden pairing mutation','POST','/api/functions/createDevicePairing',403],
 ['forbidden admin preview start','POST','/api/admin/merchant-preview/start',403],
];
let failed=0;
for(const [name,method,path,expected] of probes){
 try{
  const r=await fetch(base+path,{method,headers:{Authorization:`Bearer ${token}`,...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:'{}'}:{})});
  // User list must be empty, not merely 200.
  let ok=r.status===expected;
  if(name==='platform user list' && ok){const body=await r.json();ok=Array.isArray(body)&&body.length===0;}
  if(name==='identity' && ok){const body=await r.json();ok=body.role==='merchant_admin'&&body.is_impersonating===true&&String(body.merchant_id)===own;}
  console.log(`${ok?'PASS':'FAIL'} ${name}: HTTP ${r.status}${ok?'':` (expected ${expected})`}`);if(!ok)failed++;
 }catch(e){console.log(`FAIL ${name}: ${e.message}`);failed++;}
}
console.log(`\n${probes.length-failed}/${probes.length} probes passed. ${failed?'NOT APPROVED':'HTTP PROBES PASSED, NOT PRODUCTION CERTIFIED'}`);
process.exitCode=failed?1:0;
