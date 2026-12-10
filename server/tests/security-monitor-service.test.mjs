import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DOTENV_CONFIG_PATH='__no_environment__';
process.env.MYSQL_PORT='1';
const {createSecurityMonitorService,createSecurityMonitorWorker}=await import('../security-monitor.js');
const {default:pool}=await import('../db.js');
test.after(()=>pool.end());
const user={id:'11111111-1111-4111-8111-111111111111',role:'super_admin',status:'active',profile:'{}'};
const now=()=>new Date('2026-12-08T18:00:00Z');
function database(options={}){
  const calls=[],state={version:1,enabled:true,scan_interval_minutes:60,retention_days:30,scan_requested:true,next_scan_at:null,baseline_json:null,heartbeat_at:null,audit_cursor:0,...options.state};
  const db={calls,state,async query(sql,args=[]){calls.push({sql,args});
    if(sql.includes('GET_LOCK'))return [[{acquired:options.lock===false?0:1}]];
    if(sql.includes('FROM users'))return [[options.user===undefined?user:options.user].filter(Boolean)];
    if(sql.startsWith('SELECT')&&sql.includes('FROM security_monitor_state'))return [[state]];
    if(sql.startsWith('SELECT id,version FROM security_monitor_incidents'))return [[{id:args[0],version:1}]];
    if(sql.includes('AS open_count'))return [[{open_count:0,critical:0,high:0,acknowledged:0}]];
    if(sql.includes('AS total FROM security_monitor_events'))return [[{total:0}]];
    return [[]];
  },async getConnection(){return db;},async beginTransaction(){calls.push({sql:'BEGIN'});},async commit(){calls.push({sql:'COMMIT'});},async rollback(){calls.push({sql:'ROLLBACK'});},release(){calls.push({sql:'RELEASE'});}};
  return db;
}
const req=(body={},extra={})=>({user:{...user},body,...extra});
test('dashboard denies unauthenticated, ordinary admin, merchant and impersonated sessions before reading private data',async()=>{
  for(const request of [req({}, {user:null}),req({}, {user:{...user,role:'admin'}}),req({}, {user:{...user,role:'merchant_owner'}}),req({}, {actor:{id:user.id}}),req({}, {user:{...user,is_demo:true}})]){
    const db=database();await assert.rejects(createSecurityMonitorService({db,now}).dashboard(request),e=>[401,403].includes(e.status));assert.equal(db.calls.length,0);
  }
});
test('fresh account revocation and role changes deny a previously valid Super Admin',async()=>{
  for(const current of [null,{...user,status:'disabled'},{...user,role:'admin'},{...user,profile:'{"demo_session":true}'}]){
    const db=database({user:current});await assert.rejects(createSecurityMonitorService({db,now}).dashboard(req()),e=>e.status===403);assert.equal(db.calls.length,1);
  }
});
test('dashboard reports absent heartbeat and baseline honestly and has no raw source identifiers',async()=>{
  const view=await createSecurityMonitorService({db:database(),now}).dashboard(req());
  assert.equal(view.monitor.worker_stale,true);assert.equal(view.monitor.baseline.file_count,0);assert.equal(view.monitor.capabilities.host_auth_logs,false);assert.equal(view.monitor.capabilities.automatic_blocking,false);assert.equal(view.summary.open,0);assert.equal('baseline_json' in view.monitor,false);
});
test('dashboard validates filters before querying monitor data',async()=>{
  for(const body of [{limit:10001},{severity:"high' OR 1=1"},{status:'deleted'},{query:'private'}]){const db=database();await assert.rejects(createSecurityMonitorService({db}).dashboard(req(body)),e=>e.status===400);assert.equal(db.calls.length,1);}
});
test('settings require a locked fresh role, bounded values and optimistic version',async()=>{
  const db=database();await createSecurityMonitorService({db,now}).settings(req({enabled:false,scan_interval_minutes:120,retention_days:30,version:1}));
  assert(db.calls.some(c=>c.sql.includes('FROM users')&&c.sql.endsWith('FOR UPDATE')));assert(db.calls.some(c=>c.sql.includes('INSERT INTO security_monitor_actions')));
  const stale=database();await assert.rejects(createSecurityMonitorService({db:stale}).settings(req({enabled:true,scan_interval_minutes:60,retention_days:30,version:2})),e=>e.status===409);assert(!stale.calls.some(c=>c.sql.startsWith('UPDATE')));
});
test('manual scan requests are throttled and recorded without executing scanners in the request',async()=>{
  const db=database({state:{last_requested_at:now()}});await assert.rejects(createSecurityMonitorService({db,now}).requestScan(req()),e=>e.status===429);assert(!db.calls.some(c=>c.sql.startsWith('UPDATE')));
  const valid=database();assert.deepEqual(await createSecurityMonitorService({db:valid,now}).requestScan(req()),{success:true,queued:true});assert(valid.calls.some(c=>c.sql.includes('scan_requested=TRUE')));
});
test('finding review protects concurrent changes and removes obvious pasted credentials',async()=>{
  const db=database(),service=createSecurityMonitorService({db});const body={id:'22222222-2222-4222-8222-222222222222',status:'acknowledged',version:1,note:'Investigated; password=do-not-store-this'};
  await service.setIncident(req(body));assert(!JSON.stringify(db.calls).includes('do-not-store-this'));assert(db.calls.some(c=>c.sql.includes('INSERT INTO security_monitor_actions')));
  await assert.rejects(service.setIncident(req({...body,version:2})),e=>e.status===409);
});
test('baseline acceptance requires explicit confirmation and the exclusive scan lock',async()=>{
  const db=database({lock:false});let captures=0;const service=createSecurityMonitorService({db,capture:async()=>{captures++;return {};}});
  await assert.rejects(service.baseline(req({confirmation:'yes'})),e=>e.status===400);
  await assert.rejects(service.baseline(req({confirmation:'ACCEPT CURRENT FILES'})),e=>e.status===409);assert.equal(captures,0);
});
test('a failed scan preserves old findings while completed scans reconcile only their own kind',async()=>{
  const db=database(),worker=createSecurityMonitorWorker({db,now,scanners:async({kinds})=>[{kind:kinds[0],status:kinds[0]==='dependencies'?'failed':'completed',error_code:'OFFLINE',findings:[]} ]});
  await worker.scan();const resolved=db.calls.filter(c=>c.sql.includes('WHERE scan_kind=?'));
  assert.deepEqual(resolved.map(c=>c.args[0]),['source','configuration']);assert(db.calls.some(c=>c.sql.includes('UPDATE security_monitor_scans SET status=?')&&c.args[0]==='failed'));
  assert(db.calls.some(c=>c.sql.includes('UPDATE security_monitor_scans SET status=?')&&c.args[0]==='unsupported'));
});
test('duplicate worker cannot run a scan or reset findings without acquiring the DB lock',async()=>{
  const db=database({lock:false});let scans=0;await createSecurityMonitorWorker({db,scanners:async()=>{scans++;return [];}}).scan();assert.equal(scans,0);assert(!db.calls.some(c=>/^(?:UPDATE|INSERT)/.test(c.sql)));
});
test('worker stop aborts the active child scanner and records an interrupted scan',async()=>{
  const db=database();let entered;const started=new Promise(resolve=>entered=resolve);
  const worker=createSecurityMonitorWorker({db,now,scanners:async({signal})=>{entered();await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));return [];}});
  const running=worker.scan();await started;await worker.stop();await running;assert(db.calls.some(c=>c.sql.includes("error_code='WORKER_STOPPED'")));
});
