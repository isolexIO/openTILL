import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicNodeCounts } from '../flock-store.js';

function node(id, changes = {}) {
  return { id, status:'active', approved_at:new Date(), token_hash:'peer-' + id,
    verified_at:new Date(), owner_status:'active', role:'customer', profile:{}, ...changes };
}
function fixture(rows) {
  return {query: async sql => {
    assert.match(sql, /^SELECT /);
    assert.doesNotMatch(sql, /email|flock_assignments|FOR UPDATE/i);
    assert.match(sql, /FROM flock_nodes n JOIN users u ON u.id=n.operator_id/);
    return [rows];
  }};
}
test('the public Flock count uses the live agent and recent hosting proof, exposing only totals', async () => {
  const db = fixture([
    node(2), node(3, {verified_at:new Date(Date.now()-76000)}), node(4),
    node(5, {token_hash:null}), node(6, {verified_at:null}),
  ]);
  const relay = {live:(id, fingerprint) => id !== 4 && fingerprint === 'peer-' + id};
  assert.deepEqual(await publicNodeCounts(db, relay), {approved_nodes:5, online_nodes:1});
  assert.deepEqual(await publicNodeCounts(db, {live:()=>false}), {approved_nodes:5, online_nodes:0});
});

test('node totals exclude reserved addresses, pending, paused and ineligible hosts', async () => {
  const db = fixture([
    node(1), node(21), node(2, {status:'pending'}), node(3, {status:'paused'}),
    node(4, {approved_at:null}), node(5, {owner_status:'disabled'}),
    node(6, {profile:{is_demo:true}}), node(7, {role:'super_admin'}),
  ]);
  const relay = {live:() => assert.fail('ineligible node reached the relay')};
  assert.deepEqual(await publicNodeCounts(db, relay), {approved_nodes:0, online_nodes:0});
  assert.deepEqual(await publicNodeCounts(fixture([]), relay), {approved_nodes:0, online_nodes:0});
});

test('a failed database lookup is distinct from an empty network', async () => {
  await assert.rejects(publicNodeCounts({query:async () => { throw Error('offline'); }}, {}), /offline/);
});
