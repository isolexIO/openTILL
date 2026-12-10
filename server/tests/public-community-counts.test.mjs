import test from 'node:test';
import assert from 'node:assert/strict';
import { publicCommunityCounts } from '../public-community-counts.js';
test('public counters exclude demos, inactive records, and customers of demo merchants', () => {
 const counts = publicCommunityCounts({
  merchants: [{id:'live',status:'ACTIVE'},{id:'demo',status:'active',is_demo:true},{id:'closed',status:'inactive'}],
  ambassadors: [{status:'trial'},{status:'active',is_demo:true},{status:'suspended'}],
  builders: [{status:'verified'},{status:'pending'},{status:'verified',deleted_at:'2026-01-01'}],
  customers: [{merchant_id:'live',email:'private@example.com'},{merchant_id:'demo'},{is_demo:true},{status:'inactive'},{demo_session_id:'mock'},{is_deleted:true}]
 });
 assert.deepEqual(counts,{activeMerchants:1,activeDealers:1,verifiedBuilders:1,customerCount:1});
 assert.equal(JSON.stringify(counts).includes('private@example.com'),false);
});
test('empty database reports zero counts',()=>assert.deepEqual(publicCommunityCounts({}),{activeMerchants:0,activeDealers:0,verifiedBuilders:0,customerCount:0}));
