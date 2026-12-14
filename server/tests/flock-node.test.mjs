import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {join, resolve} from 'node:path';
import {Readable} from 'node:stream';
import {createCache, nodeIdentity, readCode, runNode} from '../../scripts/flock-node.mjs';

const code = 'a-_'.padEnd(43, 'A');
const config = {hostname: 'node2.opentill.io', token: 'b-_'.padEnd(43, 'B')};
const version = '1.0.0';
const put = body => ({
  id: randomUUID(), type: 'put', body, key: createHash('sha256').update(body).digest('hex'),
});
const get = ({key}) => ({id: randomUUID(), type: 'get', key});
const idle = {type: 'idle'};
const home = resolve('mock-operator');
const dir = join(home, '.opentill-flock');
const file = join(dir, 'identity.json');

// No filesystem or network access. Simulate an operator home and the coordinator.
function operator(response = config) {
  const state = {requests: [], saved: null};
  const stats = {mode: 0o600, uid: process.getuid?.(), nlink: 1};
  const files = {
    mkdir: async (...args) => { state.mkdir = args; },
    lstat: async path => {
      if (path === dir) return {...stats, isDirectory: () => !state.linkDir};
      if (path !== file || state.saved === null) throw new Error('Missing');
      return {...stats, size: state.saved.length, isFile: () => !state.linkFile, ...state.stat};
    },
    open: async (...args) => {
      if (state.saved !== null) throw new Error('Exists');
      state.open = args;
      state.saved = '';
      return {
        writeFile: async content => { state.saved = content; },
        sync: async () => { state.synced = true; },
        close: async () => { state.closed = true; },
      };
    },
    readFile: async path => path === file ? state.saved : null,
    unlink: async path => { if (path === file) state.saved = null; },
  };
  const fetchImpl = async (url, options) => {
    state.requests.push({url, ...options});
    return Response.json(response);
  };
  return {state, options: {home, files, fetchImpl, prompt: async () => code}};
}

function checkRequest(request, route) {
  assert.equal(request.url, 'https://main.opentill.io/api/flock/agent/' + route);
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.equal(request.credentials, 'omit');
  assert.equal(request.cache, 'no-store');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.ok(request.signal instanceof AbortSignal);
}

async function scenario(...sequence) {
  const requests = [], logs = [], delays = [];
  const fetchImpl = async (url, options) => {
    requests.push({url, ...options});
    const next = sequence.shift() ?? 401;
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return typeof next === 'number' ? new Response(config.token, {status: next}) : Response.json(next);
  };
  await assert.rejects(runNode(config, {
    fetchImpl, sleep: async ms => delays.push(ms), log: message => logs.push(message),
  }), error => error.message.includes('authorization ended') && !error.message.includes(config.token));
  for (const request of requests) {
    checkRequest(request, 'poll');
    assert.equal(request.headers.Authorization, 'Bearer ' + config.token);
    assert.equal(request.body.includes(config.token), false);
  }
  assert.equal(logs.join(' ').includes(config.token), false);
  assert.equal(logs.join(' ').includes(code), false);
  return {payloads: requests.map(r => JSON.parse(r.body)), delays, logs};
}

test('hidden enrollment input reads one line, supports corrections and restores terminal mode on failure', async () => {
  const input = Readable.from(['z\x7f', code, '\r\nignored']);
  const raw = [];
  input.isTTY = true;
  input.setRawMode = mode => raw.push(mode);
  assert.equal(await readCode(input), code);
  assert.deepEqual(raw, [true, false]);
  assert.equal(await readCode(Readable.from([code])), code);
  const interrupted = Readable.from(['\x03']);
  interrupted.isTTY = true;
  interrupted.setRawMode = input.setRawMode;
  await assert.rejects(readCode(interrupted), /one-time enrollment/);
  assert.deepEqual(raw, [true, false, true, false]);
  await assert.rejects(readCode(Readable.from([code + 'x'])), /one-time enrollment/);
});

test('enrollment pins HTTPS, saves only the private identity and never overwrites it', async () => {
  const {state, options} = operator({...config, ignored: code});
  assert.deepEqual(await nodeIdentity(true, options), config);
  assert.deepEqual(state.mkdir, [dir, {mode: 0o700, recursive: true}]);
  assert.deepEqual(state.open, [file, 'wx', 0o600]);
  assert.ok(state.synced && state.closed);
  assert.deepEqual(JSON.parse(state.saved), config);
  const [request] = state.requests;
  checkRequest(request, 'enroll');
  assert.equal(request.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(request.body), {code});
  await assert.rejects(nodeIdentity(true, options), /existing node/);
  assert.deepEqual(await nodeIdentity(false, options), config);
  assert.equal(state.requests.length, 1);
});

test('invalid codes, invalid credentials and untrusted hostnames fail closed', async () => {
  const {state, options} = operator();
  for (const invalid of ['', code.slice(1), code + 'x', code.slice(1) + '+']) {
    await assert.rejects(nodeIdentity(true, {...options, prompt: async () => invalid}), /43-character/);
  }
  assert.equal(state.requests.length, 0);
  for (const invalid of [
    {...config, token: 'invalid'}, {...config, hostname: 'node1.opentill.io'},
    {...config, hostname: 'node2.opentill.io.example'}, {...config, hostname: config.token},
    {...config, padding: 'a'.repeat(2048)},
  ]) {
    const bad = operator(invalid);
    await assert.rejects(nodeIdentity(true, bad.options), e => e.message.startsWith('Enrollment failed') && !e.message.includes(config.token));
    assert.equal(bad.state.saved, null);
    assert.equal(bad.state.closed, true);
  }
});

test('rejects linked and oversized identity files and linked operator directories', async () => {
  const {state, options} = operator();
  state.linkDir = true;
  await assert.rejects(nodeIdentity(true, options), /Check access/);
  assert.equal(state.requests.length, 0);
  state.linkDir = false;
  state.saved = JSON.stringify(config);
  state.linkFile = true;
  await assert.rejects(nodeIdentity(false, options), /private identity/);
  state.linkFile = false;
  for (const stat of [{nlink: 2}, {size: 4096}, ...(process.platform === 'win32' ? [] : [{mode: 0o644}, {uid: -1}])]) {
    state.stat = stat;
    await assert.rejects(nodeIdentity(false, options), /private identity/);
  }
});

test('cache verifies the digest and exact UTF-8 size, accepts JSON only and treats contents as opaque bytes', () => {
  const reply = createCache();
  const exact = put('"' + 'é'.repeat(120 * 1024 - 1) + '"');
  const tooBig = put(exact.body + ' ');
  for (const job of [
    tooBig, put('invalid JSON'), put('"\ud800"'), {...exact, key: 'a'.repeat(64)},
    {...exact, key: exact.key.toUpperCase()}, {...exact, type: 'fetch'}, {...exact, body: {}},
  ]) assert.deepEqual(reply(job), {id: job.id, ok: false});
  assert.throws(() => reply({...exact, id: 'invalid'}), /Invalid job/);
  assert.equal(reply(get(exact)).ok, false);
  assert.deepEqual(reply(exact), {id: exact.id, ok: true});
  assert.equal(reply({...get(exact), body: 'unexpected'}).ok, false);
  assert.equal(reply(get(exact)).body, exact.body);
  assert.equal(createCache()(get(exact)).ok, false);
});

test('LRU bounds both bytes and entry count and accounts for repeated puts', () => {
  const a = put('"é"'), b = put('"ab"'), c = put('"cd"');
  for (const reply of [createCache(8), createCache(1024, 2)]) {
    for (const job of [a, b, b, get(a), c]) assert.equal(reply(job).ok, true);
    assert.equal(reply(get(b)).ok, false);
    assert.equal(reply(get(a)).body, a.body);
    assert.equal(reply(get(c)).body, c.body);
  }
});

test('authenticated polling posts one reply per task and sends body only for a cache hit', async () => {
  const job = put('{ "url": "https://example.invalid/never-fetch", "name": "Café" }');
  const miss = get(job), hit = get(job);
  const {payloads, logs} = await scenario(miss, job, hit, idle, 403, idle);
  assert.deepEqual(payloads, [
    {version}, {version, reply: {id: miss.id, ok: false}},
    {version, reply: {id: job.id, ok: true}}, {version, reply: {id: hit.id, ok: true, body: job.body}},
    {version},
  ]);
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /Café|example\.invalid/);
});

test('lost replies are never repeated, a pause backs off, and revocation stops immediately', async () => {
  const job = put('{}');
  const {payloads, delays} = await scenario(job, new Error(config.token), 409, idle, 401, idle);
  assert.deepEqual(payloads, [{version}, {version, reply: {id: job.id, ok: true}}, {version}, {version}, {version}]);
  assert.deepEqual(delays, [1000, 30_000, 250]);
});

test('HTTP, parse, size and transport failures back off with a cap and reset on recovery', async () => {
  const oversized = new Response(JSON.stringify({...idle, padding: 'a'.repeat(500 * 1024)}));
  const {delays} = await scenario(503, oversized, new Response('invalid'), {}, ...Array(5).fill(500), idle, 429);
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000, 250, 1000]);
});
