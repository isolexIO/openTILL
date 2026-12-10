import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {chipAppAuthorization,previewChipApp} from './chip-app-service.js';
import {fail,audit} from './workflow-store.js';
import {SOCIAL_SCHEDULER_CHIP_ID,SOCIAL_SCHEDULER_SUBMISSION_ID,SOCIAL_SCHEDULER_BUILDER_ID,isSocialSchedulerRuntime} from './social-scheduler-binding.js';

const workerPath=fileURLToPath(new URL('./services/social-scheduler/worker.py',import.meta.url));
const schemaPromises=new WeakMap();
const tickCursors=new WeakMap();
const operations=new Set(['state','save','cancel','retry','resolve']);
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const object=value=>value&&Object.getPrototypeOf(value)===Object.prototype;
export function socialSchedulerScope({merchantId,adminId,submissionId}){
 const parts=merchantId?['merchant',merchantId,SOCIAL_SCHEDULER_CHIP_ID]:['preview',adminId,submissionId];
 if(parts.some(value=>!validId(value)))throw fail(400,'Invalid scheduler workspace');
 return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export function validateSocialSchedulerRequest(body,{preview=false}={}){
 if(!object(body)||Object.keys(body).some(key=>!['operation','data',...(preview?['preview']:[])].includes(key)))throw fail(400,'Provide a scheduler operation and data only');
 if(!operations.has(body.operation)||!object(body.data))throw fail(400,'Unsupported scheduler operation');
 const visit=(value,depth=0)=>{if(depth>20)throw fail(400,'Request is nested too deeply');if(value===null||['string','boolean'].includes(typeof value))return;if(typeof value==='number'&&Number.isFinite(value))return;if(!Array.isArray(value)&&!object(value))throw fail(400,'Use JSON values only');for(const[key,item]of Object.entries(value)){if(['__proto__','prototype','constructor'].includes(key))throw fail(400,'Reserved request key');visit(item,depth+1);}};
 visit(body);
 if(Buffer.byteLength(JSON.stringify(body),'utf8')>32768)throw fail(413,'Scheduler requests are limited to 32 KB');
 return body;
}
function assertRuntime(req,runtimeId){
 const supplied=req.get?req.get('X-Chip-Runtime'):req.headers?.['x-chip-runtime'];
 if(typeof supplied!=='string'||supplied!==runtimeId)throw fail(409,'The Chip app changed. Reopen it before using Social Scheduler.');
}
export function runSocialScheduler(scope,operation,data={}, {storageRoot=process.env.SOCIAL_SCHEDULER_STORAGE_DIR||'/home/opentill-social-scheduler',python=process.env.SOCIAL_SCHEDULER_PYTHON||'/usr/bin/python3.12',spawnImpl=spawn,timeoutMs=12000}={}){
 if(!/^[a-f0-9]{64}$/.test(scope)||!operations.has(operation)&&operation!=='tick')return Promise.reject(fail(400,'Invalid scheduler operation'));
 if(!path.isAbsolute(storageRoot)||!path.isAbsolute(python))return Promise.reject(fail(503,'Social Scheduler configuration is unavailable'));
 const input=JSON.stringify({scope,operation,data});
 if(Buffer.byteLength(input)>40000)return Promise.reject(fail(413,'Scheduler request is too large'));
 return new Promise((resolve,reject)=>{
  let settled=false,output=[],bytes=0;
  // No inherited DATABASE_URL, session keys, social tokens, or user environment.
  const child=spawnImpl(python,['-E','-s',workerPath,storageRoot],{cwd:path.dirname(workerPath),env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',PYTHONUTF8:'1'},stdio:['pipe','pipe','pipe'],windowsHide:true});
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);};
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(fail(503,'Social Scheduler timed out. Reload to check whether your change was saved.'));},timeoutMs);
  child.on('error',()=>finish(fail(503,'Social Scheduler is temporarily unavailable')));
  child.stdin.on('error',()=>{});
  child.stderr.on('data',()=>{}); // Never expose worker paths, content or internals.
  child.stdout.on('data',part=>{bytes+=part.length;if(bytes>8*1024*1024){child.kill('SIGKILL');finish(fail(503,'Social Scheduler response exceeded its limit'));}else output.push(part);});
  child.on('close',code=>{
   if(settled)return;
   if(code!==0)return finish(fail(503,'Social Scheduler is temporarily unavailable'));
   let result;try{result=JSON.parse(Buffer.concat(output).toString('utf8'));}catch{return finish(fail(503,'Social Scheduler returned an invalid response'));}
   if(!result?.ok)return finish(fail([400,404,409,413].includes(result?.status)?result.status:503,typeof result?.error==='string'&&result.error.length<=300?result.error:'Social Scheduler is temporarily unavailable'));
   finish(null,result.data);
  });
  child.stdin.end(input);
 });
}
export function ensureSocialScheduler(pool){
 let promise=schemaPromises.get(pool);if(!promise){promise=pool.query(`CREATE TABLE IF NOT EXISTS chip_social_scheduler_workspaces (
  scope_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
  actor_id VARCHAR(100) NOT NULL,
  runtime_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  preview TINYINT(1) NOT NULL,
  touched_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(error=>{schemaPromises.delete(pool);throw error;});schemaPromises.set(pool,promise);}return promise;
}
async function registerWorkspace(pool,scope,req,runtimeId,merchantId){
 await ensureSocialScheduler(pool);
 await pool.query('INSERT INTO chip_social_scheduler_workspaces (scope_hash,merchant_id,actor_id,runtime_id,preview) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE actor_id=VALUES(actor_id),runtime_id=VALUES(runtime_id),touched_at=CURRENT_TIMESTAMP',[scope,merchantId||null,req.user.id,runtimeId,merchantId?0:1]);
}
export async function socialSchedulerMerchantRequest(pool,req,chipId,body,options={}){
 validateSocialSchedulerRequest(body);
 if(chipId!==SOCIAL_SCHEDULER_CHIP_ID)throw fail(404,'This Chip does not provide Social Scheduler');
 const authorization=await (options.authorize||chipAppAuthorization)(pool,req,chipId,options);
 const {merchant,chip,app,runtime_id}=authorization;
 if(chip.builder_id!==SOCIAL_SCHEDULER_BUILDER_ID||chip.submission_id!==SOCIAL_SCHEDULER_SUBMISSION_ID||!(options.isBound||isSocialSchedulerRuntime)({app,context:{chip_id:chip.id}}))throw fail(403,'This package is not authorized to use Social Scheduler');
 assertRuntime(req,runtime_id);
 const scope=socialSchedulerScope({merchantId:merchant.id});
 await registerWorkspace(pool,scope,req,runtime_id,merchant.id);
 const data=await (options.run||runSocialScheduler)(scope,body.operation,body.data,options);
 if(body.operation!=='state')await audit(pool,req,'chip.social-scheduler.'+body.operation,'Merchant',merchant.id,{chip_id:chipId,simulation:true});
 return {success:true,data};
}
export async function socialSchedulerPreviewRequest(pool,req,submissionId,body,options={}){
 validateSocialSchedulerRequest(body,{preview:true});
 if(submissionId!==SOCIAL_SCHEDULER_SUBMISSION_ID)throw fail(404,'This submission does not provide Social Scheduler');
 const runtime=await (options.preview||previewChipApp)(pool,req,submissionId,body.preview||{},options);
 if(!(options.isBound||isSocialSchedulerRuntime)(runtime))throw fail(403,'This preview package is not authorized to use Social Scheduler');
 assertRuntime(req,runtime.runtime_id);
 const scope=socialSchedulerScope({adminId:String(req.user.id),submissionId});
 await registerWorkspace(pool,scope,req,runtime.runtime_id);
 const data=await (options.run||runSocialScheduler)(scope,body.operation,body.data,options);
 return {success:true,data};
}
export async function tickSocialScheduler(pool,options={}){
 await ensureSocialScheduler(pool);
 const cursor=tickCursors.get(pool)||'';
 const query='SELECT scope_hash,merchant_id,actor_id,runtime_id,preview FROM chip_social_scheduler_workspaces WHERE scope_hash>? AND (preview=0 OR touched_at>DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 24 HOUR)) ORDER BY scope_hash LIMIT 100';
 let [rows]=await pool.query(query,[cursor]);
 if(!rows.length&&cursor){tickCursors.set(pool,'');[rows]=await pool.query(query,['']);}
 let processed=0;
 for(const row of rows){
  // Advance even for an unavailable/revoked workspace, so a bad early tenant
  // cannot permanently starve later tenants. The next tick continues this page.
  tickCursors.set(pool,row.scope_hash);
  try{
   if(row.preview){
    // Previews never make network calls; they expire from background work after
    // 24 hours without a reviewer opening them. They cannot turn into live jobs.
    if(row.scope_hash!==socialSchedulerScope({adminId:String(row.actor_id),submissionId:SOCIAL_SCHEDULER_SUBMISSION_ID}))continue;
   }else{
    if(row.scope_hash!==socialSchedulerScope({merchantId:row.merchant_id}))continue;
    // The scheduler's own principal carries no user session. It is used only
    // to revalidate the same merchant, reviewed package, NFT and runtime.
    const req={user:{id:'social-scheduler-worker',role:'merchant_owner',merchant_id:row.merchant_id}};
    const current=await (options.authorize||chipAppAuthorization)(pool,req,SOCIAL_SCHEDULER_CHIP_ID,options);
    if(current.runtime_id!==row.runtime_id||current.chip.builder_id!==SOCIAL_SCHEDULER_BUILDER_ID||current.chip.submission_id!==SOCIAL_SCHEDULER_SUBMISSION_ID||!(options.isBound||isSocialSchedulerRuntime)({app:current.app,context:{chip_id:current.chip.id}}))continue;
   }
   await (options.run||runSocialScheduler)(row.scope_hash,'tick',{},options);processed++;
  }catch{/* A stale license or one unavailable workspace must not open access or stop others. */}
 }
 return {processed};
}
export function startSocialSchedulerWorker(pool,options={}){
 let running=false,stopped=false;
 const tick=async()=>{if(running||stopped)return;running=true;try{await tickSocialScheduler(pool,options);}catch{console.error('Social Scheduler background check is temporarily unavailable');}finally{running=false;}};
 const timer=setInterval(tick,15000);timer.unref?.();
 void tick();
 return ()=>{stopped=true;clearInterval(timer);};
}
