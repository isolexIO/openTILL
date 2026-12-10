import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {
  assertSecurityAdminClaims,validateSecuritySettings,classifySecurityResponse,
  securitySourceHint,createSecurityEventBuffer,sanitizeSecurityFinding,
  classifySecurityAudit,eventIncident,
} from '../security-monitor-core.js';

const active=()=>({id:'security-admin',role:'super_admin',status:'active',profile:{}});
const secret='security-monitor-test-secret-not-production';
function capture(buffer,req,status){const res=new EventEmitter();res.statusCode=status;let next=0;buffer.middleware(req,res,()=>{next++;});assert.equal(next,1);res.emit('finish');return res;}

test('security dashboard requires active super admin or root outside every preview/demo alias',()=>{
  for(const role of ['super_admin','root_admin'])assert.equal(assertSecurityAdminClaims({user:{...active(),role}}).role,role);
  for(const role of ['admin','merchant_owner','merchant_admin','customer','ambassador'])assert.throws(()=>assertSecurityAdminClaims({user:{...active(),role}}),{status:403});
  assert.throws(()=>assertSecurityAdminClaims({}),{status:401});
  assert.throws(()=>assertSecurityAdminClaims({user:{...active(),status:'disabled'}}),{status:403});
  for(const position of ['request','user','profile'])for(const flag of ['is_impersonating','demo_session','demo_session_id','is_demo'])for(const value of [true,'true',1,'1','session-id']){
    const req={user:active()};(position==='request'?req:position==='user'?req.user:req.user.profile)[flag]=value;
    assert.throws(()=>assertSecurityAdminClaims(req),{status:403},position+'.'+flag);
  }
  for(const flag of ['actor','merchantPreview','merchantContext','demoSession'])assert.throws(()=>assertSecurityAdminClaims({user:active(),[flag]:{}}),{status:403});
  for(const value of [false,0,'0','false','',null,undefined])assert.doesNotThrow(()=>assertSecurityAdminClaims({user:{...active(),is_demo:value,profile:JSON.stringify({demo_session:value})},is_impersonating:value}));
  for(const profile of ['{','[]','true',[]])assert.throws(()=>assertSecurityAdminClaims({user:{...active(),profile}}),{status:403});
});

test('settings reject unreasonable schedules, retention, types and unknown fields',()=>{
  const valid={enabled:true,scan_interval_minutes:60,retention_days:30,version:1};
  assert.deepEqual(validateSecuritySettings(valid),valid);
  for(const patch of [{enabled:'true'},{scan_interval_minutes:0},{scan_interval_minutes:1441},{scan_interval_minutes:15.5},{retention_days:6},{retention_days:91},{version:0},{root:'/etc'}])assert.throws(()=>validateSecuritySettings({...valid,...patch}),{status:400});
});

test('HTTP classification records rule names without request data or URL parameters',()=>{
  const sensitive='never-record-this-password';
  const req={originalUrl:'/api/wallet/verify?token='+sensitive,headers:{authorization:'Bearer '+sensitive},body:{password:sensitive,pin:'123456'},ip:'192.0.2.10'};
  assert.deepEqual(classifySecurityResponse(req,401),{kind:'authentication_failed',severity:'info',route:'/api/authentication',status:401});
  assert.equal(classifySecurityResponse(req,400).kind,'authentication_failed');
  assert.equal(classifySecurityResponse({...req,originalUrl:'/api/wallet/verify/'},400).kind,'authentication_failed');
  assert.equal(classifySecurityResponse({...req,originalUrl:'/api/wallet/challenge'},400),null);
  assert.equal(classifySecurityResponse({...req,originalUrl:'/api/auth/profile'},400),null);
  assert.equal(classifySecurityResponse({originalUrl:'/api/functions/merchant-private-id?key='+sensitive},403).kind,'access_denied');
  assert.equal(classifySecurityResponse({originalUrl:'/%2eenv?password='+sensitive},404).kind,'sensitive_path_probe');
  assert.equal(classifySecurityResponse({originalUrl:'/api/functions/anything'},429).kind,'rate_limited');
  assert.equal(classifySecurityResponse(req,200),null);
  assert.equal(classifySecurityResponse({originalUrl:'/api/functions/anything'},500).kind,'server_error');
  assert.ok(!JSON.stringify(classifySecurityResponse(req,401)).includes(sensitive));
});

test('source hints use the configured Express address and ignore spoofed forwarding headers',()=>{
  const a=securitySourceHint({ip:'192.0.2.10',headers:{'x-forwarded-for':'203.0.113.200'}},secret);
  assert.match(a,/^[a-f0-9]{64}$/);
  assert.equal(a,securitySourceHint({ip:'::ffff:192.0.2.10'},secret));
  assert.notEqual(a,securitySourceHint({ip:'192.0.2.11'},secret));
  assert.notEqual(a,securitySourceHint({ip:'192.0.2.10'},secret+'rotated'));
  assert.equal(securitySourceHint({ip:'not-an-ip'},secret),securitySourceHint({ip:'invalid'},secret));
});

test('event buffering aggregates repeated failures and remains bounded under distributed traffic',()=>{
  const buffer=createSecurityEventBuffer({secret:()=>secret,now:()=>180000,capacity:2});
  const req={originalUrl:'/api/wallet/verify?token=not-stored',body:{signature:'private'},ip:'192.0.2.10'};
  capture(buffer,req,401);capture(buffer,req,401);
  capture(buffer,{...req,ip:'192.0.2.11'},403);
  capture(buffer,{...req,ip:'192.0.2.12'},401);
  const batch=buffer.drain();assert.equal(batch.events.length,2);assert.equal(batch.events[0].count,2);assert.equal(batch.dropped,1);
  assert.equal(buffer.size(),0);assert.ok(!JSON.stringify(batch).includes('not-stored'));assert.ok(!JSON.stringify(batch).includes('private'));assert.ok(!JSON.stringify(batch).includes('192.0.2.10'));
  buffer.restore(batch);capture(buffer,req,401);const restored=buffer.drain();assert.equal(restored.events[0].count,3);assert.equal(restored.dropped,1);
});

test('missing hash secret and buffer restore overflow report lost coverage without breaking requests',()=>{
  const unavailable=createSecurityEventBuffer({secret:()=>undefined});capture(unavailable,{originalUrl:'/api/wallet/verify',ip:'192.0.2.1'},401);
  assert.equal(unavailable.drain().dropped,1);
  const buffer=createSecurityEventBuffer({secret:()=>secret,capacity:1,now:()=>180000});capture(buffer,{originalUrl:'/api/wallet/verify',ip:'192.0.2.1'},401);const batch=buffer.drain();
  capture(buffer,{originalUrl:'/api/wallet/verify',ip:'192.0.2.2'},401);buffer.restore(batch);assert.equal(buffer.size(),1);assert.equal(buffer.drain().dropped,1);
});

test('findings constrain paths, references, severity and sensitive text',()=>{
  const finding=sanitizeSecurityFinding({title:'password=hidden\nreview',severity:'urgent',location:'../../.env',reference:'https://github.com/advisories/GHSA-test?token=secret',description:'Bearer private-token',line:Infinity},'source');
  assert.equal(finding.severity,'medium');assert.equal(finding.location,null);assert.equal(finding.reference,null);assert.equal(finding.line,null);
  assert.ok(!JSON.stringify(finding).includes('hidden'));assert.ok(!JSON.stringify(finding).includes('private-token'));
  assert.throws(()=>sanitizeSecurityFinding({},'remote-command'));
});

test('audit classification is allowlisted and cannot recursively ingest monitor changes',()=>{
  assert.equal(classifySecurityAudit('paypal.reader.credentials.saved').severity,'info');
  assert.equal(classifySecurityAudit('vault.settings.update').kind,'sensitive_configuration_change');
  assert.equal(classifySecurityAudit('signup_bonus.vault_authorization_signed').kind,'sensitive_configuration_change');
  for(const action of ['security.monitor.settings.updated','unknown','paypal.payment.verified','tax.w9.download','merchant_settings_update'])assert.equal(classifySecurityAudit(action),null);
});

test('single denials are observations and bursts become review findings without claiming compromise',()=>{
  assert.equal(eventIncident({kind:'access_denied',count:1}),null);
  assert.equal(eventIncident({kind:'authentication_failed',count:9}),null);
  const incident=eventIncident({kind:'authentication_failed',count:10,source_hash:'source',route:'/api/authentication'});
  assert.equal(incident.severity,'high');assert.match(incident.description,/legitimate retry failures/);assert.equal(incident.scan_kind,null);
  assert.equal(eventIncident({kind:'sensitive_configuration_change',count:1000}),null);
});
