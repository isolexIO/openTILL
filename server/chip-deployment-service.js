import crypto from 'node:crypto';
import {fail,get,put,transaction,audit} from './workflow-store.js';
import {assertChipPackageActor,assertChipPackageBuilder,saveChipPackage,parseChipPackage,chipPackageCRC32,chipPackageUrl,CHIP_PACKAGE_MAX_UPLOAD_BYTES} from './chip-package-service.js';
import {normalizeChipAppVersion} from '../shared/chip-app-policy.js';

const table='chip_repository_deployments';
const schemas=new WeakMap(),workers=new WeakMap();
const fullSha=/^[a-f0-9]{40}$/;
const allowedStatic=/\.(html|js|mjs|css|json|txt|svg|png|jpg|jpeg|gif|webp|avif|ico|woff|woff2|ttf|otf)$/i;
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const actionRequired=message=>fail(422,message,'chip_deployment_action_required');

export function chipRepository(value){
 let u;try{u=new URL(value);}catch{throw actionRequired('Use a public GitHub repository URL for automatic deployment.');}
 if(u.origin!=='https://github.com'||u.username||u.password||u.search||u.hash)throw actionRequired('Automatic deployment supports public github.com repositories only.');
 const match=/^\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})(?:\/tree\/([a-f0-9]{40}))?\/?$/.exec(u.pathname);
 if(!match||match[2].startsWith('.')||match[2].endsWith('.git'))throw actionRequired('Use the repository home URL or a /tree/ URL pinned to a full 40-character commit.');
 return {owner:match[1],repo:match[2],commit:match[3]||null};
}
function safePath(value,{directory=false}={}){
 if(directory&&value==='')return '';
 if(typeof value!=='string'||value.length>240||!/^[A-Za-z0-9_./-]+$/.test(value)||value.split('/').some(part=>!part||part.startsWith('.')||part.length>100)||(!directory&&!allowedStatic.test(value))||value==='package-manifest.json')throw actionRequired('The deployment manifest must list safe relative static file paths only.');
 return value;
}
export function chipDeploymentManifest(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['schema_version','runtime','version','root','files'].includes(k))||value.schema_version!==1||value.runtime!=='static')throw actionRequired('Add an opentill-chip.json manifest using schema_version 1 and runtime static. Server services require platform deployment review.');
 let version;try{version=normalizeChipAppVersion(value.version);}catch{throw actionRequired('Set a valid app version in opentill-chip.json.');}
 const root=safePath(value.root??'',{directory:true});
 if(!Array.isArray(value.files)||!value.files.length||value.files.length>64)throw actionRequired('List 1–64 built static files in opentill-chip.json.');
 const files=value.files.map(filename=>safePath(filename));
 if(!files.includes('index.html')||new Set(files.map(filename=>filename.toLowerCase())).size!==files.length)throw actionRequired('List index.html and unique static file paths in opentill-chip.json.');
 return {version,root,files};
}
async function boundedFetch(url,limit,{fetchImpl=fetch,signal}={}){
 const parsed=new URL(url);
 if(!['api.github.com','raw.githubusercontent.com'].includes(parsed.hostname)||parsed.protocol!=='https:'||parsed.port||parsed.username||parsed.password)throw fail(500,'Invalid repository transport');
 const response=await fetchImpl(url,{redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(12000),...(signal?[signal]:[])]),headers:{Accept:parsed.hostname==='api.github.com'?'application/vnd.github+json':'application/octet-stream','User-Agent':'openTILL-Chip-Deployment/1.0'}});
 if(response.status===404)throw actionRequired('The public repository, manifest or built file was not found. Add opentill-chip.json and its built static files, then retry.');
 if(!response.ok)throw fail(503,'GitHub is temporarily unavailable or its request limit was reached. Deployment will retry.');
 if(Number(response.headers.get('content-length'))>limit)throw actionRequired('Repository deployment exceeds its download size limit.');
 const chunks=[];let length=0;
 if(!response.body)throw fail(503,'Repository returned no data');
 const reader=response.body.getReader();
 try{while(true){const{done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>limit)throw actionRequired('Repository deployment exceeds its download size limit.');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks);
}
function json(bytes){try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw actionRequired('Repository deployment metadata must contain valid UTF-8 JSON.');}}

// Create a stored ZIP in memory, then apply the same strict parser as uploads.
// Repository code, build scripts and package-manager hooks are never executed.
export function chipDeploymentZip(files){
 const local=[],central=[];let offset=0;
 for(const[name,content]of files){
  const filename=Buffer.from(name),crc=chipPackageCRC32(content),header=Buffer.alloc(30),entry=Buffer.alloc(46);
  header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt32LE(crc,14);header.writeUInt32LE(content.length,18);header.writeUInt32LE(content.length,22);header.writeUInt16LE(filename.length,26);
  entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(content.length,20);entry.writeUInt32LE(content.length,24);entry.writeUInt16LE(filename.length,28);entry.writeUInt32LE(offset,42);
  local.push(header,filename,content);central.push(entry,filename);offset+=header.length+filename.length+content.length;
 }
 const index=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
 const file={originalname:'repository.zip',buffer:Buffer.concat([...local,index,end])};parseChipPackage(file);return file;
}
export async function fetchChipRepository(repositoryUrl,options={}){
 const repository=chipRepository(repositoryUrl),base=`https://api.github.com/repos/${repository.owner}/${repository.repo}`;
 const signal=AbortSignal.timeout(90000),opts={...options,signal};
 let commit=repository.commit;
 if(!commit){
  const info=json(await boundedFetch(base,65536,opts));
  if(info.private!==false||typeof info.default_branch!=='string'||!info.default_branch||info.default_branch.length>200)throw actionRequired('Automatic deployment requires a public GitHub repository.');
  const resolved=json(await boundedFetch(`${base}/commits/${encodeURIComponent(info.default_branch)}`,1024*1024,opts));commit=resolved.sha;
 }
 if(!fullSha.test(commit||''))throw actionRequired('GitHub did not return an immutable commit for this deployment.');
 const raw=`https://raw.githubusercontent.com/${repository.owner}/${repository.repo}/${commit}/`;
 const manifest=chipDeploymentManifest(json(await boundedFetch(raw+'opentill-chip.json',65536,opts))),files=new Map();let total=0;
 for(const filename of manifest.files){
  const content=await boundedFetch(raw+(manifest.root?manifest.root+'/':'')+filename,CHIP_PACKAGE_MAX_UPLOAD_BYTES-total-100000,opts);total+=content.length;
  if(total>CHIP_PACKAGE_MAX_UPLOAD_BYTES-100000)throw actionRequired('Built app files must total less than 10 MB.');files.set(filename,content);
 }
 return {commit,version:manifest.version,file:chipDeploymentZip(files)};
}

export function ensureChipDeployments(pool){let promise=schemas.get(pool);if(!promise){promise=pool.query(`CREATE TABLE IF NOT EXISTS ${table} (
 submission_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 builder_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id VARCHAR(100) NOT NULL,
 request_id CHAR(36) NOT NULL,
 repository_url VARCHAR(2048) NOT NULL,
 status VARCHAR(32) NOT NULL,
 message VARCHAR(600) NOT NULL,
 source_commit CHAR(40) NULL,
 app_version VARCHAR(80) NULL,
 package_id CHAR(36) NULL,
 package_sha256 CHAR(64) NULL,
 attempts INT UNSIGNED NOT NULL DEFAULT 0,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX deployment_work (status,updated_at)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).catch(error=>{schemas.delete(pool);throw error;});schemas.set(pool,promise);}return promise;}
function publicDeployment(row){return row?{status:row.status,message:row.message,source_commit:row.source_commit||null,app_version:row.app_version||null,package_id:row.package_id||null,package_sha256:row.package_sha256||null,launch_url:row.package_sha256?chipPackageUrl(row.package_sha256):null,updated_at:row.updated_at}: {status:'not_requested',message:'No repository deployment has been requested.'};}
async function authorize(pool,req,id,{lock=false}={}){
 assertChipPackageActor(req);if(!validId(id))throw fail(400,'Valid submission ID required');
 const submission=await get(pool,'ChipSubmission',id);
 if(!submission)throw fail(404,'Chip submission not found');
 await assertChipPackageBuilder(pool,submission.builder_id,req.user,{lock});
 if(['deleted','archived','rejected'].includes(submission.status))throw fail(409,'This submission is not eligible for deployment');
 return submission;
}
export async function getChipDeployment(pool,req,id){
 await authorize(pool,req,id);await ensureChipDeployments(pool);
 const[[row]]=await pool.query(`SELECT * FROM ${table} WHERE submission_id=?`,[id]);
 return {success:true,deployment:publicDeployment(row)};
}
export async function queueChipDeployment(pool,req,id){
 await authorize(pool,req,id);await ensureChipDeployments(pool);
 return transaction(pool,async db=>{
  const snapshot=await authorize(db,req,id,{lock:true});
  const submission=await get(db,'ChipSubmission',id,true);
  if(submission.builder_id!==snapshot.builder_id)throw fail(409,'Submission changed. Reload before deploying.');
  const[[previous]]=await db.query(`SELECT * FROM ${table} WHERE submission_id=? FOR UPDATE`,[id]);
  if(previous&&['queued','deploying'].includes(previous.status))return {success:true,deployment:publicDeployment(previous)};
  if(previous&&Date.now()-new Date(previous.updated_at).getTime()<60000)throw fail(429,'Wait one minute before requesting another deployment.');
  let status='queued',message='Queued for automatic repository deployment.';
  try{chipRepository(submission.repository_url);}catch(error){status='action_required';message=error.message;}
  const row={submission_id:id,builder_id:submission.builder_id,actor_id:req.user.id,request_id:crypto.randomUUID(),repository_url:submission.repository_url,status,message,updated_at:new Date().toISOString()};
  await db.query(`INSERT INTO ${table} (submission_id,builder_id,actor_id,request_id,repository_url,status,message) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE builder_id=VALUES(builder_id),actor_id=VALUES(actor_id),request_id=VALUES(request_id),repository_url=VALUES(repository_url),status=VALUES(status),message=VALUES(message),source_commit=NULL,app_version=NULL,package_id=NULL,package_sha256=NULL,attempts=0,updated_at=CURRENT_TIMESTAMP`,[id,row.builder_id,row.actor_id,row.request_id,row.repository_url,status,message]);
  await audit(db,req,'chip.repository.queued','ChipSubmission',id,{request_id:row.request_id,status});
  return {success:true,deployment:publicDeployment(row)};
 });
}
export async function processChipDeployment(pool,{fetchRepository=fetchChipRepository,savePackage=saveChipPackage,storageRoot}={}){
 await ensureChipDeployments(pool);
 // Interrupted workers can be retried safely: packages are immutable and publication is separate.
 await pool.query(`UPDATE ${table} SET status=IF(attempts<3,'queued','failed'),message='The previous deployment was interrupted. Retry if it does not resume.' WHERE status='deploying' AND updated_at<DATE_SUB(NOW(),INTERVAL 5 MINUTE)`);
 const[[candidate]]=await pool.query(`SELECT * FROM ${table} WHERE status='queued' AND (attempts=0 OR updated_at<DATE_SUB(NOW(),INTERVAL 1 MINUTE)) ORDER BY updated_at LIMIT 1`);
 if(!candidate)return false;
 const generation=Number(candidate.attempts)+1;
 const[claim]=await pool.query(`UPDATE ${table} SET status='deploying',attempts=attempts+1,message='Preparing the immutable app package.',updated_at=CURRENT_TIMESTAMP WHERE submission_id=? AND request_id=? AND status='queued' AND attempts=?`,[candidate.submission_id,candidate.request_id,candidate.attempts]);
 if(claim.affectedRows!==1)return false;
 const finish=async(status,message,extra={},db=pool)=>db.query(`UPDATE ${table} SET status=?,message=?,source_commit=?,app_version=?,package_id=?,package_sha256=?,updated_at=CURRENT_TIMESTAMP WHERE submission_id=? AND request_id=? AND status='deploying' AND attempts=?`,[status,message,extra.commit||null,extra.version||null,extra.package?.id||null,extra.package?.sha256||null,candidate.submission_id,candidate.request_id,generation]);
 const actor=async(db,lock=false)=>{
  const[[user]]=await db.query('SELECT id,email,role,status FROM users WHERE id=? LIMIT 1'+(lock?' FOR UPDATE':''),[candidate.actor_id]);
  if(!user||user.status!=='active')throw actionRequired('The submitting account must be active before deployment can continue.');
  assertChipPackageActor({user});return user;
 };
 try{
  const user=await actor(pool);
  const req={user,ip:null};const current=await authorize(pool,req,candidate.submission_id);
  if(current.builder_id!==candidate.builder_id||current.repository_url!==candidate.repository_url)throw actionRequired('The submission changed. Request a new deployment.');
  const prepared=await fetchRepository(candidate.repository_url);
  req.user=await actor(pool);
  const result=await savePackage(pool,req,candidate.builder_id,prepared.file,{storageRoot});
  await transaction(pool,async db=>{
   req.user=await actor(db,true);
   await assertChipPackageBuilder(db,candidate.builder_id,req.user,{lock:true});
   const submission=await get(db,'ChipSubmission',candidate.submission_id,true);
   const[[lease]]=await db.query(`SELECT * FROM ${table} WHERE submission_id=? FOR UPDATE`,[candidate.submission_id]);
   if(!lease||lease.request_id!==candidate.request_id||lease.status!=='deploying'||Number(lease.attempts)!==generation)throw fail(409,'This deployment attempt was superseded.');
   if(!submission||submission.builder_id!==candidate.builder_id||submission.repository_url!==candidate.repository_url||['deleted','archived','rejected'].includes(submission.status))throw actionRequired('The submission changed. Request a new deployment.');
   // A published release is never silently replaced. Its new package remains a review candidate.
   if(submission.status!=='published'&&!submission.app_tested&&!submission.package_id)await put(db,'ChipSubmission',{...submission,hosting_type:'platform',hosting_status:'ready',package_id:result.package.id,package_sha256:result.package.sha256,launch_url:result.package.launch_url,app_version:prepared.version,version:prepared.version},true);
   await audit(db,req,'chip.repository.prepared','ChipSubmission',candidate.submission_id,{commit:prepared.commit,package_id:result.package.id});
   const[completed]=await finish('ready','App package ready. An administrator must test and approve it before publication.',{...prepared,package:result.package},db);
   if(completed.affectedRows!==1)throw fail(409,'This deployment attempt was superseded.');
  });
 }catch(error){
  const actionable=error.code==='chip_deployment_action_required'||[400,401,403,404,409,422].includes(error.status);
  const status=actionable?'action_required':Number(candidate.attempts)+1<3?'queued':'failed';
  await finish(status,actionable?String(error.message).slice(0,600):'Repository deployment could not complete. It will retry up to three times; then use Retry deployment.');
 }
 return true;
}
export function startChipDeploymentWorker(pool,{intervalMs=15000,...options}={}){
 if(workers.has(pool))return workers.get(pool);
 let busy=false,stopped=false;
 const tick=async()=>{if(busy||stopped)return;busy=true;try{await processChipDeployment(pool,options);}catch{console.error('Builder repository deployment worker is temporarily unavailable.');}finally{busy=false;}};
 const timer=setInterval(tick,intervalMs);timer.unref?.();const initial=setTimeout(tick,3000);initial.unref?.();
 const stop=()=>{stopped=true;clearInterval(timer);clearTimeout(initial);workers.delete(pool);};workers.set(pool,stop);return stop;
}
