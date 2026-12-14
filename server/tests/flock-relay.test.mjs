import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import {FlockRelay, digest} from '../flock-relay.js';
import {runNode} from '../../scripts/flock-node.mjs';

const nodeId = 'private-node-id';
const fingerprint = 'private-fingerprint';
const config = {hostname: 'node2.opentill.io', token: 'T'.repeat(43)};
const fragment = {id: 'cafe', name: 'Café'};

// Connect the real agent to the real relay entirely in memory. Only the injected
// transport handles authentication, just as the HTTP layer would in production.
function tunnel(t, intercept = () => {}) {
  const relay = new FlockRelay();
  const controller = new AbortController();
  const state = {
    relay, fingerprint, cards: [fragment], proofs: [], commands: [], requests: [], logs: [],
    peer: () => relay.peers.get(nodeId),
    stop: () => { controller.abort(); relay.close(nodeId); },
  };
  const verify = {
    privateContext: 'never-on-the-wire',
    cards: async () => state.cards,
    confirm: async previous => { state.proofs.push(previous); return Date.now(); },
  };
  const fetchImpl = async (url, {headers, body}) => {
    if (controller.signal.aborted) return new Response(null, {status: 401});
    if (url !== 'https://main.opentill.io/api/flock/agent/poll' || headers.Authorization !== 'Bearer ' + config.token) {
      controller.abort();
      return new Response(null, {status: 403});
    }
    const request = JSON.parse(body);
    state.requests.push(request);
    intercept(request.reply, state);
    const command = await relay.poll(nodeId, state.fingerprint, request.reply, controller.signal, verify);
    state.commands.push(command);
    return Response.json(command);
  };
  const stopped = runNode(config, {fetchImpl, sleep: () => turn(), log: line => state.logs.push(line)})
    .catch(error => error.message);
  t.after(async () => {
    state.stop();
    assert.match(await stopped, /authorization ended/);
    assert.equal(relay.peers.size, 0);
  });
  return state;
}

// Wait for the current exchange to finish, never for a wall-clock polling interval.
async function settled(state) {
  for (let i = 0; i < 100; i++) {
    await turn();
    const peer = state.peer();
    if (peer?.wait && !peer.testing && !peer.jobs.size) return peer;
  }
  assert.fail('Agent did not return to a waiting poll');
}

test('a real runner proves service, warms a miss and returns only the exact current public fragment', async t => {
  const state = tunnel(t);
  const {relay, commands, requests, logs} = state;
  assert.equal(relay.live(nodeId, fingerprint), false);
  await settled(state);
  assert.equal(relay.live(nodeId, fingerprint), true);
  assert.deepEqual(state.proofs, [null]);
  assert.deepEqual(commands.map(c => c.type), ['put', 'get']);
  const initial = JSON.parse(commands[0].body);
  assert.deepEqual(Object.keys(initial).sort(), ['merchants', 'nonce']);
  assert.deepEqual(initial.merchants, [fragment]);
  assert.equal(commands[0].key, digest(commands[0].body));
  assert.equal(commands[1].key, commands[0].key);

  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
  await settled(state);
  assert.deepEqual(await relay.read(nodeId, fingerprint, fragment), fragment);
  const changed = {...fragment, name: 'Renamed'};
  assert.equal(await relay.read(nodeId, fingerprint, changed), null);
  await settled(state);
  assert.deepEqual(await relay.read(nodeId, fingerprint, changed), changed);
  assert.deepEqual(commands.slice(2).map(c => c.type), ['get', 'put', 'get', 'get', 'put', 'get']);
  assert.deepEqual(commands.slice(2).filter(c => c.type === 'put').map(c => JSON.parse(c.body)), [fragment, changed]);
  const before = commands.length;
  assert.equal(await relay.read(nodeId, fingerprint, {name: 'é'.repeat(120 * 1024)}), null);
  assert.equal(await relay.read(nodeId, 'other-fingerprint', fragment), null);
  assert.equal(commands.length, before);
  for (const command of commands) {
    assert.deepEqual(Object.keys(command).sort(), command.type === 'put' ? ['body', 'id', 'key', 'type'] : ['id', 'key', 'type']);
  }
  const wire = JSON.stringify({commands, requests, logs});
  for (const secret of [nodeId, fingerprint, config.token, 'never-on-the-wire']) assert.equal(wire.includes(secret), false);
  assert.equal(logs.join(' ').includes(fragment.name), false);
});

test('only retained previous snapshots qualify for consecutive proof', async t => {
  let drop = false;
  const state = tunnel(t, reply => {
    if (drop && reply?.body) {
      drop = false;
      reply.ok = false;
      delete reply.body;
    }
  });
  const peer = await settled(state);
  const previous = peer.previous;
  state.cards = [{id: 'new-store'}];
  peer.next = 0;
  peer.wait({type: 'idle'});
  await settled(state);
  assert.deepEqual(state.proofs[1], previous);
  assert.deepEqual(previous.ids, [fragment.id]);
  assert.deepEqual(peer.previous.ids, ['new-store']);
  assert.notEqual(peer.previous.key, previous.key);
  drop = true;
  peer.next = 0;
  peer.wait({type: 'idle'});
  await settled(state);
  assert.equal(state.proofs[2], null);
});

test('a forged proof never makes a node live or credits a confirmation', async t => {
  const state = tunnel(t, reply => { if (reply?.body) reply.body = '{"nonce":"forged"}'; });
  await settled(state);
  assert.equal(state.relay.live(nodeId, fingerprint), false);
  assert.equal(await state.relay.read(nodeId, fingerprint, fragment), null);
  assert.equal(state.proofs.length, 0);
});

test('poisoned cache replies and expired in-flight proofs cannot serve a page', async t => {
  let replacement;
  const state = tunnel(t, (reply, current) => {
    if (reply?.body === JSON.stringify(fragment)) {
      if (replacement === 'expire') current.peer().proved = Date.now() - 75_001;
      else if (replacement !== undefined) reply.body = replacement;
    }
  });
  const {relay} = state;
  await settled(state);
  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
  await settled(state);
  for (replacement of ['{"id":"different"}', 'malformed', 'a'.repeat(240 * 1024 + 1)]) {
    assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
    await settled(state);
  }
  replacement = 'expire';
  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
  assert.equal(relay.live(nodeId, fingerprint), false);
  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
});

test('credential rotation cancels the old read and requires a fresh proof with no carried credit', async t => {
  const rotated = 'new-fingerprint';
  const state = tunnel(t, (reply, current) => {
    if (reply?.body === JSON.stringify(fragment)) current.fingerprint = rotated;
  });
  const {relay} = state;
  const original = await settled(state);
  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
  await settled(state);
  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
  const fresh = await settled(state);
  assert.notEqual(fresh, original);
  assert.equal(original.jobs.size, 0);
  assert.deepEqual(state.proofs, [null, null]);
  assert.equal(relay.live(nodeId, fingerprint), false);
  assert.equal(relay.live(nodeId, rotated), true);
  assert.equal(await relay.read(nodeId, fingerprint, fragment), null);
});

test('closing a node resolves outstanding jobs and stale heartbeats are swept', async t => {
  const state = tunnel(t);
  const peer = await settled(state);
  const pending = state.relay.read(nodeId, fingerprint, fragment);
  state.stop();
  assert.equal(await pending, null);
  assert.equal(peer.jobs.size, 0);
  assert.equal(state.relay.live(nodeId, fingerprint), false);

  const stale = tunnel(t);
  const old = await settled(stale);
  old.seen = Date.now() - 35_001;
  assert.equal(stale.relay.live(nodeId, fingerprint), false);
  old.seen = Date.now() - 75_001;
  stale.relay.sweep();
  assert.equal(stale.peer(), undefined);
  stale.stop();
});
