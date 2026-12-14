import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {join, resolve} from 'node:path';
import {Readable} from 'node:stream';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createCache, nodeIdentity, readCode, runNode} from '../../scripts/flock-node.mjs';

const code = 'a-_'.padEnd(43, 'A');
const config = {hostname: 'node2.opentill.io', token: 'b-_'.padEnd(43, 'B')};
const version = '1.1.1';
const initial = {cpu_pct:null, rss_bytes:1000, uptime_s:1, cache_bytes:0, cache_items:0};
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
      if (path !== file || state.saved === null) throw Object.assign(new Error('Missing'), {code:'ENOENT'});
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

const scenario = (...sequence) => simulate({}, ...sequence);

async function simulate({hostStats = false, metrics = {}, identity = config}, ...sequence) {
  const requests = [], logs = [], delays = [];
  const fetchImpl = async (url, options) => {
    requests.push({url, ...options});
    let next = sequence.shift() ?? 401;
    if (typeof next === 'function') next = next();
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return typeof next === 'number' ? new Response(config.token, {status: next}) : Response.json(next);
  };
  await assert.rejects(runNode(identity, {
    fetchImpl, sleep: async ms => delays.push(ms), log: message => logs.push(message),
    hostStats, metrics:{now:() => 0, usage:() => ({user:0, system:0}), rss:() => 1000, uptime:() => 1.9, ...metrics},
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

// Use a disposable private directory so the actual OS rename and permission
// rules are exercised. The fake coordinator can never contact a real node.
async function installed(t) {
  const home = await fs.mkdtemp(join(tmpdir(), 'flock-enroll-'));
  t.after(() => fs.rm(home, {recursive:true, force:true}));
  const dir = join(home, '.opentill-flock');
  const file = join(dir, 'identity.json');
  await fs.mkdir(dir, {mode:0o700});
  await fs.writeFile(file, JSON.stringify(config), {mode:0o600});
  const next = {...config, token:'x'.repeat(43)};
  const calls = [];
  const options = {home, replace:true,
    prompt:async name => { assert.equal(name,config.hostname); return code; },
    fetchImpl:async (url, request) => {
      calls.push(JSON.parse(request.body));
      assert.equal(request.headers.Authorization,undefined);
      assert.ok(!request.body.includes(config.token));
      return Response.json(next);
    }
  };
  return {dir,file,options,calls,next};
}

test('existing identity prevents a first enrollment before the hidden prompt, and only explicit same-node replacement succeeds', async t => {
  const {dir,options,calls,next} = await installed(t);
  await assert.rejects(nodeIdentity(true,{...options,replace:false,prompt:() => assert.fail('unnecessary prompt')}),/reenroll/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await nodeIdentity(true,options),next);
  assert.deepEqual(calls,[{code,replace_hostname:config.hostname}]);
  assert.deepEqual(await fs.readdir(dir),['identity.json']);
  assert.deepEqual(await nodeIdentity(false,{home:options.home}),next);
});

test('failed, expired and wrong-node replacement leave the prior identity intact', async t => {
  const {dir,options,next} = await installed(t);
  for (const fetchImpl of [
    async()=>{throw Error(config.token);},
    async()=>new Response('expired',{status:403}),
    async()=>Response.json({...next,hostname:'node3.opentill.io'}),
    async()=>Response.json({...next,token:'invalid'}),
    async()=>Response.json(next,{status:500})
  ]) {
    await assert.rejects(nodeIdentity(true,{...options,fetchImpl}),e=>e.message.startsWith('Enrollment failed')&&!e.message.includes(config.token));
    assert.deepEqual(await nodeIdentity(false,{home:options.home}),config);
    assert.deepEqual(await fs.readdir(dir),['identity.json']);
  }
  const files={...fs,rename:async()=>{throw Error('write failed');}};
  await assert.rejects(nodeIdentity(true,{...options,files}),/Enrollment failed/);
  assert.deepEqual(await nodeIdentity(false,{home:options.home}),config);
  assert.deepEqual(await fs.readdir(dir),['identity.json']);
});

test('missing, malformed, locked or changed identity never allows a blind replacement', async t => {
  const {dir,file,options,calls,next} = await installed(t);
  const lock = join(dir,'identity.next.json');
  await fs.writeFile(lock,'pending',{mode:0o600});
  await assert.rejects(nodeIdentity(true,options),/already in progress/);
  assert.equal(await fs.readFile(lock,'utf8'),'pending');
  await fs.unlink(lock);
  await fs.writeFile(file,'unreadable');
  await assert.rejects(nodeIdentity(true,options),/private identity/);
  await fs.unlink(file);
  await assert.rejects(nodeIdentity(true,options),/first installation/);
  assert.deepEqual(calls,[]);
  await fs.writeFile(file,JSON.stringify(config),{mode:0o600});
  const intervening = {...config,token:'y'.repeat(43)};
  const fetchImpl = async()=>{await fs.writeFile(file,JSON.stringify(intervening));return Response.json(next);};
  await assert.rejects(nodeIdentity(true,{...options,fetchImpl}),/Enrollment failed/);
  assert.deepEqual(await nodeIdentity(false,{home:options.home}),intervening);
  assert.deepEqual(await fs.readdir(dir),['identity.json']);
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
    assert.deepEqual(reply.stats(), {cache_bytes:8, cache_items:2});
  }
});

test('authenticated polling posts one reply per task and sends body only for a cache hit', async () => {
  const job = put('{ "url": "https://example.invalid/never-fetch", "name": "Café" }');
  const miss = get(job), hit = get(job);
  const {payloads, logs} = await scenario(miss, job, hit, idle, 403, idle);
  assert.deepEqual(payloads, [
    {version, resources:initial}, {version, reply: {id: miss.id, ok: false}},
    {version, reply: {id: job.id, ok: true}}, {version, reply: {id: hit.id, ok: true, body: job.body}},
    {version},
  ]);
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /Café|example\.invalid/);
});

test('lost replies are never repeated, a pause backs off, and revocation stops immediately', async () => {
  const job = put('{}');
  const {payloads, delays} = await scenario(job, new Error(config.token), 409, idle, 401, idle);
  assert.deepEqual(payloads, [{version, resources:initial}, {version, reply: {id: job.id, ok: true}}, {version}, {version}, {version}]);
  assert.deepEqual(delays, [1000, 30_000, 250]);
});

test('HTTP, parse, size and transport failures back off with a cap and reset on recovery', async () => {
  const oversized = new Response(JSON.stringify({...idle, padding: 'a'.repeat(500 * 1024)}));
  const {delays} = await scenario(503, oversized, new Response('invalid'), {}, ...Array(5).fill(500), idle, 429);
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000, 250, 1000]);
});

test('default telemetry counts process CPU and exact cache bytes only on regular polls at least ten seconds apart', async () => {
  let at = 0, cpuReads = 0, hostReads = 0;
  const forbidden = () => { hostReads++; throw Error(config.token); };
  const job = put('"é"');
  const options = {
    // Neither the identity file nor a coordinator response can enable host telemetry.
    identity:{...config, hostStats:true, host:{enabled:true}},
    metrics:{
      now:() => at, uptime:() => at / 1000 + 1.9, rss:() => 1000 + at,
      usage:() => { cpuReads++; return {user:300 + at * 1000, system:200 + Math.round(at * 123.456)}; },
      home:forbidden, readCpus:forbidden, freeRam:forbidden, totalRam:forbidden, statfs:forbidden,
    },
  };
  const {payloads} = await simulate(options,
    () => { at = 9999; return {...idle, hostStats:true}; },
    () => { at = 10000; return job; },
    () => { at = 19999; return get(job); },
    () => { at = 26100; return idle; });
  assert.equal(hostReads,0);
  assert.equal(cpuReads,3);
  assert.equal(payloads.length,5);
  assert.deepEqual(payloads[0],{version,resources:initial});
  assert.deepEqual(payloads[1],{version});
  assert.deepEqual(payloads[2],{version,reply:{id:job.id,ok:true},
    resources:{cpu_pct:112.35,rss_bytes:11000,uptime_s:11,cache_items:1,cache_bytes:4}});
  assert.ok(!('resources' in payloads[3]) && payloads[3].reply.body === job.body);
  assert.deepEqual(payloads[4],{version,resources:{cpu_pct:112.35,rss_bytes:27100,uptime_s:28,cache_items:1,cache_bytes:4}});
});

test('host opt-in reports only aggregate deltas, memory and identity-volume use, excluding identifying data', async () => {
  let at = 0;
  const volumes = [];
  const metrics = {
    now:() => at, home:() => home,
    readCpus:() => [
      {model:config.token,speed:100,times:{user:10+at/2,nice:5,sys:0,idle:10+at/2,irq:0}},
      {model:code,speed:200,times:{user:15,nice:at/10,sys:at/5,idle:5+at/2,irq:at/5}},
    ],
    totalRam:() => 8192, freeRam:() => 2048,
    statfs:async (path, options) => {
      volumes.push({path, options});
      return {bsize:4096n, blocks:1000n, bfree:300n, bavail:100n, label:code};
    },
  };
  const {payloads, logs} = await simulate({hostStats:true, metrics},
    () => { at = 5000; return idle; },
    () => { at = 10000; return idle; });
  const host = {cpu_pct:null, ram_total_bytes:8192, ram_used_bytes:6144, disk_total_bytes:4096000, disk_used_bytes:2867200};
  assert.deepEqual(payloads, [
    {version,resources:{...initial,host}}, {version},
    {version,resources:{...initial,cpu_pct:0,host:{...host,cpu_pct:50}}},
  ]);
  assert.deepEqual(volumes, Array(2).fill({path:dir,options:{bigint:true}}));
  assert.ok(!JSON.stringify([payloads,logs]).includes(home));
});

test('inaccessible host and runner counters never interrupt a job or leak diagnostics', async () => {
  let at = 0;
  const fail = () => { throw Error(config.token); };
  const job = put('{"shop":"test"}');
  const metrics = {
    now:() => at, home:() => home, readCpus:fail, usage:fail,
    totalRam:() => at === 10000 ? fail() : 1000, freeRam:() => 300,
    statfs:async () => fail(), rss:() => at === 20000 ? fail() : 1000,
  };
  const {payloads,logs,delays} = await simulate({hostStats:true,metrics},
    () => { at = 10000; return job; },
    () => { at = 20000; return get(job); },
    () => { at = 30000; return idle; });
  const host = {cpu_pct:null,ram_total_bytes:1000,ram_used_bytes:700,disk_total_bytes:null,disk_used_bytes:null};
  const populated = {...initial,cache_bytes:Buffer.byteLength(job.body),cache_items:1};
  assert.deepEqual(payloads[0].resources,{...initial,host});
  assert.deepEqual(payloads[1],{version,reply:{id:job.id,ok:true},resources:populated});
  assert.ok(!('resources' in payloads[2]) && payloads[2].reply.body === job.body);
  assert.deepEqual(payloads[3].resources,{...populated,host});
  assert.deepEqual(delays,[250]);
  assert.equal(logs.length,1);
});

test('counter resets and inaccessible or unrepresentable volume totals never become negative or unsafe values', async () => {
  let at = 0;
  const metrics = {
    now:() => at, home:() => home,
    usage:() => ({user:10000-at,system:0}),
    readCpus:() => [{times:{user:10000-at, nice:0, sys:0, idle:10000, irq:0}}],
    totalRam:() => 4096, freeRam:() => 100,
    statfs:async () => ({blocks:at ? 2n : 2n**60n, bfree:5n, bsize:4096n}),
  };
  const {payloads} = await simulate({hostStats:true,metrics}, () => { at = 10000; return idle; });
  for (const {resources} of payloads) {
    assert.equal(resources.cpu_pct,null);
    assert.deepEqual(resources.host,{cpu_pct:null,ram_total_bytes:4096,ram_used_bytes:3996,disk_total_bytes:null,disk_used_bytes:null});
  }
});
