#!/usr/bin/env node
// Read-only deployment verification. Does not require or reveal credentials.
import fs from 'node:fs';
import path from 'node:path';
const base=process.cwd();
const checks=[
 ['Merchant Chips page','src/pages/MerchantChips.jsx','ChipsMerchantWorkspace'],
 ['Merchant route','src/App.jsx','path="/MerchantChips"'],
 ['System Menu link','src/pages/SystemMenu.jsx','MerchantChips'],
 ['Super Admin workspace','src/pages/SuperAdmin.jsx','ChipsAdminWorkspace'],
 ['Merchant entitlement API','server/chips-marketplace-routes.js',"/api/merchant/chips/entitlements"],
 ['Merchant permission API','server/chips-marketplace-routes.js',"/api/merchant/chips/permissions"],
 ['Admin provisioning API','server/chips-marketplace-routes.js',"/api/admin/chips/provision"],
 ['Chips route mount','server/index.js','app.use(chipsMarketplaceRoutes)']
];
let failed=0;
for(const [label,file,needle] of checks){
 const full=path.join(base,file);
 const ok=fs.existsSync(full)&&fs.readFileSync(full,'utf8').includes(needle);
 process.stdout.write(`${ok?'PASS':'FAIL'} ${label} (${file})\n`);
 if(!ok)failed++;
}
const origin=process.argv.find(x=>x.startsWith('--origin='))?.slice(9);
if(origin){
 try{
  const url=new URL(origin);
  if(!['http:','https:'].includes(url.protocol))throw Error('Unsupported protocol');
  for(const endpoint of ['/api/chips/catalog','/api/merchant/chips/permissions?merchant_id=invalid']){
   const response=await fetch(new URL(endpoint,url),{redirect:'manual',signal:AbortSignal.timeout(7000)});
   // Protected endpoints should reject unauthenticated requests.
   const protectedRoute=response.status===401||response.status===403;
   console.log(`${protectedRoute?'PASS':'REVIEW'} ${endpoint}: HTTP ${response.status} (expected 401/403 without session)`);
   if(!protectedRoute)failed++;
  }
 }catch(error){console.error('FAIL HTTP probe:',error.message);failed++;}
}
console.log(`Result: ${failed?'FAIL':'PASS'} (${failed} issues)`);
process.exitCode=failed?1:0;
