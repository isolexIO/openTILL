import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const targets=['.env','.env.production'];
const rule='env_file_permissions';
const codeError=code=>Object.assign(Error('Automatic security repair requires review'),{code});
export function environmentPermissionPlan(stat,{uid,platform=process.platform}={}){
  if(platform!=='linux')return {eligible:false,reason:'POSIX_REPAIR_UNAVAILABLE'};
  if(!stat?.isFile?.()||stat.isSymbolicLink?.()||stat.nlink!==1)return {eligible:false,reason:'REGULAR_SINGLE_LINK_FILE_REQUIRED'};
  if(!Number.isInteger(uid)||stat.uid!==uid)return {eligible:false,reason:'SERVICE_OWNERSHIP_REQUIRED'};
  if(stat.mode&0o7000)return {eligible:false,reason:'SPECIAL_MODE_REQUIRES_REVIEW'};
  const original=stat.mode&0o777;if(!(original&0o400))return {eligible:false,reason:'OWNER_READ_REQUIRED'};
  if(!(original&0o077))return {eligible:false,reason:'ALREADY_PRIVATE'};
  return {eligible:true,original_mode:original,new_mode:original&0o700};
}
export async function initializeSecurityAutoRemediation(db){
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_remediation_config (
    id TINYINT UNSIGNED PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT TRUE,version INT UNSIGNED NOT NULL DEFAULT 1,
    last_run_at DATETIME(3) NULL,last_error VARCHAR(80) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS security_monitor_remediations (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,rule VARCHAR(50) NOT NULL,target VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL,original_mode SMALLINT UNSIGNED NULL,new_mode SMALLINT UNSIGNED NULL,
    device VARCHAR(40) NULL,inode VARCHAR(40) NULL,reason VARCHAR(80) NULL,
    created_at DATETIME(3) NOT NULL,finished_at DATETIME(3) NULL,INDEX idx_security_auto_created(created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query('INSERT IGNORE INTO security_monitor_remediation_config(id) VALUES(1)');
}
export function createSecurityRemediationStore(db){return {
  async config(){return (await db.query('SELECT * FROM security_monitor_remediation_config WHERE id=1'))[0][0];},
  async pending(){return (await db.query("SELECT * FROM security_monitor_remediations WHERE status='prepared' ORDER BY created_at LIMIT 20"))[0];},
  async prepare(action){await db.query('INSERT INTO security_monitor_remediations(id,rule,target,status,original_mode,new_mode,device,inode,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[action.id,rule,action.target,'prepared',action.original_mode,action.new_mode,String(action.device),String(action.inode),'PERMISSION_REPAIR_PREPARED',new Date()]);},
  async finish(action,status,reason){await db.query('UPDATE security_monitor_remediations SET status=?,reason=?,finished_at=? WHERE id=?',[status,reason,new Date(),action.id]);},
  async markRun(error=null){await db.query('UPDATE security_monitor_remediation_config SET last_run_at=?,last_error=? WHERE id=1',[new Date(),error]);},
};}
async function defaultHealthCheck({signal}={}){
  const port=Number(process.env.PORT||3006);if(!Number.isInteger(port)||port<1||port>65535)return false;
  try{const response=await fetch('http://127.0.0.1:'+port+'/api/health',{redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000)});if(response.status!==200)return false;
    const reader=response.body.getReader();let size=0,text='';try{while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>4096){await reader.cancel();return false;}text+=Buffer.from(item.value).toString();}}finally{reader.releaseLock();}
    const value=JSON.parse(text);return value.ok===true&&value.database==='mysql';
  }catch{return false;}
}
async function openTarget(root,target,io){
  if(!targets.includes(target))throw codeError('TARGET_NOT_ALLOWED');
  const absolute=path.resolve(root),resolved=await io.realpath(absolute);if(absolute!==resolved)throw codeError('APP_ROOT_SYMLINK_REVIEW');
  const full=path.join(resolved,target),before=await io.lstat(full);if(before.isSymbolicLink()||!before.isFile())throw codeError('REGULAR_FILE_REQUIRED');
  const handle=await io.open(full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{const stat=await handle.stat(),current=await io.lstat(full);
    if(current.isSymbolicLink()||String(current.ino)!==String(stat.ino)||String(before.ino)!==String(stat.ino)||await io.realpath(full)!==full)throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
    if(process.platform==='linux'&&await io.realpath('/proc/self/fd/'+handle.fd)!==full)throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
    return {handle,full,stat};
  }catch(error){await handle.close();throw error;}
}
async function sameTarget(opened,io){
  const current=await io.lstat(opened.full),actual=await opened.handle.stat();
  return current.isFile()&&!current.isSymbolicLink()&&actual.nlink===1&&!(current.mode&0o7000)&&!(actual.mode&0o7000)&&current.uid===opened.stat.uid&&actual.uid===opened.stat.uid&&String(current.ino)===String(opened.stat.ino)&&String(actual.ino)===String(opened.stat.ino)&&String(current.dev)===String(opened.stat.dev)&&String(actual.dev)===String(opened.stat.dev);
}
// Runs only under the monitor's exclusive scan lock. The recovery journal saves
// original permission bits before chmod; environment contents are never read.
export async function runSecurityAutoRemediation({db,store=createSecurityRemediationStore(db),root,io=fs,healthCheck=defaultHealthCheck,uid=process.getuid?.(),platform=process.platform,signal}={}){
  const interrupted=()=>{if(signal?.aborted)throw codeError('REPAIR_INTERRUPTED');};
  const config=await store.config();if(!config)return {enabled:false,actions:0};
  let actions=0,lastError=null;const recoveredTargets=new Set();
  async function verifyOrRollback(opened,action,recovered=false){
    interrupted();const actual=await opened.handle.stat();
    if((actual.mode&0o777)!==action.new_mode||!await sameTarget(opened,io))throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
    let healthy=false;try{healthy=await healthCheck({signal});}catch{}
    interrupted();
    if(healthy){
      const confirmed=await opened.handle.stat();if((confirmed.mode&0o777)!==action.new_mode||!await sameTarget(opened,io))throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
      await store.finish(action,'fixed',recovered?'INTERRUPTED_REPAIR_VERIFIED':'PERMISSIONS_VERIFIED');return;
    }
    // Restore only the exact inode and mode this repair changed, preserving
    // concurrent administrator changes instead of overwriting them.
    if(!await sameTarget(opened,io)||((await opened.handle.stat()).mode&0o777)!==action.new_mode)throw codeError('ROLLBACK_REQUIRES_REVIEW');
    interrupted();await opened.handle.chmod(action.original_mode);
    if(((await opened.handle.stat()).mode&0o777)!==action.original_mode)throw codeError('ROLLBACK_VERIFICATION_FAILED');
    await store.finish(action,'rolled_back','HEALTH_CHECK_FAILED');lastError='AUTO_REPAIR_ROLLED_BACK';
  }
  try{
    if(platform!=='linux'){await store.markRun('POSIX_REPAIR_UNAVAILABLE');return {enabled:!!config.enabled,actions:0,error:'POSIX_REPAIR_UNAVAILABLE'};}
    for(const action of await store.pending()){
      interrupted();
      recoveredTargets.add(action.target);let opened;
      try{opened=await openTarget(root,action.target,io);const stat=opened.stat;
        if(stat.uid!==uid||stat.nlink!==1||String(stat.ino)!==String(action.inode)||String(stat.dev)!==String(action.device))throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
        action.original_mode=Number(action.original_mode);action.new_mode=Number(action.new_mode);
        if(action.rule!==rule||!Number.isInteger(action.original_mode)||action.original_mode<0||action.original_mode>511||!(action.original_mode&0o400)||!(action.original_mode&0o077)||action.new_mode!==(action.original_mode&0o700))throw codeError('JOURNAL_REVIEW_REQUIRED');
        const mode=stat.mode&0o777;
        if(mode===action.new_mode)await verifyOrRollback(opened,action,true);
        else if(mode===action.original_mode)await store.finish(action,'skipped','INTERRUPTED_REPAIR_NOT_APPLIED');
        else throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
      }catch(error){if(error.code==='REPAIR_INTERRUPTED')throw error;await store.finish(action,'failed',/^[A-Z0-9_]{1,80}$/.test(error.code||'')?error.code:'REPAIR_REVIEW_REQUIRED');lastError='AUTO_REPAIR_REQUIRES_REVIEW';}finally{await opened?.handle.close();}
    }
    for(const target of config.enabled?targets:[]){interrupted();if(recoveredTargets.has(target))continue;let opened,action;
      try{opened=await openTarget(root,target,io);const plan=environmentPermissionPlan(opened.stat,{uid,platform});if(!plan.eligible)continue;
        if(!(await store.config())?.enabled)break;
        interrupted();action={id:crypto.randomUUID(),rule,target,...plan,device:opened.stat.dev,inode:opened.stat.ino};await store.prepare(action);actions++;
        if(!await sameTarget(opened,io)||((await opened.handle.stat()).mode&0o777)!==plan.original_mode)throw codeError('FILE_CHANGED_REVIEW_REQUIRED');
        interrupted();await opened.handle.chmod(plan.new_mode);await verifyOrRollback(opened,action);
      }catch(error){
        if(error.code==='REPAIR_INTERRUPTED')throw error;
        if(action){await store.finish(action,'failed',/^[A-Z0-9_]{1,80}$/.test(error.code||'')?error.code:'REPAIR_REVIEW_REQUIRED');lastError='AUTO_REPAIR_REQUIRES_REVIEW';}
        else if(!['ENOENT','REGULAR_FILE_REQUIRED'].includes(error.code))lastError='AUTO_REPAIR_REQUIRES_REVIEW';
      }finally{await opened?.handle.close();}
    }
    await store.markRun(lastError);return {enabled:!!config.enabled,actions,error:lastError};
  }catch(error){const reason=error.code==='REPAIR_INTERRUPTED'?'AUTO_REPAIR_INTERRUPTED':'AUTO_REPAIR_UNAVAILABLE';await store.markRun(reason).catch(()=>{});return {enabled:!!config.enabled,actions,error:reason};}
}
