import assert from 'node:assert/strict';
import {analyzeCases} from '../server/payment-case-analytics.js';
const t='2026-10-30T00:00:00.000Z';
const data=[
 {created_at:'2026-10-28T00:00:00Z',updated_at:'2026-10-29T00:00:00Z',status:'resolved',
  history:[{status:'open',at:'2026-10-28T00:00:00Z'},{status:'investigating',at:'2026-10-28T01:00:00Z'},{status:'resolved',at:'2026-10-28T02:00:00Z'}]},
 {created_at:'2026-10-25T00:00:00Z',updated_at:'2026-10-25T00:00:00Z',status:'open',
  history:[{status:'open',at:'2026-10-25T00:00:00Z'}]}
];
const a=analyzeCases(data,Date.parse(t));
assert.equal(a.case_count,2);
assert.equal(a.resolved,1);
assert.equal(a.active,1);
assert.equal(a.median_minutes_to_first_resolution,120);
assert.equal(a.aging_since_last_update.over72h,1);
assert.equal(a.transitions.length,2);
assert.equal(a.monthly_transitions.length,2);
assert.equal(analyzeCases([]).median_minutes_to_first_resolution,null);
assert.equal(analyzeCases([{status:'open',history:[{status:'invalid',at:t}]}]).invalid_history_entries,1);
console.log('PASS case lifecycle analytics (9 assertions)');
