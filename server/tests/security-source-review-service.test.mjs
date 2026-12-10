import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DOTENV_CONFIG_PATH='__no_environment__';
process.env.MYSQL_PORT='1';
const {createSecurityMonitorService,createSecurityMonitorWorker,sourceReviewCounts}=await import('../security-monitor.js');
const {securityHash,sanitizeSecurityFinding}=await import('../security-monitor-core.js');
const {default:pool}=await import('../db.js');
test.after(()=>pool.end());

const now=()=>new Date('2026-12-08T22:00:00Z');
const user={id:'11111111-1111-4111-8111-111111111111',role:'super_admin',status:'active',profile:'{}'};
const req={user,body:{}};
const rawFingerprint=value=>securityHash('candidate:'+value);
const storedFingerprint=value=>sanitizeSecurityFinding({fingerprint:rawFingerprint(value)},'source').fingerprint;
const row=(key,extra={})=>({fingerprint:storedFingerprint(key),scan_kind:'source',status:'open',resolution_note:null,version:1,detected_run_id:'old-run',...extra});

// A small SQL store models the incident mutations while checking their scopes.
// It never connects to MySQL, reads application files, or runs external scanners.
function database({incidents=[],scans=[]}={}){
 const calls=[],records=structuredClone(incidents),scanRecords=structuredClone(scans);
 const state={enabled:true,version:1,scan_interval_minutes:60,retention_days:30,scan_requested:true,baseline_json:null,heartbeat_at:now(),audit_cursor:0};
 const db={calls,records,scanRecords,async getConnection(){return db;},async beginTransaction(){calls.push({sql:'BEGIN'});},async commit(){calls.push({sql:'COMMIT'});},async rollback(){calls.push({sql:'ROLLBACK'});},release(){},
  async query(sql,args=[]){
   calls.push({sql,args});
   if(sql.includes('GET_LOCK'))return [[{acquired:1}]];
   if(sql.includes('RELEASE_LOCK'))return [[{released:1}]];
   if(sql.includes('FROM users'))return [[user]];
   if(sql.startsWith('SELECT')&&sql.includes('FROM security_monitor_state'))return [[state]];
   if(sql.includes('AS open_count'))return [[{open_count:records.filter(item=>item.status==='open').length,critical:0,high:0,acknowledged:0}]];
   if(sql.includes('AS total FROM security_monitor_events'))return [[{total:0}]];
   if(sql.startsWith('SELECT')&&sql.includes('FROM security_monitor_scans'))return [scanRecords];
   if(sql.startsWith('SELECT * FROM security_monitor_incidents'))return [records];
   if(sql.startsWith('SELECT')&&/FROM security_monitor_(events|remediation_config|remediations)/.test(sql))return [[]];
   if(sql.startsWith('INSERT INTO security_monitor_scans')){scanRecords.push({id:args[0],kind:args[1],status:'running',started_at:args[2]});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE security_monitor_scans SET status=?')){
    const record=scanRecords.find(item=>item.id===args[5]);assert.ok(record,'scan must exist before recording results');
    Object.assign(record,{status:args[0],finished_at:args[1],finding_count:args[2],error_code:args[3],summary:args[4]});return [{affectedRows:1}];
   }
   if(sql.startsWith('INSERT INTO security_monitor_incidents')){
    const existing=records.find(item=>item.fingerprint===args[1]);
    const item={id:args[0],fingerprint:args[1],severity:args[2],category:args[3],title:args[4],description:args[5],remediation:args[6],location:args[7],line:args[8],reference:args[9],first_seen:args[10],last_seen:args[11],scan_kind:args[12],detected_run_id:args[13],evidence_key:args[14],status:'open',resolution_note:null,version:(existing?.version||0)+1};
    if(existing)Object.assign(existing,item);else records.push(item);return [{affectedRows:1}];
   }
   if(sql.startsWith('UPDATE security_monitor_incidents')){
    let matches,note;
    if(sql.includes('resolution_note=?')){
     assert.match(sql,/WHERE scan_kind='source' AND fingerprint IN \(\?,\?\) AND status<>'resolved'/,'review resolution must be source-only, fingerprint-bound and preserve prior dispositions');
     matches=item=>item.scan_kind==='source'&&[args[1],args[2]].includes(item.fingerprint);note=args[0];
    }else if(sql.includes('WHERE scan_kind=?')){
     assert.match(sql,/status<>'resolved'/,'generic reconciliation must not overwrite an existing review note');
     assert.match(sql,/detected_run_id IS NULL OR detected_run_id<>\?/,'findings from this scan must remain active');
     matches=item=>item.scan_kind===args[0]&&item.detected_run_id!==args[1];note='No longer detected by a completed scan.';
    }else if(sql.includes('WHERE fingerprint=?')){
     assert.match(sql,/status<>'resolved'/);matches=item=>item.fingerprint===args[0];note='Scanner completed successfully.';
    }else throw Error('Unexpected incident mutation');
    let changed=0;for(const item of records)if(matches(item)&&item.status!=='resolved'){item.status='resolved';item.resolution_note=note;item.version++;changed++;}
    return [{affectedRows:changed}];
   }
   if(sql.startsWith('UPDATE security_monitor_state')||sql.startsWith("UPDATE security_monitor_scans SET status='failed'"))return [{affectedRows:0}];
   throw Error('Unexpected test query: '+sql.slice(0,80));
  }
 };return db;
}

async function runSourceScan(result,options={}){
 const db=options.db||database(options),worker=createSecurityMonitorWorker({db,now,remediate:async()=>{},scanners:async({kinds})=>[kinds[0]==='source'?{kind:'source',...result}:{kind:kinds[0],status:'failed',findings:[],error_code:'TEST_UNAVAILABLE'}]});
 await worker.scan();
 assert.ok(!db.calls.some(call=>call.sql.includes("worker_error='SCAN_WORKER_FAILED'")),'test scan must reach the recording path without an unexpected store failure');
 return db;
}
const reviewUpdates=db=>db.calls.filter(call=>call.sql.startsWith('UPDATE security_monitor_incidents')&&call.sql.includes('resolution_note=?'));

test('review summary exposes only bounded counts and never arbitrary metadata or source content',()=>{
 const raw={reviewed_count:95,review_invalid_count:2,review_total_count:97,secret:'private-example',source:'const raw = privateData;',reason:'Do not expose',reviewed:[{statement:'raw code'}]};
 for(const input of [raw,JSON.stringify(raw)])assert.deepEqual(sourceReviewCounts(input),{reviewed_count:95,review_invalid_count:2,review_total_count:97});
 assert.deepEqual(raw.reviewed,[{statement:'raw code'}],'sanitization must not mutate scanner data');
});

test('review counts accept zero and the registry cap while rejecting invalid or oversized values',()=>{
 for(const field of ['reviewed_count','review_invalid_count','review_total_count']){
  for(const valid of [0,1,1000])assert.deepEqual(sourceReviewCounts({[field]:valid}),{[field]:valid});
  for(const invalid of [-1,1.5,1001,Number.MAX_SAFE_INTEGER,Infinity,NaN,'95',true,null,{},[]])assert.deepEqual(sourceReviewCounts({[field]:invalid}),{});
 }
 for(const input of [undefined,null,{},[],false,'null','{}'])assert.deepEqual(sourceReviewCounts(input),{});
});

test('malformed historical summary JSON is omitted without breaking monitoring',()=>{
 assert.deepEqual(sourceReviewCounts('{incomplete'),{});
});

test('dashboard flattens safe source counts, omits the raw summary, and preserves legacy unknown counts',async()=>{
 const scan=(id,kind,summary)=>({id,kind,status:'completed',started_at:now(),finished_at:now(),finding_count:1,error_code:null,summary});
 const db=database({scans:[scan('new','source',JSON.stringify({reviewed_count:95,review_invalid_count:0,review_total_count:95,source:'never-return-raw-source',secret:'never-return-secret'})),scan('legacy','source',{findings:95}),scan('other','dependencies',{reviewed_count:95,secret:'never-return-secret'}),scan('invalid','source','{broken')]});
 const view=await createSecurityMonitorService({db,now}).dashboard(req);
 assert.equal(view.scans[0].reviewed_count,95);assert.equal(view.scans[0].review_invalid_count,0);assert.equal(view.scans[0].review_total_count,95);assert.equal(view.scans[0].finding_count,1);
 for(const item of view.scans)assert.equal(Object.hasOwn(item,'summary'),false);
 for(const item of view.scans.slice(1))for(const key of ['reviewed_count','review_invalid_count','review_total_count'])assert.equal(Object.hasOwn(item,key),false);
 assert.doesNotMatch(JSON.stringify(view),/never-return|raw-source|"secret"/);
});

test('completed reviews resolve only matching source records with a safe rationale and keep prior review notes',async()=>{
 const current=rawFingerprint('current'),previous=rawFingerprint('previous'),unrelated=storedFingerprint('unrelated'),priorNote='Earlier independent review remains documented.';
 const db=await runSourceScan({status:'completed',findings:[],reviewed:[{fingerprint:current,previous_fingerprint:previous,reason:'Bound identifiers.\n password=private-example api_key=never-log Bearer token-example '+ 'x'.repeat(600)}],summary:{reviewed_count:1,review_invalid_count:0,review_total_count:1,source:'never-store-raw-code'}},{incidents:[row('current'),row('previous',{status:'acknowledged'}),row('unrelated'),row('already-reviewed',{status:'resolved',resolution_note:priorNote}),row('cross-kind',{fingerprint:storedFingerprint('current'),scan_kind:'dependencies'})]});
 const updates=reviewUpdates(db);assert.equal(updates.length,1);assert.deepEqual(updates[0].args.slice(1),[storedFingerprint('current'),storedFingerprint('previous')]);
 assert.notEqual(current,storedFingerprint('current'));assert.notEqual(previous,storedFingerprint('previous'));
 for(const key of ['current','previous']){const item=db.records.find(item=>item.fingerprint===storedFingerprint(key)&&item.scan_kind==='source');assert.equal(item.status,'resolved');assert.match(item.resolution_note,/^Reviewed SQL construction: Bound identifiers/);assert.ok(item.resolution_note.length<=500);assert.doesNotMatch(item.resolution_note,/private-example|never-log|token-example|\n/);}
 assert.equal(db.records.find(item=>item.fingerprint===storedFingerprint('current')&&item.scan_kind==='dependencies').status,'open');
 assert.equal(db.records.find(item=>item.fingerprint===unrelated).resolution_note,'No longer detected by a completed scan.');
 assert.equal(db.records.find(item=>item.fingerprint===storedFingerprint('already-reviewed')).resolution_note,priorNote);
 const saved=db.scanRecords.find(item=>item.kind==='source');assert.equal(saved.finding_count,0);assert.deepEqual(JSON.parse(saved.summary),{findings:0,reviewed_count:1,review_invalid_count:0,review_total_count:1});
 assert.doesNotMatch(JSON.stringify(db.calls),/private-example|never-log|token-example|never-store-raw-code/);
});

test('failed or unsupported source scans never apply reviews or reconcile earlier source findings',async()=>{
 for(const status of ['failed','unsupported']){
  const db=await runSourceScan({status,findings:[],reviewed:[{fingerprint:rawFingerprint('kept'),reason:'Would otherwise match'}],summary:{reviewed_count:1},error_code:'TEST_INCOMPLETE'},{incidents:[row('kept')]});
  assert.equal(reviewUpdates(db).length,0);assert.equal(db.records.find(item=>item.fingerprint===storedFingerprint('kept')).status,'open');
  assert.equal(db.calls.some(call=>call.sql.includes('WHERE scan_kind=?')&&call.args[0]==='source'),false);
 }
});

test('a review collision with either current or previous active fingerprint cannot resolve active findings',async()=>{
 for(const previousCollision of [false,true]){
  const activeKey='active',active=rawFingerprint(activeKey),review={fingerprint:previousCollision?rawFingerprint('new-reviewed'):active,previous_fingerprint:previousCollision?active:rawFingerprint('old-reviewed'),reason:'This must not override an active result'};
  const db=await runSourceScan({status:'completed',findings:[{fingerprint:active,severity:'medium',title:'Active source result',description:'Investigate this result',remediation:'Review input boundaries'}],reviewed:[review]},{incidents:[row(activeKey)]});
  assert.equal(reviewUpdates(db).length,0);assert.equal(db.records.find(item=>item.fingerprint===storedFingerprint(activeKey)).status,'open');
  assert.equal(db.scanRecords.find(item=>item.kind==='source').finding_count,1);
 }
});

test('invalid reviewed fingerprints never enter a resolution query and invalid old fingerprint falls back safely',async()=>{
 const good=rawFingerprint('good'),db=await runSourceScan({status:'completed',findings:[],reviewed:[null,{fingerprint:'../all',reason:'invalid'},{fingerprint:'F'.repeat(64),reason:'invalid'},{fingerprint:good,previous_fingerprint:"' OR 1=1",reason:'Validated construction'}]},{incidents:[row('good')]});
 const updates=reviewUpdates(db);assert.equal(updates.length,1);assert.deepEqual(updates[0].args.slice(1),[storedFingerprint('good'),storedFingerprint('good')]);assert.doesNotMatch(JSON.stringify(updates),/OR 1=1|\.\.\/all/);
});

test('review result processing is capped and does not turn additional unprocessed entries into reviewed dispositions',async()=>{
 const reviews=Array.from({length:1001},(_,index)=>({fingerprint:rawFingerprint('review-'+index),reason:'Bounded review fixture'}));
 const db=await runSourceScan({status:'completed',findings:[],reviewed:reviews},{incidents:[row('review-1000')]});
 assert.equal(reviewUpdates(db).length,1000);
 const last=db.records.find(item=>item.fingerprint===storedFingerprint('review-1000'));assert.equal(last.resolution_note,'No longer detected by a completed scan.');
 assert.ok(!reviewUpdates(db).some(call=>call.args.includes(last.fingerprint)));
});

test('a scanner candidate persisted by the worker is later resolved using its normalized database identity',async()=>{
 const raw=rawFingerprint('two-scan-regression');
 const db=await runSourceScan({status:'completed',findings:[{fingerprint:raw,severity:'medium',title:'Constructed SQL',description:'Candidate requires review',remediation:'Check binding'}]});
 const stored=db.records.find(item=>item.scan_kind==='source');
 assert.ok(stored);assert.equal(stored.fingerprint,securityHash('source:'+raw));assert.notEqual(stored.fingerprint,raw);assert.equal(stored.status,'open');
 await runSourceScan({status:'completed',findings:[],reviewed:[{fingerprint:raw,reason:'Parameters and identifiers independently reviewed'}]},{db});
 assert.equal(stored.status,'resolved');assert.equal(stored.resolution_note,'Reviewed SQL construction: Parameters and identifiers independently reviewed');
 const updates=reviewUpdates(db);assert.equal(updates.length,1);assert.deepEqual(updates[0].args.slice(1),[stored.fingerprint,stored.fingerprint]);
});
