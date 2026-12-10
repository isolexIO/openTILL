import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DOTENV_CONFIG_PATH='__no_environment__';
process.env.MYSQL_PORT='1';
const {createSecurityMonitorService}=await import('../security-monitor.js');
const {createSecurityMonitorRouter}=await import('../security-monitor-routes.js');
const {default:pool}=await import('../db.js');
test.after(()=>pool.end());

const user={id:'11111111-1111-4111-8111-111111111111',role:'super_admin',status:'active',profile:'{}'};
const request=(body={enabled:false,version:7},extra={})=>({user:{...user},body,...extra});
function database({currentUser=user,policy={enabled:true,version:7},auditError=false}={}){
 const calls=[],actions=[];let committed=policy?{...policy}:null,working=null,savedActions=0;
 const db={calls,actions,get policy(){return committed;},async getConnection(){return db;},
  async beginTransaction(){calls.push({sql:'BEGIN'});working=committed?{...committed}:null;savedActions=actions.length;},
  async commit(){calls.push({sql:'COMMIT'});committed=working;working=null;},
  async rollback(){calls.push({sql:'ROLLBACK'});working=null;actions.splice(savedActions);},
  release(){calls.push({sql:'RELEASE'});},
  async query(sql,args=[]){
   calls.push({sql,args});
   if(sql.includes('FROM users'))return [[currentUser].filter(Boolean)];
   if(sql.startsWith('SELECT version FROM security_monitor_remediation_config'))return [[working].filter(Boolean)];
   if(sql.startsWith('UPDATE security_monitor_remediation_config')){working.enabled=args[0];working.version++;return [{affectedRows:1}];}
   if(sql.startsWith('INSERT INTO security_monitor_actions')){if(auditError)throw Object.assign(Error('Audit unavailable'),{code:'AUDIT_UNAVAILABLE'});actions.push(args);return [{affectedRows:1}];}
   throw Error('Unexpected test query');
  },
 };return db;
}

test('fresh Super Admin and root can change only the reviewed auto-fix policy with a locked version and audit',async()=>{
 for(const role of ['super_admin','root_admin']){
  const actor={...user,role},db=database({currentUser:actor});
  assert.deepEqual(await createSecurityMonitorService({db}).remediationSettings(request(undefined,{user:actor})),{success:true});
  assert.equal(db.policy.enabled,false);assert.equal(db.policy.version,8);
  assert.ok(db.calls.some(item=>item.sql.includes('FROM users')&&item.sql.endsWith('FOR UPDATE')));
  assert.ok(db.calls.some(item=>item.sql.includes('FROM security_monitor_remediation_config')&&item.sql.endsWith('FOR UPDATE')));
  assert.equal(db.actions.length,1);assert.equal(db.actions[0][0],actor.id);assert.equal(db.actions[0][1],'auto_remediation.settings.updated');
  assert.deepEqual(JSON.parse(db.actions[0][3]),{enabled:false,rule:'env_file_permissions'});
  assert.equal(db.calls.filter(item=>item.sql.startsWith('UPDATE')).length,1,'Policy save must not trigger repairs, grants or arbitrary changes');
 }
});

test('auto-fix policy denies unauthenticated, ordinary roles, preview and demo before any policy mutation',async()=>{
 for(const req of [request(undefined,{user:null}),...['admin','merchant_owner','ambassador','customer'].map(role=>request(undefined,{user:{...user,role}})),request(undefined,{actor:{id:user.id}}),request(undefined,{merchantPreview:true}),request(undefined,{user:{...user,is_demo:true}})]){
  const db=database();await assert.rejects(createSecurityMonitorService({db}).remediationSettings(req),error=>[401,403].includes(error.status));
  assert.equal(db.calls.some(item=>item.sql.startsWith('UPDATE')),false);assert.equal(db.actions.length,0);assert.equal(db.policy.enabled,true);
 }
});

test('database role revocation, suspension and newly set demo flag defeat stale privileged claims',async()=>{
 for(const currentUser of [null,{...user,status:'disabled'},{...user,role:'admin'},{...user,role:'root_admin'},{...user,profile:'{"demo_session":true}'}]){
  const db=database({currentUser});await assert.rejects(createSecurityMonitorService({db}).remediationSettings(request()),error=>error.status===403);
  assert.equal(db.calls.some(item=>item.sql.startsWith('UPDATE')),false);assert.equal(db.policy.version,7);
 }
});

test('policy rejects stale versions and missing initialization without overwriting configuration',async()=>{
 for(const [db,body,status] of [[database(),{enabled:false,version:6},409],[database({policy:null}),{enabled:false,version:7},503]]){
  await assert.rejects(createSecurityMonitorService({db}).remediationSettings(request(body)),error=>error.status===status);
  assert.equal(db.calls.some(item=>item.sql.startsWith('UPDATE')),false);assert.equal(db.actions.length,0);
 }
});

test('policy payload cannot select paths, rules, commands, nonboolean state or invalid versions',async()=>{
 for(const body of [{enabled:'true',version:7},{enabled:true,version:0},{enabled:true,version:7.5},{enabled:true,version:'7'},{enabled:true,version:7,target:'/etc/passwd'},{enabled:true,version:7,rule:'upgrade_all'},{enabled:true,version:7,command:'npm audit fix'},[]]){
  const db=database();await assert.rejects(createSecurityMonitorService({db}).remediationSettings(request(body)),error=>error.status===400);
  assert.equal(db.calls.length,0);assert.equal(db.policy.enabled,true);
 }
});

test('a failed audit rolls back the policy change and version increment',async()=>{
 const db=database({auditError:true});await assert.rejects(createSecurityMonitorService({db}).remediationSettings(request()));
 assert.deepEqual(db.policy,{enabled:true,version:7});assert.equal(db.actions.length,0);assert.ok(db.calls.some(item=>item.sql==='ROLLBACK'));assert.ok(db.calls.some(item=>item.sql==='RELEASE'));
});

async function routeRequest(router,{actor=null,body={enabled:false,version:7},method='POST',ip='127.0.0.1'}={}){
 return new Promise(resolve=>{
  const result={status:200,headers:{}};
  const req={method,url:'/api/functions/saveSecurityAutoRemediationSettings',originalUrl:'/api/functions/saveSecurityAutoRemediationSettings',headers:{},body,user:actor,ip};
  const res={status(code){result.status=code;return res;},set(name,value){result.headers[name.toLowerCase()]=value;return res;},setHeader(name,value){result.headers[name.toLowerCase()]=value;},json(value){result.body=value;resolve(result);}};
  router.handle(req,res,error=>{result.error=error;result.status=error?.status||404;resolve(result);});
 });
}

test('remediation route requires authentication and uses the protected service with no-store',async()=>{
 let calls=0;const router=createSecurityMonitorRouter({async remediationSettings(req){calls++;assert.equal(req.body.version,7);return {success:true};}});
 const anonymous=await routeRequest(router);assert.equal(anonymous.status,401);assert.equal(calls,0);
 const authenticated=await routeRequest(router,{actor:user});assert.equal(authenticated.status,200);assert.equal(authenticated.headers['cache-control'],'no-store');assert.deepEqual(authenticated.body,{success:true});assert.equal(calls,1);
 const get=await routeRequest(router,{actor:user,method:'GET'});assert.equal(get.status,404);assert.equal(calls,1);
});

test('remediation route propagates fresh-role and version denials without updating policy',async()=>{
 for(const [actor,body,status] of [[{...user,role:'admin'},{enabled:false,version:7},403],[user,{enabled:false,version:6},409]]){
  const db=database(),router=createSecurityMonitorRouter(createSecurityMonitorService({db}));
  const response=await routeRequest(router,{actor,body});assert.equal(response.status,status);assert.equal(response.headers['cache-control'],'no-store');assert.equal(db.policy.enabled,true);
 }
});

test('remediation route limits repeated policy changes per source',async()=>{
 let calls=0;const router=createSecurityMonitorRouter({async remediationSettings(){calls++;return{success:true};}});
 for(let index=0;index<10;index++)assert.equal((await routeRequest(router,{actor:user})).status,200);
 assert.equal((await routeRequest(router,{actor:user})).status,429);assert.equal(calls,10);
});
