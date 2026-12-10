import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const customer=read('src/pages/CustomerDisplay.jsx');
const server=read('server/device-pairing-routes.js');
const orders=read('server/display-order-routes.js');
const pairing=read('src/components/DisplayPairing.jsx');
const checks=[
 ['renewal endpoint',()=>assert.match(server,/renewDevicePairing/)],
 ['renewal transaction locking',()=>assert.match(server,/FOR UPDATE/)],
 ['paired identity endpoint',()=>assert.match(server,/pairedDisplayIdentity/)],
 ['paired configuration endpoint',()=>assert.match(server,/pairedDisplayConfig/)],
 ['constant-time token validation',()=>assert.match(server,/timingSafeEqual/)],
 ['paired-only mode',()=>assert.match(customer,/VITE_CHIPS_REQUIRE_CUSTOMER_PAIRING/)],
 ['automatic renewal',()=>assert.match(customer,/renewDevicePairing/)],
 ['session rotation',()=>assert.match(customer,/setPairing\(updated\)/)],
 ['bootstrap stale token cleanup',()=>assert.match(customer,/window\.sessionStorage\.removeItem\('opentill_display_pairing'\)/)],
 ['offline handling',()=>assert.match(customer,/setConnection\('offline'\)/)],
 ['paired order authorization',()=>assert.match(orders,/x-device-token/)],
 ['verified payment guard',()=>assert.match(orders,/Payment completion requires a verified payment/)],
 ['one-time pairing code',()=>assert.match(pairing,/pairing_code/)]
];
let failed=0;
for(const [name,check] of checks){try{check();console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.message)}}
console.log(`${checks.length-failed}/${checks.length} static checks passed`);
if(failed)process.exitCode=1;
