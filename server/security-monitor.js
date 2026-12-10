import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pool from './db.js';
import {fail,parse,transaction} from './workflow-store.js';
import {assertSecurityAdminClaims,validateSecuritySettings,SECURITY_SEVERITIES,SECURITY_STATUSES,SECURITY_KINDS,securityHash,safeSecurityText,sanitizeSecurityFinding,classifySecurityAudit,eventIncident,createSecurityEventBuffer} from './security-monitor-core.js';
import {runSecurityScans,captureSecurityIntegrity,compareSecurityIntegrity} from './security-scanners.js';
import {initializeSecurityAutoRemediation,runSecurityAutoRemediation} from './security-auto-remediation.js';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const scanLock='opentill.security.scan.v1',tickLock='opentill.security.tick.v1';
export const securityEventBuffer=createSecurityEventBuffer();
const strict=(body,keys)=>{if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!keys.includes(key)))throw fail(400,'Invalid security monitoring request');};
const timestamp=value=>value?new Date(value).toISOString():null;
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function freshAdmin(req,db=pool,lock=false){
  const claimed=assertSecurityAdminClaims(req);
  const [[user]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=? LIMIT 1'+(lock?' FOR UPDATE':''),[claimed.id]);
  if(!user||user.role!==claimed.role)throw fail(403,'Your permissions changed. Sign in again');
  assertSecurityAdminClaims({...req,user});return user;
}
async function monitorAction(db,user,action,target,detail={}){
  await db.query('INSERT INTO security_monitor_actions(actor_id,action,target_id,details) VALUES(?,?,?,?)',[user?.id||null,action,target||null,JSON.stringify(detail)]);
}
export async function initializeSecurityMonitor(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_state (
    id TINYINT UNSIGNED PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT TRUE,
    scan_interval_minutes INT UNSIGNED NOT NULL DEFAULT 60,retention_days INT UNSIGNED NOT NULL DEFAULT 30,
    version INT UNSIGNED NOT NULL DEFAULT 1,heartbeat_at DATETIME(3) NULL,last_event_flush_at DATETIME(3) NULL,
    next_scan_at DATETIME(3) NULL,scan_requested BOOLEAN NOT NULL DEFAULT FALSE,last_requested_at DATETIME(3) NULL,
    audit_cursor BIGINT UNSIGNED NOT NULL DEFAULT 0,dropped_events BIGINT UNSIGNED NOT NULL DEFAULT 0,
    worker_error VARCHAR(80) NULL,baseline_json MEDIUMTEXT NULL,baseline_created_at DATETIME(3) NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_events (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,dedupe_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    bucket DATETIME NOT NULL,kind VARCHAR(60) NOT NULL,severity VARCHAR(12) NOT NULL,route VARCHAR(100) NOT NULL,
    status SMALLINT UNSIGNED NOT NULL,source_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_count INT UNSIGNED NOT NULL DEFAULT 1,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_seen TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),INDEX idx_security_event_bucket(bucket)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_incidents (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    severity VARCHAR(12) NOT NULL,category VARCHAR(60) NOT NULL,title VARCHAR(200) NOT NULL,
    description TEXT NOT NULL,remediation TEXT NOT NULL,location VARCHAR(255) NULL,line INT UNSIGNED NULL,reference VARCHAR(500) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open',version INT UNSIGNED NOT NULL DEFAULT 1,
    first_seen DATETIME(3) NOT NULL,last_seen DATETIME(3) NOT NULL,occurrences INT UNSIGNED NOT NULL DEFAULT 1,
    scan_kind VARCHAR(30) NULL,detected_run_id CHAR(36) NULL,evidence_key VARCHAR(128) NULL,
    resolution_note VARCHAR(500) NULL,INDEX idx_security_incident_status(status,severity,last_seen)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_scans (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,kind VARCHAR(30) NOT NULL,status VARCHAR(20) NOT NULL,
    started_at DATETIME(3) NOT NULL,finished_at DATETIME(3) NULL,finding_count INT UNSIGNED NOT NULL DEFAULT 0,
    summary JSON NULL,error_code VARCHAR(80) NULL,INDEX idx_security_scan_started(started_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_actions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,actor_id CHAR(36) NULL,action VARCHAR(60) NOT NULL,
    target_id VARCHAR(100) NULL,details JSON NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_security_action_created(created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query('INSERT IGNORE INTO security_monitor_state(id,audit_cursor) SELECT 1,COALESCE(MAX(id),0) FROM audit_logs');
  await initializeSecurityAutoRemediation(db);
}
async function saveIncident(db,finding,{runId=null,evidenceKey=null,now=new Date()}={}){
  // All text is produced by a fixed rule or sanitized scanner result, never raw request/log content.
  await db.query(`INSERT INTO security_monitor_incidents
    (id,fingerprint,severity,category,title,description,remediation,location,line,reference,first_seen,last_seen,scan_kind,detected_run_id,evidence_key)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE
    occurrences=LEAST(1000000000,occurrences+IF(evidence_key IS NULL OR evidence_key<>VALUES(evidence_key),1,0)),
    version=version+IF(evidence_key IS NULL OR evidence_key<>VALUES(evidence_key),1,0),
    status=IF((status='resolved' OR FIELD(VALUES(severity),'critical','high','medium','low','info')<FIELD(severity,'critical','high','medium','low','info')) AND (evidence_key IS NULL OR evidence_key<>VALUES(evidence_key)),'open',status),
    resolution_note=IF(status='open',NULL,resolution_note),severity=VALUES(severity),title=VALUES(title),description=VALUES(description),remediation=VALUES(remediation),location=VALUES(location),line=VALUES(line),reference=VALUES(reference),
    last_seen=VALUES(last_seen),detected_run_id=VALUES(detected_run_id),evidence_key=VALUES(evidence_key)`,
    [crypto.randomUUID(),finding.fingerprint,finding.severity,finding.category,finding.title,finding.description,finding.remediation,finding.location||null,finding.line||null,finding.reference||null,now,now,finding.scan_kind||null,runId,evidenceKey]);
}
async function insertEvents(db,events){
  for(let i=0;i<events.length;i+=100){const batch=events.slice(i,i+100);if(!batch.length)continue;
    await db.query(`INSERT INTO security_monitor_events(dedupe_key,bucket,kind,severity,route,status,source_hash,event_count) VALUES ${batch.map(()=>'(?,?,?,?,?,?,?,?)').join(',')}
      ON DUPLICATE KEY UPDATE event_count=LEAST(1000000,event_count+VALUES(event_count)),last_seen=CURRENT_TIMESTAMP(3)`,batch.flatMap(e=>[e.key,e.bucket,e.kind,e.severity,e.route,e.status,e.source_hash,e.count]));
  }
}
function incidentView(row){return {id:row.id,severity:row.severity,category:row.category,title:row.title,description:row.description,remediation:row.remediation,location:row.location,line:row.line,reference:row.reference,status:row.status,first_seen:timestamp(row.first_seen),last_seen:timestamp(row.last_seen),occurrences:Number(row.occurrences),version:Number(row.version),resolution_note:row.resolution_note};}
export function createSecurityMonitorService({db=pool,root=appRoot,capture=captureSecurityIntegrity,now=()=>new Date()}={}){
  return {
    async dashboard(req){
      await freshAdmin(req,db);strict(req.body,['status','severity','limit']);
      const status=req.body.status||'open',severity=req.body.severity||'all',limit=req.body.limit??100;
      if(![...SECURITY_STATUSES,'all'].includes(status)||![...SECURITY_SEVERITIES,'all'].includes(severity)||!Number.isInteger(limit)||limit<1||limit>200)throw fail(400,'Invalid security dashboard filter');
      const [[state]]=await db.query('SELECT * FROM security_monitor_state WHERE id=1');if(!state)throw fail(503,'Security monitor is not initialized');
      const where=[],values=[];if(status!=='all'){where.push('status=?');values.push(status);}if(severity!=='all'){where.push('severity=?');values.push(severity);}values.push(limit);
      const [incidents]=await db.query(`SELECT * FROM security_monitor_incidents ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY FIELD(severity,'critical','high','medium','low','info'),last_seen DESC LIMIT ?`,values);
      const [[summary]]=await db.query("SELECT COALESCE(SUM(status='open'),0) AS open_count,COALESCE(SUM(status='open' AND severity='critical'),0) AS critical,COALESCE(SUM(status='open' AND severity='high'),0) AS high,COALESCE(SUM(status='acknowledged'),0) AS acknowledged FROM security_monitor_incidents");
      const [[events]]=await db.query('SELECT COALESCE(SUM(event_count),0) AS total FROM security_monitor_events WHERE bucket>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY)');
      const [scans]=await db.query('SELECT id,kind,status,started_at,finished_at,finding_count,error_code,summary FROM security_monitor_scans ORDER BY started_at DESC LIMIT 24');
      const [recent]=await db.query('SELECT kind,severity,route,status,event_count,source_hash,last_seen FROM security_monitor_events ORDER BY id DESC LIMIT 50');
      const [[repair]]=await db.query('SELECT enabled,version,last_run_at,last_error FROM security_monitor_remediation_config WHERE id=1');
      const [autoActions]=await db.query('SELECT id,rule,target,status,original_mode,new_mode,reason,created_at FROM security_monitor_remediations ORDER BY created_at DESC LIMIT 30');
      let baselineCount=0;try{baselineCount=Object.keys(JSON.parse(state.baseline_json||'{}')).length;}catch{}
      return {success:true,checked_at:now().toISOString(),monitor:{enabled:!!state.enabled,heartbeat_at:timestamp(state.heartbeat_at),last_event_flush_at:timestamp(state.last_event_flush_at),worker_stale:!state.heartbeat_at||now()-new Date(state.heartbeat_at)>90000,worker_error:state.worker_error,queued_scan:!!state.scan_requested,next_scan_at:timestamp(state.next_scan_at),dropped_events:Number(state.dropped_events),settings:{version:Number(state.version),scan_interval_minutes:Number(state.scan_interval_minutes),retention_days:Number(state.retention_days)},capabilities:{http_events:true,dependency_scan:true,source_scan:true,integrity:true,host_auth_logs:false,automatic_blocking:false},baseline:{created_at:timestamp(state.baseline_created_at),file_count:baselineCount},remediation:repair?{enabled:!!repair.enabled,version:Number(repair.version),last_run_at:timestamp(repair.last_run_at),last_error:repair.last_error,rules:[{id:'env_file_permissions',label:'Private environment file permissions',enabled:!!repair.enabled}]}:null},summary:{open:Number(summary.open_count),critical:Number(summary.critical),high:Number(summary.high),acknowledged:Number(summary.acknowledged),events_24h:Number(events.total)},incidents:incidents.map(incidentView),scans:scans.map(({summary,...s})=>({...s,started_at:timestamp(s.started_at),finished_at:timestamp(s.finished_at),finding_count:Number(s.finding_count),...(s.kind==='source'?sourceReviewCounts(summary):{})})),auto_actions:autoActions.map(item=>({...item,created_at:timestamp(item.created_at),original_mode:item.original_mode==null?null:Number(item.original_mode).toString(8).padStart(3,'0'),new_mode:item.new_mode==null?null:Number(item.new_mode).toString(8).padStart(3,'0')})),recent_events:recent.map(e=>({kind:e.kind,severity:e.severity,route:e.route,status:e.status,count:Number(e.event_count),source_hint:'source-'+e.source_hash.slice(0,12),created_at:timestamp(e.last_seen)}))};
    },
    async requestScan(req){
      strict(req.body,[]);await transaction(db,async conn=>{const user=await freshAdmin(req,conn,true);const [[state]]=await conn.query('SELECT last_requested_at,scan_requested FROM security_monitor_state WHERE id=1 FOR UPDATE');
        if(state.last_requested_at&&now()-new Date(state.last_requested_at)<60000)throw fail(429,'A scan was recently requested. Wait one minute before requesting another');
        await conn.query('UPDATE security_monitor_state SET scan_requested=TRUE,last_requested_at=? WHERE id=1',[now()]);await monitorAction(conn,user,'scan.requested',null);
      });return {success:true,queued:true};
    },
    async setIncident(req){
      strict(req.body,['id','version','status','note']);const b=req.body;
      if(!idPattern.test(b.id||'')||!SECURITY_STATUSES.includes(b.status)||!Number.isInteger(b.version)||b.version<1||typeof b.note!=='string'||b.note.trim().length<3||b.note.length>500)throw fail(400,'Select a finding and enter a short review note (3–500 characters)');
      await transaction(db,async conn=>{const user=await freshAdmin(req,conn,true);const [[record]]=await conn.query('SELECT id,version FROM security_monitor_incidents WHERE id=? FOR UPDATE',[b.id]);
        if(!record)throw fail(404,'Security finding not found');if(Number(record.version)!==b.version)throw fail(409,'This finding changed. Refresh before continuing');
        const note=safeSecurityText(b.note,500);await conn.query('UPDATE security_monitor_incidents SET status=?,resolution_note=?,version=version+1 WHERE id=?',[b.status,note,b.id]);await monitorAction(conn,user,'incident.'+b.status,b.id,{note});
      });return {success:true};
    },
    async settings(req){
      const b=validateSecuritySettings(req.body);await transaction(db,async conn=>{const user=await freshAdmin(req,conn,true);const [[state]]=await conn.query('SELECT * FROM security_monitor_state WHERE id=1 FOR UPDATE');
        if(Number(state.version)!==b.version)throw fail(409,'Monitoring settings changed. Refresh before saving');
        await conn.query('UPDATE security_monitor_state SET enabled=?,scan_interval_minutes=?,retention_days=?,version=version+1,next_scan_at=? WHERE id=1',[b.enabled,b.scan_interval_minutes,b.retention_days,now()]);
        await monitorAction(conn,user,'settings.updated',null,{enabled:b.enabled,scan_interval_minutes:b.scan_interval_minutes,retention_days:b.retention_days});
      });return {success:true};
    },
    async baseline(req){
      strict(req.body,['confirmation']);if(req.body.confirmation!=='ACCEPT CURRENT FILES')throw fail(400,'Confirm the reviewed files before accepting a baseline');
      await freshAdmin(req,db);return acceptBaseline({db,root,capture,now,req});
    },
    async remediationSettings(req){
      strict(req.body,['enabled','version']);const b=req.body;if(typeof b.enabled!=='boolean'||!Number.isInteger(b.version)||b.version<1)throw fail(400,'Choose a valid automatic repair policy');
      await transaction(db,async conn=>{const user=await freshAdmin(req,conn,true);const [[setting]]=await conn.query('SELECT version FROM security_monitor_remediation_config WHERE id=1 FOR UPDATE');
        if(!setting)throw fail(503,'Automatic repair policy is not initialized');if(Number(setting.version)!==b.version)throw fail(409,'Automatic repair settings changed. Refresh before saving');
        await conn.query('UPDATE security_monitor_remediation_config SET enabled=?,version=version+1 WHERE id=1',[b.enabled]);await monitorAction(conn,user,'auto_remediation.settings.updated',null,{enabled:b.enabled,rule:'env_file_permissions'});
      });return {success:true};
    },
  };
}
async function acceptBaseline({db,root,capture,now,req,initial=false}){
  const conn=await db.getConnection();let locked=false;
  try{const [[lock]]=await conn.query('SELECT GET_LOCK(?,0) AS acquired',[scanLock]);if(Number(lock.acquired)!==1)throw fail(409,'A security scan is running. Wait for it to finish before accepting a baseline');locked=true;
    const files=await capture(root);if(!files||Object.keys(files).length<10||Object.keys(files).length>10000||Object.values(files).some(hash=>!/^[a-f0-9]{64}$/.test(hash)))throw fail(503,'A complete file baseline could not be captured');
    await conn.beginTransaction();const user=initial?null:await freshAdmin(req,conn,true);const [[state]]=await conn.query('SELECT baseline_json FROM security_monitor_state WHERE id=1 FOR UPDATE');
    if(initial&&state.baseline_json){await conn.rollback();return {success:true,already_initialized:true};}
    await conn.query('UPDATE security_monitor_state SET baseline_json=?,baseline_created_at=?,scan_requested=TRUE WHERE id=1',[JSON.stringify(files),now()]);
    await monitorAction(conn,user,initial?'baseline.initial_deployment':'baseline.accepted',null,{file_count:Object.keys(files).length});await conn.commit();return {success:true,file_count:Object.keys(files).length};
  }catch(e){try{await conn.rollback();}catch{}throw e;}finally{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',[scanLock]).catch(()=>{});conn.release();}
}
// Only the verified deployment installer calls this; there is no unauthenticated route.
export const initializeSecurityBaseline=({db=pool,root=appRoot,capture=captureSecurityIntegrity,now=()=>new Date()}={})=>acceptBaseline({db,root,capture,now,initial:true});

export function createSecurityMonitorWorker({db=pool,root=appRoot,buffer=securityEventBuffer,scanners=runSecurityScans,capture=captureSecurityIntegrity,compare=compareSecurityIntegrity,remediate=runSecurityAutoRemediation,now=()=>new Date()}={}){
  let stopped=false,ticking=false,scanning=false,timer=null,scanPromise=null,tickPromise=null,scanController=null;
  async function recordScan(kind,result,runId){
    const completed=result?.status==='completed'&&Array.isArray(result.findings)&&result.findings.length<=2000;
    const findings=Array.isArray(result?.findings)?result.findings.slice(0,2000).map(item=>sanitizeSecurityFinding(item,kind)):[];
    await transaction(db,async conn=>{
      for(const finding of findings)await saveIncident(conn,finding,{runId,evidenceKey:runId,now:now()});
      if(completed&&kind==='source'&&Array.isArray(result.reviewed)){
        const active=new Set(findings.map(f=>f.fingerprint));
        for(const review of result.reviewed.slice(0,1000)){
          if(typeof review?.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(review.fingerprint))continue;
          const previous=typeof review.previous_fingerprint==='string'&&/^[a-f0-9]{64}$/.test(review.previous_fingerprint)?review.previous_fingerprint:review.fingerprint;
          const fingerprint=securityHash('source:'+review.fingerprint),previousFingerprint=securityHash('source:'+previous);
          if(active.has(fingerprint)||active.has(previousFingerprint))continue;
          await conn.query("UPDATE security_monitor_incidents SET status='resolved',resolution_note=?,version=version+1 WHERE scan_kind='source' AND fingerprint IN (?,?) AND status<>'resolved'",['Reviewed SQL construction: '+safeSecurityText(review.reason,450),fingerprint,previousFingerprint]);
        }
      }
      if(completed)await conn.query("UPDATE security_monitor_incidents SET status='resolved',resolution_note='No longer detected by a completed scan.',version=version+1 WHERE scan_kind=? AND status<>'resolved' AND (detected_run_id IS NULL OR detected_run_id<>?)",[kind,runId]);
      const error=completed?null:/^[A-Z0-9_]{1,80}$/.test(result?.error_code||'')?result.error_code:'SCAN_INCOMPLETE';
      await conn.query('UPDATE security_monitor_scans SET status=?,finished_at=?,finding_count=?,error_code=?,summary=? WHERE id=?',[completed?'completed':result?.status==='unsupported'?'unsupported':'failed',now(),findings.length,error,JSON.stringify({findings:findings.length,...(kind==='source'?sourceReviewCounts(result?.summary):{})}),runId]);
      if(!completed)await saveIncident(conn,{fingerprint:securityHash('scan_failure:'+kind),severity:'medium',category:'monitor_health',title:kind+' scan needs attention',description:'The latest scan did not complete. Earlier findings remain open; incomplete coverage is not a clean result.',remediation:'Review the scanner status and requirements, then request a fresh scan.',scan_kind:null},{evidenceKey:runId,now:now()});
      else await conn.query("UPDATE security_monitor_incidents SET status='resolved',resolution_note='Scanner completed successfully.',version=version+1 WHERE fingerprint=? AND status<>'resolved'",[securityHash('scan_failure:'+kind)]);
    });
  }
  async function scan(){
    if(stopped||scanning)return;scanning=true;scanController=new AbortController();let conn,locked=false,activeRunId=null;
    try{conn=await db.getConnection();const [[lock]]=await conn.query('SELECT GET_LOCK(?,0) AS acquired',[scanLock]);if(Number(lock.acquired)!==1)return;locked=true;
      const [[state]]=await conn.query('SELECT * FROM security_monitor_state WHERE id=1');if(!state.scan_requested&&(!state.enabled||state.next_scan_at&&now()<new Date(state.next_scan_at)))return;
      await conn.query('UPDATE security_monitor_state SET scan_requested=FALSE,next_scan_at=? WHERE id=1',[new Date(now().getTime()+Number(state.scan_interval_minutes)*60000)]);
      await conn.query("UPDATE security_monitor_scans SET status='failed',finished_at=?,error_code='WORKER_RESTARTED' WHERE status='running'",[now()]);
      for(const kind of SECURITY_KINDS){if(stopped)break;const id=crypto.randomUUID();activeRunId=id;await conn.query("INSERT INTO security_monitor_scans(id,kind,status,started_at) VALUES(?,?,'running',?)",[id,kind,now()]);let result;
        try{if(kind==='integrity'){
          if(!state.baseline_json)result={status:'unsupported',findings:[],error_code:'BASELINE_REQUIRED'};
          else{const current=await capture(root,{signal:scanController.signal});result={status:'completed',findings:compare(JSON.parse(state.baseline_json),current)};}
        }else{if(kind==='configuration')await remediate({db,root,signal:scanController.signal});result=(await scanners({root,kinds:[kind],signal:scanController.signal})).find(item=>item.kind===kind);}
        }catch{result={status:'failed',findings:[],error_code:'SCANNER_UNAVAILABLE'};}
        if(!stopped)await recordScan(kind,result,id);
        else await conn.query("UPDATE security_monitor_scans SET status='failed',finished_at=?,error_code='WORKER_STOPPED' WHERE id=?",[now(),id]);
        activeRunId=null;
      }
    }catch{if(activeRunId)await db.query("UPDATE security_monitor_scans SET status='failed',finished_at=?,error_code='SCAN_WORKER_FAILED' WHERE id=?",[now(),activeRunId]).catch(()=>{});if(!stopped)await db.query("UPDATE security_monitor_state SET worker_error='SCAN_WORKER_FAILED' WHERE id=1").catch(()=>{});}
    finally{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',[scanLock]).catch(()=>{});conn?.release();scanning=false;scanController=null;}
  }
  async function tick(){
    if(stopped||ticking)return;ticking=true;let conn,locked=false,batch;
    try{conn=await db.getConnection();const [[lock]]=await conn.query('SELECT GET_LOCK(?,0) AS acquired',[tickLock]);if(Number(lock.acquired)!==1)return;locked=true;
      batch=buffer.drain();await conn.beginTransaction();const [[state]]=await conn.query('SELECT * FROM security_monitor_state WHERE id=1 FOR UPDATE');
      await insertEvents(conn,batch.events);
      const [audits]=await conn.query('SELECT id,action,created_at FROM audit_logs WHERE id>? ORDER BY id LIMIT 500',[state.audit_cursor]);
      const changes=audits.flatMap(a=>{const event=classifySecurityAudit(a.action);return event?[{...event,key:securityHash('audit:'+a.id),bucket:new Date(a.created_at),source_hash:securityHash('audited-system-change'),count:1}]:[];});await insertEvents(conn,changes);
      const cursor=audits.length?audits[audits.length-1].id:state.audit_cursor;
      await conn.query('UPDATE security_monitor_state SET heartbeat_at=?,last_event_flush_at=?,audit_cursor=?,dropped_events=dropped_events+?,worker_error=NULL WHERE id=1',[now(),now(),cursor,batch.dropped]);
      if(batch.dropped)await saveIncident(conn,{fingerprint:securityHash('event_buffer_dropped'),severity:'high',category:'monitor_health',title:'Security event buffer reached its limit',description:'Some security events could not be recorded. Monitoring coverage is incomplete during this traffic burst.',remediation:'Review traffic volume and database health. Preserve upstream logs for investigation.',scan_kind:null},{evidenceKey:now().toISOString(),now:now()});
      await conn.commit();batch=null;
      const [groups]=await conn.query('SELECT kind,route,source_hash,SUM(event_count) AS count,MAX(id) AS last_id,MAX(last_seen) AS last_seen FROM security_monitor_events WHERE bucket>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 10 MINUTE) GROUP BY kind,route,source_hash HAVING SUM(event_count)>=5 ORDER BY count DESC LIMIT 100');
      const [[activeAlerts]]=await conn.query("SELECT COUNT(*) AS total FROM security_monitor_incidents WHERE category='access_monitoring' AND status<>'resolved'");
      const alertLimit=Number(activeAlerts.total)>=5000;
      async function storeEventAlert(group,distributed=false){
        const finding=eventIncident(group);if(!finding)return;if(distributed)finding.title='Distributed '+finding.title;
        if(alertLimit){const [[existing]]=await conn.query('SELECT id FROM security_monitor_incidents WHERE fingerprint=?',[finding.fingerprint]);if(!existing)return;}
        // Window totals can decrease without new traffic; only a newer observation
        // may reopen a finding that an administrator has resolved.
        const seen=new Date(group.last_seen),evidenceKey=String(seen.getTime());
        const [[prior]]=await conn.query('SELECT evidence_key FROM security_monitor_incidents WHERE fingerprint=?',[finding.fingerprint]);
        if(prior?.evidence_key&&Number(prior.evidence_key)>=seen.getTime())return;
        await saveIncident(conn,finding,{evidenceKey,now:seen});
      }
      for(const group of groups)await storeEventAlert(group);
      // Distributed attempts may remain below each source threshold.
      const [distributed]=await conn.query("SELECT kind,route,SUM(event_count) AS count,MAX(id) AS last_id,MAX(last_seen) AS last_seen,COUNT(DISTINCT source_hash) AS sources FROM security_monitor_events WHERE bucket>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 10 MINUTE) AND kind IN ('authentication_failed','access_denied','sensitive_path_probe') GROUP BY kind,route HAVING SUM(event_count)>=100 AND COUNT(DISTINCT source_hash)>=5 LIMIT 10");
      for(const group of distributed)await storeEventAlert(group,true);
      if(alertLimit)await saveIncident(conn,{fingerprint:securityHash('active_event_alert_limit'),severity:'high',category:'monitor_health',title:'Security alert review queue reached its limit',description:'There are at least 5,000 unresolved access alerts. New per-source alerts are temporarily suppressed while bounded event collection continues.',remediation:'Review existing incidents and upstream logs. Resolve handled incidents to restore full alert creation.',scan_kind:null},{evidenceKey:'5000',now:now()});
      const days=Number(state.retention_days);
      // Bounded retention maintenance avoids a large delete blocking foreground traffic.
      await conn.query('DELETE FROM security_monitor_events WHERE bucket<DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY) LIMIT 1000',[days]);
      const [cutoff]=await conn.query('SELECT id FROM security_monitor_events ORDER BY id DESC LIMIT 1 OFFSET 49999');
      if(cutoff.length){const [removed]=await conn.query('DELETE FROM security_monitor_events WHERE id<? LIMIT 3000',[cutoff[0].id]);if(removed.affectedRows)await saveIncident(conn,{fingerprint:securityHash('event_history_capacity'),severity:'medium',category:'monitor_health',title:'High traffic shortened security event history',description:'The bounded event history reached approximately 50,000 aggregate rows. Older event rows were removed before the configured retention period.',remediation:'Use upstream retained logs for older events and review traffic volume. Current collection continues.',scan_kind:null},{evidenceKey:now().toISOString(),now:now()});}
      await conn.query("DELETE FROM security_monitor_scans WHERE started_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY) AND status<>'running' LIMIT 100",[days]);
      await conn.query("DELETE FROM security_monitor_incidents WHERE last_seen<DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY) AND status='resolved' LIMIT 100",[days]);
      await conn.query('DELETE FROM security_monitor_actions WHERE created_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 365 DAY) LIMIT 100');
      await conn.query("DELETE FROM security_monitor_remediations WHERE created_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 365 DAY) AND status<>'prepared' LIMIT 100");
      if(!stopped&&!scanning){scanPromise=scan();}
    }catch{try{await conn?.rollback();}catch{}if(batch)buffer.restore(batch);await db.query("UPDATE security_monitor_state SET worker_error='MONITOR_TICK_FAILED' WHERE id=1").catch(()=>{});}
    finally{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',[tickLock]).catch(()=>{});conn?.release();ticking=false;}
  }
  return {tick,scan,start(){timer=setInterval(()=>{if(!ticking)tickPromise=tick();},15000);timer.unref();tickPromise=tick();return this;},stop(){stopped=true;scanController?.abort();if(timer)clearInterval(timer);return Promise.allSettled([scanPromise,tickPromise]);}};
}

export function sourceReviewCounts(value){let raw;try{raw=typeof value==='string'&&value.length<=4096?JSON.parse(value):typeof value==='string'?null:value;}catch{raw=null;}const counts={};for(const key of ['reviewed_count','review_invalid_count','review_total_count'])if(Number.isInteger(raw?.[key])&&raw[key]>=0&&raw[key]<=1000)counts[key]=raw[key];return counts;}
