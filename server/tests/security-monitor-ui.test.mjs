import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SECURITY_SCAN_KINDS, latestSecurityScans, securityAutoFixState, securityCount, securityDate, securityMonitorState, securityReference, securitySourceReview, validateSecurityDashboard} from '../../src/lib/securityMonitorView.js';
import {superAdminTab} from '../../src/lib/superAdminInsights.js';

const now = Date.parse('2026-12-08T22:00:00Z');
const date = offset => new Date(now + offset).toISOString();
const snapshot = () => ({success:true, checked_at:date(0), monitor:{enabled:true, heartbeat_at:date(-15000), worker_stale:false, settings:{version:1, scan_interval_minutes:60, retention_days:30}}, summary:{open:0, critical:0, high:0, acknowledged:0, events_24h:0}, incidents:[], recent_events:[], scans:SECURITY_SCAN_KINDS.map(kind => ({id:kind, kind, status:'completed', started_at:date(-60000), finished_at:date(-30000), finding_count:0}))});

test('complete recent checks indicate running monitoring without claiming the app is secure', () => {
 const state=securityMonitorState(snapshot(),false,now);
 assert.equal(state.title,'Monitoring active');assert.match(state.detail,/not a guarantee/);
});

test('missing heartbeat and stale worker never display active monitoring', () => {
 for(const mutate of [value=>value.monitor.worker_stale=true,value=>value.monitor.heartbeat_at=null,value=>value.monitor.heartbeat_at=date(-91000)]){
  const value=snapshot();mutate(value);assert.equal(securityMonitorState(value,false,now).tone,'danger');
 }
});

test('a failed refresh takes priority over previously successful checks', () => {
 const state=securityMonitorState(snapshot(),true,now);assert.equal(state.title,'Status unavailable');assert.match(state.detail,/last received snapshot/);
});

test('worker errors and dropped events do not appear as healthy coverage', () => {
 const errored=snapshot();errored.monitor.worker_error='EVENT_FLUSH_FAILED';assert.equal(securityMonitorState(errored,false,now).title,'Monitor processing error');
 const dropped=snapshot();dropped.monitor.dropped_events=7;assert.equal(securityMonitorState(dropped,false,now).title,'Event coverage has gaps');
});

test('automatic-fix policy never defaults to enabled when configuration is absent or unsupported', () => {
 for(const policy of [undefined,{}, {enabled:true,version:1,rules:[]},{enabled:true,version:1,rules:[{id:'unknown_rule',enabled:true}]}]){
  const state=securityAutoFixState(policy);assert.equal(state.available,false);assert.equal(state.enabled,false);
 }
 const policy={enabled:true,version:2,rules:[{id:'env_file_permissions',label:'Private environment file permissions',enabled:true}]};
 assert.equal(securityAutoFixState(policy).label,'Enabled');policy.enabled=false;policy.rules[0].enabled=false;assert.equal(securityAutoFixState(policy).label,'Disabled');assert.equal(securityAutoFixState(policy).available,true,'A disabled configured policy must remain available to re-enable');
});

test('a failed automatic repair is shown for review rather than a successful fix', () => {
 const value=snapshot();value.monitor.remediation={enabled:true,version:2,rules:[{id:'env_file_permissions',label:'Private environment file permissions',enabled:true}],last_error:'HEALTH_CHECK_FAILED'};
 assert.equal(securityAutoFixState(value.monitor.remediation).label,'Review required');
 assert.equal(securityMonitorState(value,false,now).title,'Automatic fix needs review');
});

test('malformed automatic policy and action history cannot be rendered as verified configuration', () => {
 const valid=snapshot();valid.monitor.remediation={enabled:true,version:2,rules:[{id:'env_file_permissions',label:'Private environment file permissions',enabled:true}]};valid.auto_actions=[{id:1,rule:'env_file_permissions',status:'rolled_back',target:'.env',reason:'Validation failed',created_at:date(-2000)}];
 assert.equal(validateSecurityDashboard(valid),valid);
 for(const mutate of [value=>value.monitor.remediation.version=undefined,value=>value.monitor.remediation.enabled='true',value=>value.monitor.remediation.rules[0].enabled=undefined,value=>value.auto_actions[0].reason={},value=>value.auto_actions=Array(201).fill({})]){
  const value=structuredClone(valid);mutate(value);assert.throws(()=>validateSecurityDashboard(value));
 }
});

test('failed and unsupported checks are unknown coverage instead of zero vulnerabilities', () => {
 for(const status of ['failed','unsupported']){
  const value=snapshot();value.scans[0].status=status;
  assert.equal(securityMonitorState(value,false,now).title,'Scan needs attention');
 }
});

test('missing, incomplete and overdue checks cannot report complete coverage', () => {
 for(const mutate of [value=>value.scans.pop(),value=>value.scans[0].finished_at=null,value=>value.scans[0].finished_at=date(-3*3600000)]){
  const value=snapshot();mutate(value);assert.equal(securityMonitorState(value,false,now).title,'Coverage incomplete');
 }
});

test('pausing scheduled scans communicates continued application event collection', () => {
 const value=snapshot();value.monitor.enabled=false;const state=securityMonitorState(value,false,now);
 assert.equal(state.title,'Scheduled scans paused');assert.match(state.detail,/event collection continues/);
});

test('acknowledged findings remain under investigation until resolved', () => {
 const value=snapshot();value.summary.acknowledged=2;
 assert.equal(securityMonitorState(value,false,now).title,'Investigations in progress');
 value.summary.open=1;assert.equal(securityMonitorState(value,false,now).title,'Findings need review');
});

test('scan state uses the newest kind-specific result, ignoring unknown scan types', () => {
 const scans=[{kind:'dependencies',started_at:date(-100000),status:'completed'},{kind:'dependencies',started_at:date(-1000),status:'failed'},{kind:'untrusted',started_at:date(0),status:'completed'}];
 assert.equal(latestSecurityScans(scans).dependencies.status,'failed');assert.equal(latestSecurityScans(scans).untrusted,undefined);
});

test('older source scans keep unrecorded review counts unknown rather than showing zero reviews', () => {
 const value=snapshot(), source=value.scans.find(scan=>scan.kind==='source');
 assert.equal(validateSecurityDashboard(value),value);
 assert.deepEqual(securitySourceReview(source),{recorded:false,complete:false,reviewed:null,unapplied:null,total:null});
 assert.equal(securitySourceReview(value.scans[0]),null);
 source.reviewed_count=0;
 assert.deepEqual(securitySourceReview(source),{recorded:true,complete:false,reviewed:0,unapplied:null,total:null});
});

test('reviewed source matches remain distinct from active findings and automatic repairs', () => {
 const value=snapshot(), source=value.scans.find(scan=>scan.kind==='source');
 Object.assign(source,{finding_count:2,reviewed_count:95,review_invalid_count:3,review_total_count:98});
 value.summary.open=2;
 assert.equal(validateSecurityDashboard(value),value);
 assert.deepEqual(securitySourceReview(source),{recorded:true,complete:true,reviewed:95,unapplied:3,total:98});
 assert.equal(source.finding_count,2);assert.equal(value.summary.open,2);
 assert.equal(securityMonitorState(value,false,now).title,'Findings need review');
 assert.equal(securityAutoFixState(value.monitor.remediation).available,false);
});

test('unmatched source reviews do not themselves assert a vulnerability or establish complete coverage', () => {
 const value=snapshot(), source=value.scans.find(scan=>scan.kind==='source');
 Object.assign(source,{reviewed_count:0,review_invalid_count:4,review_total_count:4});
 assert.equal(securityMonitorState(value,false,now).title,'Monitoring active');
 source.status='failed';assert.equal(securityMonitorState(value,false,now).title,'Scan needs attention');
});

test('malformed review counts cannot be presented as verified source-review metadata', () => {
 for(const field of ['reviewed_count','review_invalid_count','review_total_count']){
  for(const invalid of [-1,1.5,'95',null,Infinity,Number.MAX_SAFE_INTEGER+1]){
   const value=snapshot();value.scans.find(scan=>scan.kind==='source')[field]=invalid;
   assert.throws(()=>validateSecurityDashboard(value));
  }
 }
});

test('advisory links reject scripts, credentials, deceptive domains and arbitrary destinations', () => {
 assert.equal(securityReference('https://github.com/advisories/GHSA-1234'),'https://github.com/advisories/GHSA-1234');
 for(const value of ['javascript:alert(1)','https://github.com.evil.test/advisories/x','https://user:pass@github.com/advisories/x','http://github.com/advisories/x','https://github.com/login?return_to=x','https://example.com/','https://github.com:8443/advisories/x'])assert.equal(securityReference(value),null);
});

test('invalid snapshots and malformed records are rejected instead of rendered as clear results', () => {
 const valid=snapshot();assert.equal(validateSecurityDashboard(valid),valid);
 for(const mutate of [value=>value.success=false,value=>value.checked_at='bad',value=>value.monitor.worker_stale=undefined,value=>value.monitor.settings.version=undefined,value=>value.monitor.settings.retention_days=0,value=>value.incidents=Array(201).fill({}),value=>value.incidents=[{id:'a',title:'Broken'}],value=>value.recent_events=[null]]){
  const value=snapshot();mutate(value);assert.throws(()=>validateSecurityDashboard(value));
 }
});

test('unknown counters and dates stay unknown, and Security tab preserves navigation', () => {
 assert.equal(securityCount(undefined),'—');assert.equal(securityCount(-1),'—');assert.equal(securityCount(0),'0');
 assert.equal(securityDate('not-a-date'),'Not recorded');assert.equal(superAdminTab('security'),'security');assert.equal(superAdminTab('untrusted-tab'),'dashboard');
});

test('public guide keeps operational monitoring controls private and download synchronized', () => {
 const publicGuide=readFileSync(new URL('../../public/opentill-user-guide.md',import.meta.url));
 const sourceGuide=readFileSync(new URL('../../docs/opentill-user-guide.md',import.meta.url));
 assert.deepEqual(publicGuide,sourceGuide);assert.match(sourceGuide.toString(),/Security and account access/);
 assert.doesNotMatch(sourceGuide.toString(),/ACCEPT CURRENT FILES|Super Admin → Security Monitor/);
 const manual=readFileSync(new URL('../../src/components/support/userManualSections.js',import.meta.url),'utf8');
 const publication=JSON.parse(readFileSync(new URL('../../source-publication.json',import.meta.url),'utf8'));
 assert.equal(publication.kind,'public-source-snapshot');
 assert.equal(publication.privateDocumentation.included,false);
 assert.match(manual,/PRIVATE_MANUAL_OMITTED = true/);
 assert.match(manual,/role-restricted manual/);
 assert.doesNotMatch(manual,/ACCEPT CURRENT FILES|Super Admin → Security Monitor/);
 const renderer=readFileSync(new URL('../../src/components/support/UserManual.jsx',import.meta.url),'utf8');
 assert.doesNotMatch(renderer,/from\s+['"][^'"]*userManualSections/);
});
