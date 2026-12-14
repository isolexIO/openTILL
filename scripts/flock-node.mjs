#!/usr/bin/env node
// openTILL Flock 1.0.0 · Node.js 22+ · no dependencies or inbound ports.
// Run "node flock-node.mjs enroll" once, then "node flock-node.mjs" as the same user.
import {createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const VERSION = '1.0.0';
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
  return function replyTo(job) {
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
  };
}

export async function runNode(config, {fetchImpl = fetch, sleep = wait, log = console.log} = {}) {
  const {hostname, token} = identity(config);
  const replyTo = createCache();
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
    let pause = 0;
    try {
      const {status, data} = await post(fetchImpl, request, token);
      if (status === 401 || status === 403) {
        throw new OperatorMessage('Node authorization ended. Check the node in openTILL. If revoked, remove the old identity.json and enroll with a new code.');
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

export async function nodeIdentity(enroll, {home = homedir(), files = fs, fetchImpl = fetch, prompt = readCode} = {}) {
  if (!isAbsolute(home)) throw new OperatorMessage('Run as a user with a private home directory.');
  const dir = join(home, '.opentill-flock');
  const file = join(dir, 'identity.json');
  if (enroll) await files.mkdir(dir, {mode: 0o700, recursive: true});
  const info = await files.lstat(dir).catch(() => null);
  if (!info || !privatePath(info, true)) {
    throw new OperatorMessage('Check access to ~/.opentill-flock and run node flock-node.mjs enroll as this user.');
  }
  if (!enroll) {
    const stat = await files.lstat(file).catch(() => null);
    if (!stat || !privatePath(stat, false) || stat.size > 2048) {
      throw new OperatorMessage('Check your private identity file or run node flock-node.mjs enroll.');
    }
    return identity(JSON.parse(await files.readFile(file, 'utf8')));
  }
  const code = await prompt();
  if (!credential(code)) throw new OperatorMessage('Expected a 43-character one-time enrollment code.');
  // Reserve the path before consuming a one-time code. Never replace a node's identity.
  const handle = await files.open(file, 'wx', 0o600).catch(() => {
    throw new OperatorMessage('Cannot create ~/.opentill-flock/identity.json. Check permissions or start the existing node.');
  });
  let saved = false;
  try {
    const result = await post(fetchImpl, {code});
    const config = identity(result.data);
    await handle.writeFile(JSON.stringify(config) + '\n');
    await handle.sync();
    saved = true;
    return config;
  } catch {
    throw new OperatorMessage('Enrollment failed. Check the connection and enrollment status in openTILL before requesting a new code.');
  } finally {
    await handle.close();
    if (!saved) await files.unlink(file);
  }
}

async function main(args) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new OperatorMessage('Install Node.js 22 or later.');
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new OperatorMessage('Enable TLS certificate verification first.');
  if (args.length > 1 || (args.length && args[0] !== 'enroll')) {
    throw new OperatorMessage('Usage: node flock-node.mjs [enroll]. Never put the enrollment code on the command line.');
  }
  if (args[0] === 'enroll') {
    const config = await nodeIdentity(true, {prompt: async () => {
      process.stderr.write('Paste the one-time enrollment code and press Enter (hidden): ');
      try { return await readCode(); } finally { process.stderr.write('\n'); }
    }});
    console.log(`Enrolled ${config.hostname}. Start with node flock-node.mjs as this user.`);
  } else {
    await runNode(await nodeIdentity(false));
  }
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof OperatorMessage ? error.message : 'Unable to start Flock. Check your private identity file and environment.');
    process.exitCode = 1;
  });
}
