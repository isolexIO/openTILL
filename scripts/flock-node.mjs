#!/usr/bin/env node
// openTILL Flock 1.2.0 · Node.js 22+ · no dependencies or inbound ports.
// Run "node flock-node.mjs enroll" once, then "node flock-node.mjs" as the same user.
// Add --node node3 (using your assigned name) to every command for a separate identity.
// The runner reports its own usage. Add --host-stats to include aggregate
// host CPU, RAM and the volume containing the private identity directory.
import {createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';
import {cpus, freemem, homedir, totalmem} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const VERSION = '1.2.0';
const API = 'https://main.opentill.io/api/flock/agent/';
const MAX_BODY = 240 * 1024;
const credential = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const identity = data => {
  const {hostname, token} = data ?? {};
  if (typeof hostname !== 'string' || !/^node(?:[2-9]|[1-9]\d{1,58})\.opentill\.io$/.test(hostname) || !credential(token)) {
    throw new Error('Invalid identity');
  }
  return {hostname, token};
};

// Only these local messages may reach the terminal. Server responses, transport
// errors and file contents can contain secrets and are never printed.
class OperatorMessage extends Error {}

async function post(fetchImpl, data, token) {
  const headers = {'Content-Type': 'application/json', Accept: 'application/json'};
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetchImpl(API + (token ? 'poll' : 'enroll'), {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.timeout(35_000), headers, body: JSON.stringify(data),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return {status: response.status};
  }
  // A JSON string inside a poll response can be escaped a second time.
  const limit = token ? MAX_BODY * 2 + 2048 : 2048;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('Response too large');
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks, bytes));
  return {status: response.status, data: JSON.parse(text)};
}

// Keys address exact bytes. Never render the JSON, load its URLs or execute it.
export function createCache(maxBytes = 32 * 1024 * 1024, maxItems = 4096) {
  const entries = new Map();
  let used = 0;
  function remove(key) {
    if (entries.has(key)) {
      used -= entries.get(key).length;
      entries.delete(key);
    }
  }
  function replyTo(job) {
    const {id, type, key, body} = job ?? {};
    if (typeof id !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) {
      throw new Error('Invalid job');
    }
    const miss = {id, ok: false};
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) return miss;
    if (type === 'get' && body === undefined && entries.has(key)) {
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return {id, ok: true, body: value.toString('utf8')};
    }
    if (type !== 'put' || typeof body !== 'string' || Buffer.byteLength(body) > Math.min(MAX_BODY, maxBytes)) return miss;
    const value = Buffer.from(body, 'utf8');
    if (value.toString('utf8') !== body || createHash('sha256').update(value).digest('hex') !== key) return miss;
    try { JSON.parse(body); } catch { return miss; }
    remove(key);
    entries.set(key, value);
    used += value.length;
    while (used > maxBytes || entries.size > maxItems) remove(entries.keys().next().value);
    return {id, ok: true};
  }
  replyTo.stats = () => ({cache_bytes: used, cache_items: entries.size});
  return replyTo;
}

const validCount = n => Number.isSafeInteger(n) && n >= 0;
const percent = (busy, total) => busy >= 0 && total > 0 && Number.isFinite(busy / total)
  ? Math.round(10_000 * busy / total) / 100 : null;

function hostTimes(read) {
  try {
    const cores = read();
    let busy = 0, idle = 0;
    for (const {times} of cores) {
      busy += times.user + times.nice + times.sys + times.irq;
      idle += times.idle;
    }
    if (cores.length && validCount(busy) && validCount(idle)) return {busy, idle, count: cores.length};
  } catch { /* CPU counters are unavailable on some hosts. */ }
}

function resourceSampler(cache, includeHost, {
  now = () => performance.now(), usage = () => process.cpuUsage(),
  rss = () => process.memoryUsage.rss(), uptime = () => process.uptime(),
  readCpus = cpus, freeRam = freemem, totalRam = totalmem, home = homedir, statfs = fs.statfs,
} = {}) {
  let previous, previousHost, nextAt = 0, diskRead;
  async function readDisk() {
    // Never hold up the tunnel on an unavailable home volume or queue
    // additional reads behind a stalled one.
    if (diskRead) return;
    let timer;
    try {
      diskRead = statfs(join(home(), '.opentill-flock'), {bigint:true})
        .finally(() => { diskRead = undefined; });
      const stats = await Promise.race([diskRead, new Promise(resolve => { timer = setTimeout(resolve, 100); })]);
      if (!stats) return;
      const {blocks, bfree, bsize} = stats;
      const total = Number(blocks * bsize), used = Number((blocks - bfree) * bsize);
      if (validCount(total) && total > 0 && validCount(used) && used <= total) return {total, used};
    } catch { /* Disk figures stay null. */ }
    finally { clearTimeout(timer); }
  }
  async function hostStats() {
    const ram = totalRam(), free = freeRam();
    if (!validCount(ram) || !ram || !validCount(free) || free > ram) return;
    const cpu = hostTimes(readCpus);
    let cpu_pct = null;
    if (cpu && previousHost?.count === cpu.count) {
      const busy = cpu.busy - previousHost.busy, idle = cpu.idle - previousHost.idle;
      if (idle >= 0) cpu_pct = percent(busy, busy + idle);
    }
    previousHost = cpu;
    const disk = await readDisk();
    return {cpu_pct, ram_total_bytes: ram, ram_used_bytes: ram - free,
      disk_total_bytes: disk?.total ?? null, disk_used_bytes: disk?.used ?? null};
  }
  return async function sample() {
    const at = now();
    if (!Number.isFinite(at) || at < nextAt) return;
    nextAt = at + 10_000;
    const rss_bytes = rss(), uptime_s = Math.floor(uptime());
    if (!validCount(rss_bytes) || !validCount(uptime_s)) return;
    let cpu_pct = null;
    try {
      const {user, system} = usage();
      const micros = user + system;
      // Process CPU is relative to one logical CPU, so it can exceed 100%.
      if (previous && validCount(micros)) cpu_pct = percent(micros - previous.micros, (at - previous.at) * 1000);
      previous = validCount(micros) ? {micros, at} : undefined;
    } catch { previous = undefined; }
    const sample = {cpu_pct, rss_bytes, uptime_s, ...cache.stats()};
    if (includeHost) {
      try {
        const host = await hostStats();
        if (host) sample.host = host;
      } catch { /* Runner stats still work if host counters are inaccessible. */ }
    }
    // Space transmissions from the end of collection, even after a slow volume read.
    nextAt = now() + 10_000;
    return sample;
  };
}

export async function runNode(config, {fetchImpl = fetch, sleep = wait, log = console.log, hostStats = false, metrics} = {}) {
  const {hostname, token} = identity(config);
  const replyTo = createCache();
  const sample = resourceSampler(replyTo, hostStats === true, metrics);
  let reply, state, failures = 0;
  function report(next, message) {
    if (state !== next) log(message);
    state = next;
  }
  for (;;) {
    // A lost response might mean the coordinator already accepted our reply.
    // Let it retry the job if needed, never replay a stale result indefinitely.
    const request = {version: VERSION, reply};
    reply = undefined;
    try { request.resources = await sample(); } catch { /* Telemetry must never interrupt a reply. */ }
    let pause = 0;
    try {
      const {status, data} = await post(fetchImpl, request, token);
      if (status === 401 || status === 403) {
        throw new OperatorMessage('Node authorization ended. Check the node in openTILL. If you generated a replacement code for this node, run node flock-node.mjs reenroll.');
      }
      if (status === 409) {
        report('paused', 'Node paused. Checking again in 30 seconds.');
        pause = 30_000;
      } else {
        if (status !== 200) throw new Error('Poll failed');
        if (data?.type === 'idle') pause = 250;
        else reply = replyTo(data);
        report('online', `Connected as ${hostname}.`);
      }
      failures = 0;
    } catch (error) {
      if (error instanceof OperatorMessage) throw error;
      report('offline', 'Flock connection interrupted. Retrying automatically.');
      pause = Math.min(60_000, 1000 * 2 ** Math.min(failures++, 6));
    }
    if (pause) await sleep(pause);
  }
}

export async function readCode(input = process.stdin) {
  const wasRaw = input.isRaw;
  if (input.isTTY) input.setRawMode(true);
  let code = '';
  try {
    for await (const chunk of input.iterator({destroyOnReturn: false})) {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') return code;
        if (char === '\b' || char === '\x7f') code = code.slice(0, -1);
        else if (/[A-Za-z0-9_-]/.test(char) && code.length < 43) code += char;
        else throw new OperatorMessage('Enter only the one-time enrollment code.');
      }
    }
    return code;
  } finally {
    if (input.isTTY) input.setRawMode(Boolean(wasRaw));
    input.pause();
  }
}

function privatePath(info, directory) {
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) return false;
  // Windows inherits ACLs from the operator's private user profile.
  return process.platform === 'win32' || (info.uid === process.getuid() && !(info.mode & 0o077));
}

function checkedProfile(value) {
  if (typeof value !== 'string' || !/^node(?:[2-9]|1[0-9]|20)$/.test(value))
    throw new OperatorMessage('Use your assigned name after --node, for example --node node3.');
  return value;
}

export function agentOptions(args) {
  const parts = [...args];
  const index = parts.indexOf('--node');
  const profile = index < 0 ? null : checkedProfile(parts.splice(index, 2)[1]);
  if (parts.length > 1 || (parts.length && !['enroll', 'reenroll', '--host-stats'].includes(parts[0]))) {
    throw new OperatorMessage('Usage: node flock-node.mjs [enroll | reenroll | --host-stats] [--node node3]. Never put the enrollment code on the command line.');
  }
  return {command: parts[0], profile};
}

export async function nodeIdentity(enroll, {home = homedir(), files = fs, fetchImpl = fetch, prompt = readCode, replace = false, profile = null} = {}) {
  if (!isAbsolute(home)) throw new OperatorMessage('Run as a user with a private home directory.');
  const expected = profile === null ? null : checkedProfile(profile) + '.opentill.io';
  const suffix = expected ? ' --node ' + profile : '';
  const root = join(home, '.opentill-flock');
  const dir = expected ? join(root, profile) : root;
  const file = join(dir, 'identity.json');
  // Validate the parent before creating a profile beneath it.
  for (const folder of expected ? [root, dir] : [root]) {
    if (enroll) await files.mkdir(folder, {mode: 0o700, recursive: true});
    const info = await files.lstat(folder).catch(() => null);
    if (!info || !privatePath(info, true)) {
      throw new OperatorMessage('Check access to ~/.opentill-flock and run node flock-node.mjs enroll' + suffix + ' as this user.');
    }
  }
  const existing = await files.lstat(file).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw new OperatorMessage('Cannot inspect the private identity file. Check the folder permissions.');
  });
  const alreadyEnrolled = 'An identity already exists. Start the existing node with node flock-node.mjs' + suffix + '. If you generated a new code for this same node, stop the agent and run node flock-node.mjs reenroll' + suffix + '.';
  if (enroll && !replace && existing) throw new OperatorMessage(alreadyEnrolled);
  if ((!enroll || replace) && !existing) throw new OperatorMessage('No identity found for this user. For a first installation run node flock-node.mjs enroll' + suffix + '.');
  async function readIdentity(stat) {
    if (stat && privatePath(stat, false) && stat.size <= 2048) {
      try {
        const config = identity(JSON.parse(await files.readFile(file, 'utf8')));
        if (!expected || config.hostname === expected) return config;
      } catch { /* Never echo private file contents. */ }
    }
    throw new OperatorMessage('Check your private identity file and permissions.');
  }
  if (!enroll) return readIdentity(existing);
  const previous = replace ? await readIdentity(existing) : null;
  const code = await prompt(previous?.hostname);
  if (!credential(code)) throw new OperatorMessage('Expected a 43-character one-time enrollment code.');
  // Reserve a private file before spending a code. Only an explicit same-node
  // replacement may atomically replace identity.json after a complete write.
  const target = replace ? join(dir, 'identity.next.json') : file;
  const handle = await files.open(target, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new OperatorMessage(replace
      ? 'A replacement is already in progress or was interrupted. Check the private identity.next.json file before retrying.' : alreadyEnrolled);
    throw new OperatorMessage('Cannot write in ~/.opentill-flock. Check folder permissions and free space. No code was submitted.');
  });
  let saved = false, closed = false;
  try {
    // The server checks the hostname before consuming the single-use code.
    const boundHost = expected || previous?.hostname;
    const result = await post(fetchImpl, boundHost ? {code, replace_hostname:boundHost} : {code});
    if (result.status === 403) throw new OperatorMessage('Enrollment failed. Check that the code is unused, less than 10 minutes old and for this node.');
    if (result.status !== 200) throw new Error();
    const config = identity(result.data);
    if (boundHost && config.hostname !== boundHost) throw new Error();
    await handle.writeFile(JSON.stringify(config) + '\n');
    await handle.sync();
    await handle.close();
    closed = true;
    if (previous) {
      const latest = await readIdentity(await files.lstat(file));
      if (latest.hostname !== previous.hostname || latest.token !== previous.token) throw new Error();
      await files.rename(target, file);
    }
    saved = true;
    return config;
  } catch (error) {
    if (error instanceof OperatorMessage) throw error;
    throw new OperatorMessage('Enrollment failed. Check the connection and enrollment status in openTILL before requesting a new code.');
  } finally {
    if (!closed) await handle.close();
    if (!saved) await files.unlink(target);
  }
}

async function main(args) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new OperatorMessage('Install Node.js 22 or later.');
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new OperatorMessage('Enable TLS certificate verification first.');
  const {command, profile} = agentOptions(args);
  if (command === 'enroll' || command === 'reenroll') {
    const config = await nodeIdentity(true, {profile, replace:command === 'reenroll', prompt: async hostname => {
      if (!hostname && profile) process.stderr.write('Enrolling ' + profile + '.opentill.io only.\n');
      if (hostname) process.stderr.write('Replacing the enrollment for ' + hostname + ' only. Stop the old agent first.\n');
      process.stderr.write('Paste the one-time enrollment code and press Enter (hidden): ');
      try { return await readCode(); } finally { process.stderr.write('\n'); }
    }});
    console.log(`Enrolled ${config.hostname}. Start with node flock-node.mjs${profile ? ' --node ' + profile : ''} as this user.`);
  } else {
    await runNode(await nodeIdentity(false, {profile}), {hostStats: command === '--host-stats'});
  }
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof OperatorMessage ? error.message : 'Unable to start Flock. Check your private identity file and environment.');
    process.exitCode = 1;
  });
}
