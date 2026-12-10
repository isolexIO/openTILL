import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import supervisorModule from '../local-ai-supervisor.cjs';

const {createLocalAISupervisor,localAIEnvironment,signalOwnedIdentity,snapshotOwnedTree,LOCAL_AI} = supervisorModule;
function fixture({states = ['absent'], probe, spawnFailure, sleep} = {}) {
  let clock = 0, serial = 1000;
  const launches = [], logs = [], timers = [], signals = [], snapshots = [];
  const deps = {
    now:() => clock,
    probe:probe || (async () => states.shift() || 'absent'),
    setTimer:(fn,delay) => { const timer = {fn,delay,cleared:false,unref(){}}; timers.push(timer); return timer; },
    clearTimer:timer => { timer.cleared = true; },
    sleep:sleep || (async () => {}),
    spawn:(binary,args,options) => {
      if (spawnFailure) throw Error('SECRET=' + spawnFailure);
      const child = new EventEmitter();
      Object.assign(child,{pid:serial++,exitCode:null,signalCode:null,kills:[],kill(signal){
        this.kills.push(signal); this.signalCode = signal; this.emit('exit',null,signal); return true;
      }});
      launches.push({binary,args,options,child}); return child;
    },
    snapshot:async (pid,start) => { snapshots.push({pid,start}); return [{pid,ppid:42,start:'10'},{pid:pid+100,ppid:pid,start:'11'}]; },
    signalIdentity:async (identity,signal) => { signals.push({identity,signal}); return true; },
  };
  const supervisor = createLocalAISupervisor({env:{PATH:'/safe/bin',OPENAI_API_KEY:'do-not-copy',DATABASE_URL:'do-not-copy'},home:'/home/test',logger:{info:(...args)=>logs.push(args)},dependencies:deps});
  supervisor.start();
  return {supervisor,launches,logs,timers,signals,snapshots,states,setClock:value=>{clock=value;}};
}

test('adopts an existing healthy service without taking process ownership or stopping it', async () => {
  const f = fixture({states:['healthy']}); await f.supervisor.check();
  assert.equal(f.supervisor.status().adopted,true); assert.equal(f.launches.length,0);
  await f.supervisor.stop(); assert.equal(f.signals.length,0); assert.equal(f.supervisor.status().active,false);
});

test('timeouts, unexpected replies and busy endpoints never launch a competing daemon', async () => {
  const f = fixture({states:['unknown','occupied','healthy']});
  for (let i=0;i<3;i++) await f.supervisor.check();
  assert.equal(f.launches.length,0); await f.supervisor.stop();
});

test('definite absence starts one tracked non-detached child under the shared lifetime flock', async () => {
  const f = fixture(); await f.supervisor.check();
  const call = f.launches[0]; assert.equal(call.binary,'/usr/bin/flock');
  assert.deepEqual(call.args,['--nonblock','--no-fork','--conflict-exit-code','75',LOCAL_AI.lock,'/usr/bin/nice','-n','10',LOCAL_AI.binary,'serve']);
  assert.equal(call.options.detached,false); assert.equal(call.options.shell,undefined);
  assert.deepEqual(call.options.stdio,['ignore','ignore','ignore']);
  assert.equal(call.options.env.OLLAMA_MODELS,LOCAL_AI.models); assert.equal(call.options.env.HOME,'/home/test');
  assert.equal(call.options.env.OLLAMA_CONTEXT_LENGTH,'4096'); assert.equal(call.options.env.OLLAMA_NUM_PARALLEL,'1');
  assert.equal(call.options.env.OPENAI_API_KEY,undefined); assert.equal(call.options.env.DATABASE_URL,undefined);
  assert.equal(f.supervisor.status().owned,true); await f.supervisor.stop();
});

test('concurrent startup checks share one probe and cannot launch duplicate children', async () => {
  let resolveProbe, calls=0;
  const f = fixture({probe:() => { calls++; return new Promise(resolve=>{resolveProbe=resolve;}); }});
  const first=f.supervisor.check(),second=f.supervisor.check();
  await new Promise(resolve=>setImmediate(resolve)); resolveProbe('absent');
  await Promise.all([first,second]); assert.equal(calls,1); assert.equal(f.launches.length,1);
  await f.supervisor.stop();
});

test('mutex contention backs off and adopts the other healthy process instead of terminating it', async () => {
  const f = fixture({states:['absent','healthy']}); await f.supervisor.check();
  f.launches[0].child.exitCode=75; f.launches[0].child.emit('exit',75,null);
  await f.supervisor.check(); assert.equal(f.supervisor.status().adopted,true);
  assert.equal(f.launches.length,1); assert.deepEqual(f.launches[0].child.kills,[]);
  assert.ok(f.logs.some(entry=>entry[1].event==='startup_mutex_busy')); await f.supervisor.stop();
});

test('a running owned model is left alone during inference; no health timeout triggers restart', async () => {
  let probes=0; const f=fixture({probe:async()=>{probes++;return'absent';}});
  await f.supervisor.check(); await f.supervisor.check(); await f.supervisor.check();
  assert.equal(probes,1); assert.equal(f.launches.length,1); assert.deepEqual(f.launches[0].child.kills,[]);
  await f.supervisor.stop();
});

test('unexpected exit cleans known descendants and enforces capped exponential restart backoff', async () => {
  const f=fixture(); await f.supervisor.check();
  const delays=[];
  for(let i=0;i<7;i++) {
    const child=f.launches.at(-1).child; child.exitCode=1; child.emit('exit',1,null);
    const retry=f.supervisor.status().retry_at;
    delays.push(f.logs.filter(entry=>entry[1].event==='retry_scheduled').at(-1)[1].delay_ms);
    await f.supervisor.check(); assert.equal(f.launches.length,i+1);
    f.setClock(retry); await f.supervisor.check(); assert.equal(f.launches.length,i+2);
  }
  assert.deepEqual(delays,[5000,10000,20000,40000,60000,60000,60000]);
  assert.ok(f.signals.every(call=>call.identity.ppid>=1000));
  await f.supervisor.stop();
});

test('graceful application teardown terminates only its owned child and captured descendants', async () => {
  const f=fixture(); await f.supervisor.check();
  const first=f.supervisor.stop(),second=f.supervisor.stop(); assert.equal(first,second); await first;
  assert.deepEqual(f.launches[0].child.kills,['SIGTERM']);
  assert.ok(f.signals.every(call=>call.identity.pid===1100 && call.identity.start==='11'));
  assert.ok(f.signals.some(call=>call.signal==='SIGTERM')); assert.ok(f.signals.some(call=>call.signal==='SIGKILL'));
  await f.supervisor.check(); assert.equal(f.launches.length,1);
});

test('shutdown while the initial bounded probe is pending cannot launch later', async () => {
  let resolveProbe; const f=fixture({probe:()=>new Promise(resolve=>{resolveProbe=resolve;})});
  const check=f.supervisor.check(); await new Promise(resolve=>setImmediate(resolve));
  const stopped=f.supervisor.stop(); resolveProbe('absent'); await Promise.all([check,stopped]);
  assert.equal(f.launches.length,0); assert.equal(f.signals.length,0);
});

test('spawn failures are logged only as safe lifecycle categories', async () => {
  const f=fixture({spawnFailure:'super-secret-value'}); await f.supervisor.check();
  assert.ok(JSON.stringify(f.logs).includes('spawn_failed'));
  assert.equal(JSON.stringify(f.logs).includes('super-secret-value'),false);
  await f.supervisor.stop();
});

test('child exit signals are bounded and environment does not inherit application credentials', async () => {
  const f=fixture(); await f.supervisor.check(); f.launches[0].child.emit('exit',null,'unsafe secret');
  assert.equal(JSON.stringify(f.logs).includes('unsafe secret'),false); await f.supervisor.stop();
  const env=localAIEnvironment({PATH:'/bin',LANG:'en_US.UTF-8',TOKEN:'secret',HOME:'/incorrect',OLLAMA_HOST:'0.0.0.0:11434',LD_PRELOAD:'/runtime/instrument.so',TZ:'America/New_York'},'/actual');
  assert.equal(env.HOME,'/actual'); assert.equal(env.OLLAMA_HOST,'127.0.0.1:11434'); assert.equal(env.TOKEN,undefined);
  assert.equal(env.LD_PRELOAD,'/runtime/instrument.so'); assert.equal(env.TZ,'America/New_York');
});

test('PID start-time mismatch never signals a process', async () => {
  assert.equal(await signalOwnedIdentity({pid:process.pid,start:'not-the-start-time'},'SIGTERM'),false);
  assert.equal(await signalOwnedIdentity({pid:-1,start:'none'},'SIGTERM'),false);
});

test('descendant discovery includes runners spawned by other Go threads and verifies parent identity', async () => {
  const identities = new Map([[100,{pid:100,ppid:1,start:'10'}],[200,{pid:200,ppid:100,start:'20'}],[300,{pid:300,ppid:999,start:'30'}]]);
  const filesystem = {
    readdir:async path => path==='/proc/100/task' ? ['100','101','102'] : ['200'],
    readFile:async path => path==='/proc/100/task/101/children' ? '200 300' : path==='/proc/100/task/102/children' ? '200' : '',
  };
  const options={filesystem,identity:async pid=>identities.get(pid)};
  assert.deepEqual((await snapshotOwnedTree(100,'10',options)).map(item=>item.pid),[100,200]);
  assert.deepEqual(await snapshotOwnedTree(100,'stale',options),[]);
  assert.ok(LOCAL_AI.graceMs<=3000);
});
