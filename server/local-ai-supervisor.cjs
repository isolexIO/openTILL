'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const {spawn} = require('node:child_process');

const LOCAL_AI = Object.freeze({
  binary: '/home/.local/opt/opentill-ollama/bin/ollama',
  lock: '/home/.local/opt/opentill-ollama/supervisor.lock',
  models: '/home/.local/share/opentill-ollama/models',
  probeTimeoutMs: 3000, pollMs: 10000, graceMs: 2500,
  retryInitialMs: 5000, retryMaxMs: 60000,
});

// Only a refused TCP connection proves this endpoint is absent. A slow/busy
// service, malformed reply or HTTP error must never cause a competing launch.
function probeLocalAI({timeoutMs = LOCAL_AI.probeTimeoutMs} = {}) {
  return new Promise(resolve => {
    let settled = false;
    const finish = state => { if (!settled) { settled = true; clearTimeout(timer); resolve(state); } };
    const req = http.get({hostname:'127.0.0.1', port:11434, path:'/api/version', agent:false}, res => {
      let bytes = 0, body = '';
      res.on('data', chunk => { bytes += chunk.length; if (bytes > 4096) { finish('occupied'); res.destroy(); } else body += chunk; });
      res.on('error', () => finish('occupied'));
      res.on('end', () => {
        try { finish(res.statusCode === 200 && typeof JSON.parse(body).version === 'string' ? 'healthy' : 'occupied'); }
        catch { finish('occupied'); }
      });
    });
    const timer = setTimeout(() => { finish('unknown'); req.destroy(); }, timeoutMs);
    req.on('error', error => finish(error.code === 'ECONNREFUSED' ? 'absent' : 'unknown'));
  });
}

function localAIEnvironment(env = process.env, home = os.homedir()) {
  const safe = {};
  for (const key of ['PATH','LANG','LC_ALL','TMPDIR','LD_LIBRARY_PATH','LD_PRELOAD','TZ']) if (typeof env[key] === 'string') safe[key] = env[key];
  return {...safe, HOME:home, OLLAMA_HOST:'127.0.0.1:11434', OLLAMA_MODELS:LOCAL_AI.models,
    OLLAMA_NUM_PARALLEL:'1', OLLAMA_MAX_LOADED_MODELS:'1', OLLAMA_MAX_QUEUE:'2',
    OLLAMA_CONTEXT_LENGTH:'4096', OLLAMA_NO_CLOUD:'1', OLLAMA_KEEP_ALIVE:'5m'};
}

async function processIdentity(pid) {
  if (!Number.isInteger(pid) || pid < 2) return null;
  try {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8');
    const columns = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
    return {pid, ppid:Number(columns[1]), start:columns[19]};
  } catch { return null; }
}

// /proc task children gives this owned process's descendants without scanning
// or matching unrelated processes by name. Start ticks protect against PID reuse.
async function snapshotOwnedTree(pid, expectedStart, {filesystem = fs, identity = processIdentity} = {}) {
  const root = await identity(pid);
  if (!root || (expectedStart && root.start !== expectedStart)) return [];
  const found = [root], seen = new Set([pid]);
  for (let i = 0; i < found.length && found.length < 128; i++) {
    const parent = found[i];
    let tasks;
    try { tasks = await filesystem.readdir(`/proc/${parent.pid}/task`); } catch { continue; }
    // Go may spawn a runner from any OS thread, so the main task alone is not
    // sufficient. Bound enumeration and deduplicate children across tasks.
    for (const task of tasks.filter(value => /^\d+$/.test(value)).slice(0,512)) {
      let children;
      try { children = await filesystem.readFile(`/proc/${parent.pid}/task/${task}/children`, 'utf8'); } catch { continue; }
      for (const token of children.trim().split(/\s+/)) {
        const childPID = Number(token);
        if (!childPID || seen.has(childPID) || found.length >= 128) continue;
        const child = await identity(childPID);
        if (child?.ppid === parent.pid) { seen.add(childPID); found.push(child); }
      }
    }
  }
  return found;
}

async function signalOwnedIdentity(identity, signal) {
  const current = await processIdentity(identity.pid);
  if (!current || current.start !== identity.start) return false;
  try { process.kill(identity.pid, signal); return true; } catch { return false; }
}

function createLocalAISupervisor(options = {}) {
  const deps = options.dependencies || {};
  const probe = deps.probe || probeLocalAI;
  const spawnChild = deps.spawn || spawn;
  const snapshot = deps.snapshot || snapshotOwnedTree;
  const signalIdentity = deps.signalIdentity || signalOwnedIdentity;
  const now = deps.now || Date.now;
  const setTimer = deps.setTimer || setTimeout;
  const clearTimer = deps.clearTimer || clearTimeout;
  const sleep = deps.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const logger = options.logger || console;
  const environment = localAIEnvironment(options.env, options.home);
  let active = false, stopped = false, timer, child, rootStart, inFlight, stopPromise;
  let failures = 0, notBefore = 0, startedAt = 0, adopted = false, cleanup = Promise.resolve();
  const owned = new Map();
  const log = (event, extra = {}) => {
    // Intentionally never log model output, arbitrary errors or the environment.
    try { logger.info?.('[local-ai]', {event,...extra}); } catch {}
  };
  function schedule(ms) {
    if (!active || stopped) return;
    if (timer) clearTimer(timer);
    timer = setTimer(() => { timer = undefined; void check(); }, ms);
    timer?.unref?.();
  }
  async function collect(target) {
    if (!target?.pid || target.exitCode != null || target.signalCode != null) return;
    const entries = await snapshot(target.pid, rootStart);
    if (child !== target || target.exitCode != null || target.signalCode != null) return;
    if (!rootStart && entries[0]?.pid === target.pid) rootStart = entries[0].start;
    for (const entry of entries) owned.set(entry.pid, entry);
  }
  async function cleanDescendants(entries, rootPID) {
    const descendants = entries.filter(entry => entry.pid !== rootPID).reverse();
    for (const entry of descendants) await signalIdentity(entry, 'SIGTERM');
    if (descendants.length) {
      await sleep(LOCAL_AI.graceMs);
      for (const entry of descendants) await signalIdentity(entry, 'SIGKILL');
    }
  }
  function launch() {
    if (stopped || child) return;
    let target;
    try {
      // flock owns the same mutex as the old Python launcher. --no-fork keeps
      // the tracked PID through nice's exec into Ollama, and releases on exit.
      target = spawnChild('/usr/bin/flock', ['--nonblock','--no-fork','--conflict-exit-code','75',LOCAL_AI.lock,
        '/usr/bin/nice','-n','10',LOCAL_AI.binary,'serve'],
      {env:environment, detached:false, stdio:['ignore','ignore','ignore']});
    } catch { deferRestart('spawn_failed'); return; }
    child = target; rootStart = undefined; owned.clear(); adopted = false; startedAt = now();
    log('child_started');
    let finished = false;
    const finish = (code, signal, spawnError = false) => {
      if (finished) return; finished = true;
      if (child === target) child = undefined;
      const entries = [...owned.values()]; owned.clear(); rootStart = undefined;
      log(spawnError ? 'spawn_failed' : code === 75 ? 'startup_mutex_busy' : 'child_exited', {
        exit_code:Number.isInteger(code) ? code : null,
        signal:typeof signal === 'string' && /^SIG[A-Z0-9]+$/.test(signal) ? signal : null,
      });
      cleanup = cleanDescendants(entries, target.pid).catch(() => log('child_cleanup_failed'));
      if (!stopped) deferRestart(code === 75 ? 'startup_mutex_busy' : 'child_exited');
    };
    target.once('error', () => finish(null, null, true));
    target.once('exit', (code, signal) => finish(code, signal));
  }
  function deferRestart(reason) {
    const delay = Math.min(LOCAL_AI.retryInitialMs * 2 ** Math.min(failures++, 4), LOCAL_AI.retryMaxMs);
    notBefore = now() + delay;
    log('retry_scheduled', {reason, delay_ms:delay});
    schedule(delay);
  }
  async function performCheck() {
    await cleanup;
    if (stopped) return;
    if (child) {
      await collect(child);
      // Never restart an owned daemon because an active inference is slow.
      if (now() - startedAt >= 60000) failures = 0;
      schedule(LOCAL_AI.pollMs); return;
    }
    const state = await probe({timeoutMs:LOCAL_AI.probeTimeoutMs});
    if (stopped) return;
    if (state === 'healthy') {
      if (!adopted) log('existing_service_adopted');
      adopted = true; failures = 0;
    } else if (state === 'absent') {
      adopted = false;
      if (now() >= notBefore) { launch(); if (child) await collect(child); }
    } else log('endpoint_busy_or_unreachable');
    schedule(Math.max(LOCAL_AI.pollMs, notBefore - now()));
  }
  async function check() {
    if (!active || stopped) return;
    if (inFlight) return inFlight;
    inFlight = performCheck().catch(() => { log('supervisor_check_failed'); schedule(LOCAL_AI.pollMs); });
    try { await inFlight; } finally { inFlight = undefined; }
  }
  async function teardown() {
    if (inFlight) await inFlight;
    const target = child;
    if (target) {
      await collect(target);
      const entries = [...owned.values()];
      // ChildProcess.kill targets only our still-tracked direct child. Cached
      // descendant identities are independently checked before each signal.
      try { target.kill('SIGTERM'); } catch {}
      for (const entry of entries.filter(item => item.pid !== target.pid).reverse()) await signalIdentity(entry, 'SIGTERM');
      await sleep(LOCAL_AI.graceMs);
      if (target.exitCode == null && target.signalCode == null) { try { target.kill('SIGKILL'); } catch {} }
      for (const entry of entries.filter(item => item.pid !== target.pid).reverse()) await signalIdentity(entry, 'SIGKILL');
    }
    await cleanup;
    log('supervisor_stopped');
  }
  const api = {
    start() { if (!stopped && !active) { active = true; schedule(0); } return api; },
    stop() {
      if (stopPromise) return stopPromise;
      stopped = true; active = false;
      if (timer) clearTimer(timer);
      stopPromise = teardown(); return stopPromise;
    },
    check,
    status() { return {active:active && !stopped, owned:Boolean(child), adopted, retry_at:notBefore || null}; },
  };
  return api;
}

module.exports = {createLocalAISupervisor, localAIEnvironment, probeLocalAI, snapshotOwnedTree, signalOwnedIdentity, LOCAL_AI};
