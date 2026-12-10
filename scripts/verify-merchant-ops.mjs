#!/usr/bin/env node
/** Read-only static verification of merchant operations and payment boundaries. */
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const files={
 merchant:read('server/merchant-admin-routes.js'),
 employees:read('server/employee-management-routes.js'),
 pin:read('server/staff-pin-routes.js'),
 payments:read('server/merchant-payment-report-routes.js'),
 reconciliation:read('server/stripe-reconciliation-routes.js'),
 webhook:read('server/stripe-webhook-routes.js'),
 server:read('server/index.js')
};
const tests=[
 ['merchant admin route protected',()=>assert.match(files.merchant,/requireAuth/)],
 ['employee management protected',()=>assert.match(files.employees,/requireAuth/)],
 ['staff PIN route present',()=>assert.match(files.pin,/router\./)],
 ['merchant payment report protected',()=>assert.match(files.payments,/requireAuth/)],
 ['reconciliation protected',()=>assert.match(files.reconciliation,/requireAuth/)],
 ['reconciliation diagnostics do not update orders',()=>assert.match(files.reconciliation,/NEVER changes the order/)],
 ['Stripe webhook signature guard',()=>assert.match(files.webhook,/Invalid Stripe webhook signature/)],
 ['merchant routes mounted',()=>assert.match(files.server,/app\.use\(merchantAdminRoutes\)/)],
 ['employee routes mounted',()=>assert.match(files.server,/app\.use\(employeeManagementRoutes\)/)],
 ['reconciliation routes mounted',()=>assert.match(files.server,/app\.use\(stripeReconciliationRoutes\)/)]
];
let failed=0;
for(const [label,fn] of tests){try{fn();console.log('PASS',label)}catch(e){failed++;console.error('FAIL',label,e.message)}}
console.log(`${tests.length-failed}/${tests.length} checks passed`);
if(failed)process.exitCode=1;
