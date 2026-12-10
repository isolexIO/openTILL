import crypto from 'node:crypto';
import pool from './db.js';
import {get,put,parse,fail,audit,transaction} from './workflow-store.js';
import {assertChipPackageActor,assertChipPackageBuilder,saveChipPackage} from './chip-package-service.js';
import {submitChip} from './chip-submission-service.js';
import {requestChipWizardAI,chipWizardAIConfiguration,chipWizardPromptInput} from './chip-wizard-ai.js';
import {normalizeWizardInterview,normalizeWizardControls,normalizeWizardAnswers,buildWizardPackage} from './chip-wizard-package.js';

const ENTITY='BuilderChipDraft',BUDGET_ENTITY='BuilderChipWizardBudget';
const QUEUE_LOCK='opentill:chip-wizard-queue-v1',WORKER_LOCK='opentill:chip-wizard-worker-v1';
export const CHIP_WIZARD_LIMITS=Object.freeze({builder_daily_jobs:8,global_daily_jobs:40,queued_jobs:4,builder_drafts:100,download_bytes:1024*1024});
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const defaultFields={name:'',category:'productivity',pricing_model:'free',price:0,billing_period:'one-time',app_version:'1.0.0',support_contact:'',license:''};
const safeError=error=>error?.ai_diagnostic==='truncated'?'The AI response exceeded its output limit. Simplify the first version or reduce the number of fields and choices, then rebuild.':error?.code==='chip_wizard_unsupported'?'This idea still needs an unsupported platform integration. Refine the answers to a supported standalone workflow and rebuild.':['chip_wizard_validation','chip_wizard_input_too_long'].includes(error?.code)?error.message:error?.code==='chip_wizard_ai_failed'?'The AI could not finish a valid response. Your draft is saved; retry explicitly when ready.':'The wizard could not complete this step. Your draft is saved. Retry or contact support.';
const copy=value=>JSON.parse(JSON.stringify(value));
const known=(body,fields)=>{if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!fields.includes(key)))throw fail(400,'Unsupported wizard request fields');};
const secret=/\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9_.-]{24,}/i;
function controlPatch(value){
 if(value===undefined)return{};known(value,Object.keys(defaultFields));const result={};
 for(const[key,item]of Object.entries(value)){
  if(key==='price'){if(typeof item!=='number'||!Number.isFinite(item)||item<0||item>1000000)throw fail(400,'Use a valid USD price');result[key]=item;continue;}
  const cap={name:120,category:30,pricing_model:30,billing_period:20,app_version:64,support_contact:300,license:1000}[key];
  if(typeof item!=='string'||item.trim().length>cap||secret.test(item))throw fail(400,'Invalid wizard field: '+key);result[key]=item.trim();
 }
 if(result.category!==undefined&&!['payment','inventory','reporting','integration','productivity','security','customization','other'].includes(result.category))throw fail(400,'Choose a supported Chip category');
 if(result.pricing_model!==undefined&&!['free','one-time','subscription','freemium'].includes(result.pricing_model))throw fail(400,'Choose a supported pricing model');
 if(result.billing_period!==undefined&&!['one-time','monthly','yearly'].includes(result.billing_period))throw fail(400,'Choose a supported billing interval');return result;
}
function partialAnswers(value,questions){
 if(value===undefined)return undefined;if(!Array.isArray(value)||value.length>3)throw fail(400,'Use the displayed wizard questions');
 const ids=new Set(questions.map(q=>q.id)),seen=new Set();return value.map(answer=>{known(answer,['id','answer']);if(!ids.has(answer.id)||seen.has(answer.id)||typeof answer.answer!=='string'||answer.answer.trim().length>2000||secret.test(answer.answer))throw fail(400,'Invalid wizard answer');seen.add(answer.id);return{id:answer.id,answer:answer.answer.trim()};});
}
export function publicChipWizardDraft(record,{detail=true}={}){
 const keys=['id','builder_id','status','stage','message','idea','summary','supported','questions','answers','limitations','unsupported_needs','fields','error','submission_id','submission_status','public_assets_confirmed','supported_scope_confirmed'];
 const result=Object.fromEntries(keys.filter(key=>record[key]!==undefined).map(key=>[key,copy(record[key])]));
 result.created_at=record.created_date;result.updated_at=record.updated_date;
 if(detail&&record.result)result.result=copy(record.result);return result;
}
export function createChipWizardService({db=pool,ai=requestChipWizardAI,savePackage=saveChipPackage,submit=submitChip,configured=()=>chipWizardAIConfiguration().configured,clock=()=>new Date(),autoRun=true}={}){
 let localBusy=false,timer=null,stopped=false;
 const iso=()=>clock().toISOString();
 async function actor(req,connection=db){
  const original=req?.user;assertChipPackageActor(req);if(original.role!=='builder'||!id(original.id))throw fail(403,'Sign in with your own live Builder account');
  const [[current]]=await connection.query('SELECT id,email,role,status FROM users WHERE id=? LIMIT 1',[original.id]);
  if(!current||current.role!=='builder'||current.status!=='active')throw fail(403,'An active Builder account is required');return current;
 }
 async function builderAccess(req,builderId,connection=db,{lock=false}={}){const user=await actor(req,connection);await assertChipPackageBuilder(connection,builderId,user,{lock});return user;}
 async function owned(connection,draftId,builderId){if(!id(draftId))throw fail(400,'Choose a wizard draft');const draft=await get(connection,ENTITY,draftId,true);if(!draft||draft.builder_id!==builderId)throw fail(404,'Wizard draft not found');return draft;}
 async function drafts(connection,builderId,activeOnly=false){
  const query=activeOnly?"SELECT id,record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$._job.state')) IN ('queued','running') ORDER BY created_at ASC LIMIT 20":"SELECT id,record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.builder_id'))=? ORDER BY created_at DESC LIMIT 101";
  const[rows]=await connection.query(query,activeOnly?[ENTITY]:[ENTITY,builderId]);return rows.map(row=>({...parse(row.record_json),id:row.id}));
 }
 async function queueTransaction(req,body,work){
  const connection=await db.getConnection();let acquired=false;
  try{
   const[[lock]]=await connection.query('SELECT GET_LOCK(?,5) AS acquired',[QUEUE_LOCK]);if(Number(lock?.acquired)!==1)throw fail(503,'The wizard queue is busy. Try again shortly.');acquired=true;
   await connection.beginTransaction();const user=await builderAccess(req,body.builder_id,connection,{lock:true});const result=await work(connection,user);await connection.commit();return result;
  }catch(error){await connection.rollback();throw error;}finally{if(acquired)await connection.query('SELECT RELEASE_LOCK(?) AS released',[QUEUE_LOCK]).catch(()=>{});connection.release();}
 }
 async function reserveJob(connection,req,builderId,ignoreDraft){
  if(!configured())throw fail(503,'The Builder AI needs platform configuration. Ask support to enable the existing AI service.');
  const active=await drafts(connection,null,true);
  if(active.some(d=>d.builder_id===builderId&&d.id!==ignoreDraft))throw fail(409,'This Builder already has a queued or running wizard job. Wait for it to finish.');
  if(active.filter(d=>d.id!==ignoreDraft).length>=CHIP_WIZARD_LIMITS.queued_jobs)throw fail(429,'The wizard queue is full. Try again after another build finishes.');
  const day=iso().slice(0,10),key='day-'+day,budget=await get(connection,BUDGET_ENTITY,key,true)||{id:key,day,count:0,builders:{}};
  const count=Number(budget.builders?.[builderId]||0);
  if(count>=CHIP_WIZARD_LIMITS.builder_daily_jobs||Number(budget.count)>=CHIP_WIZARD_LIMITS.global_daily_jobs)throw fail(429,'The wizard daily generation allowance has been reached. Retry after the next UTC day or contact support.');
  const exists=!!budget.created_date;await put(connection,BUDGET_ENTITY,{...budget,count:Number(budget.count)+1,builders:{...budget.builders,[builderId]:count+1}},exists);
 }
 function job(kind){return{id:crypto.randomUUID(),kind,state:'queued',queued_at:iso()};}
 function kick(){if(autoRun&&!stopped)queueMicrotask(()=>processNext().catch(()=>{}));}
 async function handle(action,req){
  const body=req.body||{},allowed=['builder_id','draft_id'];
  const actions={list:[],get:[],start:['idea'],save:['answers','fields'],generate:['answers','fields','public_assets_confirmed','supported_scope_confirmed'],retry:[],submit:['confirmed','preview_confirmed']};
  const extras=Object.hasOwn(actions,action)?actions[action]:null;
  if(!extras)throw fail(404,'Wizard action not found');known(body,[...allowed,...extras]);await builderAccess(req,body.builder_id);
  if(action==='list'){return{success:true,drafts:(await drafts(db,body.builder_id)).slice(0,100).map(d=>publicChipWizardDraft(d,{detail:false})),limits:CHIP_WIZARD_LIMITS};}
  if(action==='get'){
   const draft=await transaction(db,async connection=>{await builderAccess(req,body.builder_id,connection,{lock:true});let d=await owned(connection,body.draft_id,body.builder_id);
    if(d.status==='submitting'){const submission=await get(connection,'ChipSubmission',d.submission_key);if(submission&&submission.builder_id===d.builder_id)d=await put(connection,ENTITY,{...d,status:'submitted',stage:'submitted',message:'Your Chip is submitted for platform review.',error:null,submission_id:submission.id,submission_status:submission.status},true);}return d;});
   return{success:true,draft:publicChipWizardDraft(draft)};
  }
  if(action==='submit')return submitReady(req,body);
  const draft=await queueTransaction(req,body,async(connection,user)=>{
   if(action==='start'){
    if(typeof body.idea!=='string'||!body.idea.trim()||body.idea.trim().length>4000||secret.test(body.idea))throw fail(400,'Describe the Chip in 1-4000 characters without secrets.');
    if((await drafts(connection,body.builder_id)).length>=CHIP_WIZARD_LIMITS.builder_drafts)throw fail(429,'This Builder has reached the saved wizard draft limit. Contact support.');
    chipWizardPromptInput('interview',{idea:body.idea.trim()});
    await reserveJob(connection,req,body.builder_id);
    const d=await put(connection,ENTITY,{id:crypto.randomUUID(),builder_id:body.builder_id,actor_id:user.id,status:'questioning',stage:'queued',message:'Your idea is queued for guided questions. Local AI can take several minutes.',idea:body.idea.trim(),summary:'',questions:[],answers:[],limitations:[],unsupported_needs:[],fields:{...defaultFields},result:null,error:null,_job:job('interview'),submission_key:crypto.randomUUID()});
    await audit(connection,req,'chip.wizard.started',ENTITY,d.id,{builder_id:d.builder_id});return d;
   }
   const d=await owned(connection,body.draft_id,body.builder_id);
   if(['submitted','submitting','questioning','generating'].includes(d.status))throw fail(409,'Wait for the current wizard step or submission to finish.');
   if(action==='save'){
    const answers=partialAnswers(body.answers,d.questions),fields={...d.fields,...controlPatch(body.fields)},changed=JSON.stringify(fields)!==JSON.stringify(d.fields)||answers!==undefined&&JSON.stringify(answers)!==JSON.stringify(d.answers);
    if(!changed)return d;
    return put(connection,ENTITY,{...d,answers:answers??d.answers,fields,result:null,error:null,status:d.questions.length?'questions_ready':'failed',stage:'edited',message:'Progress saved. Build again to prepare a review package.',public_assets_confirmed:false,supported_scope_confirmed:false,submission_key:crypto.randomUUID(),_job:null},true);
   }
   if(action==='retry'){
    if(!['failed','interrupted'].includes(d.status)||!d._job?.kind)throw fail(409,'This step is not waiting for an explicit retry.');
    if(d._job.kind==='generate'&&d.public_assets_confirmed!==true)throw fail(409,'Review and confirm the public package disclosure before building.');
    chipWizardPromptInput(d._job.kind,d);
    await reserveJob(connection,req,d.builder_id,d.id);
    const next=await put(connection,ENTITY,{...d,status:d._job.kind==='interview'?'questioning':'generating',stage:'queued',message:'Retry queued. This is a new AI request.',error:null,_job:job(d._job.kind)},true);await audit(connection,req,'chip.wizard.retried',ENTITY,d.id,{kind:d._job.kind});return next;
   }
   if(action==='generate'){
    if(!d.questions.length)throw fail(409,'Finish the guided questions first.');
    if(body.public_assets_confirmed!==true)throw fail(400,'Confirm that generated app source and documentation will be public before building.');
    const restricted=d.supported===false||d.unsupported_needs.length>0;
    if(restricted&&body.supported_scope_confirmed!==true)throw fail(409,'Confirm the supported standalone scope before building; unsupported integrations will not be created.');
    const fields=normalizeWizardControls({...d.fields,...controlPatch(body.fields)}),answers=normalizeWizardAnswers(body.answers??d.answers,d.questions);
    chipWizardPromptInput('generate',{...d,fields,answers,supported_scope_confirmed:restricted?true:body.supported_scope_confirmed===true});
    await reserveJob(connection,req,d.builder_id,d.id);
    const next=await put(connection,ENTITY,{...d,fields,answers,result:null,error:null,status:'generating',stage:'queued',message:'Your app is queued for generation. Local AI may take up to ten minutes per step.',public_assets_confirmed:true,supported_scope_confirmed:restricted?true:body.supported_scope_confirmed===true,_job:job('generate'),submission_key:crypto.randomUUID()},true);
    await audit(connection,req,'chip.wizard.generation_requested',ENTITY,d.id,{public_assets_confirmed:true,supported_scope_confirmed:next.supported_scope_confirmed});return next;
   }
   throw fail(400,'Unsupported wizard state');
  });
  if(['questioning','generating'].includes(draft.status))kick();return{success:true,draft:publicChipWizardDraft(draft)};
 }
 async function submitReady(req,body){
  if(body.confirmed!==true||body.preview_confirmed!==true)throw fail(400,'Review the complete package and confirm you tested its preview before submitting.');
  const prepared=await transaction(db,async connection=>{const user=await builderAccess(req,body.builder_id,connection,{lock:true}),d=await owned(connection,body.draft_id,body.builder_id);
   if(d.status==='submitted')return{draft:d,user,done:true};
   if(!['ready','submitting'].includes(d.status)||!d.result?.package_id||d.public_assets_confirmed!==true)throw fail(409,'Build and review a complete package before submitting.');
   const next=await put(connection,ENTITY,{...d,status:'submitting',stage:'submitting',preview_confirmed:true,submission_confirmed_at:d.submission_confirmed_at||iso(),message:'Submitting the reviewed package. If confirmation is interrupted, retry submission without rebuilding.',error:null},true);
   await audit(connection,req,'chip.wizard.submission_confirmed',ENTITY,d.id,{preview_confirmed:true,package_id:d.result.package_id});return{draft:next,user};
  });
  if(prepared.done)return{success:true,draft:publicChipWizardDraft(prepared.draft)};
  try{
   const result=await submit(db,prepared.user,{...prepared.draft.result.fields,builder_id:prepared.draft.builder_id,package_id:prepared.draft.result.package_id,submission_key:prepared.draft.submission_key},req.ip);
   const saved=await transaction(db,async connection=>{await builderAccess(req,body.builder_id,connection,{lock:true});const d=await owned(connection,body.draft_id,body.builder_id);if(d.submission_key!==prepared.draft.submission_key)throw fail(409,'Wizard submission changed');return put(connection,ENTITY,{...d,status:'submitted',stage:'submitted',message:'Your Chip is submitted for platform testing and review.',error:null,submission_id:result.submission.id,submission_status:result.submission.status},true);});
   return{success:true,draft:publicChipWizardDraft(saved)};
  }catch{
   await transaction(db,async connection=>{await builderAccess(req,body.builder_id,connection,{lock:true});const d=await owned(connection,body.draft_id,body.builder_id);if(d.status==='submitting')await put(connection,ENTITY,{...d,message:'Submission confirmation was interrupted. Check status or retry submission; do not rebuild.',error:'Submission is not yet confirmed.'},true);}).catch(()=>{});
   throw fail(503,'Submission is not yet confirmed. Check this draft or retry submission; the same submission identifier will be reused.');
  }
 }
 async function processNext(){
  if(localBusy||stopped)return false;localBusy=true;let connection,acquired=false,candidate,leaseLost=false;
  const leaseAbort=new AbortController(),loseLease=()=>{leaseLost=true;leaseAbort.abort();},assertLease=()=>{if(leaseLost)throw fail(503,'Worker lock was interrupted.','chip_wizard_lock_lost');};
  try{
   connection=await db.getConnection();connection.on?.('error',loseLease);connection.on?.('end',loseLease);
   const[[lock]]=await connection.query('SELECT GET_LOCK(?,0) AS acquired',[WORKER_LOCK]);if(Number(lock?.acquired)!==1)return false;acquired=true;
   const active=await drafts(connection,null,true);
   // The advisory lock proves no other wizard worker currently owns a provider call.
   // Abandoned calls are never repeated automatically: an explicit retry is required.
   for(const d of active.filter(item=>item._job?.state==='running'))await transaction(db,async c=>{const current=await get(c,ENTITY,d.id,true);if(current?._job?.id===d._job.id&&current._job.state==='running')await put(c,ENTITY,{...current,status:'interrupted',stage:'interrupted',message:'The server restarted during this step. Review the saved draft and retry explicitly.',error:'Generation was interrupted; no automatic retry was made.',_job:{...current._job,state:'interrupted'}},true);});
   candidate=active.find(d=>d._job?.state==='queued');if(!candidate)return false;
   const req={user:{id:candidate.actor_id,role:'builder'},ip:null};
   candidate=await transaction(db,async c=>{await builderAccess(req,candidate.builder_id,c,{lock:true});const current=await owned(c,candidate.id,candidate.builder_id);if(current._job?.id!==candidate._job.id||current._job.state!=='queued')return null;return put(c,ENTITY,{...current,stage:current._job.kind==='interview'?'asking_questions':'writing_app',message:current._job.kind==='interview'?'The AI is preparing questions for your idea.':'The AI is preparing your workflow and submission content. Local generation can take several minutes.',_job:{...current._job,state:'running',started_at:iso()}},true);});
   if(!candidate)return false;assertLease();
   const generated=await ai(candidate._job.kind,{idea:candidate.idea,summary:candidate.summary,questions:candidate.questions,answers:candidate.answers,fields:candidate.fields,supported_scope_confirmed:candidate.supported_scope_confirmed===true},{signal:leaseAbort.signal});
   assertLease();let patch;
   if(candidate._job.kind==='interview'){
    const result=normalizeWizardInterview(generated);patch={...result,status:'questions_ready',stage:'questions_ready',message:'Answer the guided questions and confirm your Chip details.',error:null};
   }else{
    const packageResult=buildWizardPackage(generated,candidate.fields);
    const user=await builderAccess(req,candidate.builder_id);
    const saved=await savePackage(db,{user,ip:null},candidate.builder_id,packageResult.file);
    await builderAccess(req,candidate.builder_id);assertLease();
    const record=saved.package;if(!record||record.status!=='ready'||record.builder_id!==candidate.builder_id||!record.id||!record.sha256)throw Error('package validation');
    const base=record.launch_url.replace(/index\.html$/,'');
    const fields={...packageResult.fields,repository_url:base+'source.html',documentation_url:base+'readme.html'};
    const{file,...visible}=packageResult;
    patch={status:'ready',stage:'ready',message:'Your app and submission package are ready for your preview and review.',fields:{...candidate.fields,name:fields.name,category:fields.category},error:null,limitations:packageResult.limitations,result:{...visible,fields,package_id:record.id,package_sha256:record.sha256,launch_url:record.launch_url,source_url:fields.repository_url,documentation_url:fields.documentation_url}};
   }
   await transaction(db,async c=>{await builderAccess(req,candidate.builder_id,c,{lock:true});const current=await owned(c,candidate.id,candidate.builder_id);if(current._job?.id!==candidate._job.id||current._job.state!=='running')return;await put(c,ENTITY,{...current,...patch,_job:{...current._job,state:'done',finished_at:iso()}},true);await audit(c,req,'chip.wizard.step_completed',ENTITY,current.id,{kind:candidate._job.kind,package_id:patch.result?.package_id||null});});return true;
  }catch(error){
   if(leaseLost)error=Object.assign(fail(503,'The worker connection was interrupted. Review the saved draft and retry explicitly.','chip_wizard_validation'),{ai_diagnostic:'lock_lost'});
   if(candidate)await transaction(db,async c=>{const current=await get(c,ENTITY,candidate.id,true);if(current?._job?.id===candidate._job?.id&&['queued','running'].includes(current._job.state)){await put(c,ENTITY,{...current,status:leaseLost?'interrupted':'failed',stage:leaseLost?'interrupted':'failed',message:safeError(error),error:safeError(error),_job:{...current._job,state:leaseLost?'interrupted':'failed',finished_at:iso()}},true);const reasons=new Set(['headers_timeout','body_timeout','timeout','network','provider_http','provider_stream','invalid_json','truncated','oversized','incomplete_stream','lock_lost']);const reason=reasons.has(error?.ai_diagnostic)?error.ai_diagnostic:error?.code==='chip_wizard_validation'?'validation':error?.code==='chip_wizard_unsupported'?'unsupported':error?.status===403?'authorization':'step_failed';await audit(c,{user:{id:current.actor_id},ip:null},'chip.wizard.step_failed',ENTITY,current.id,{kind:current._job.kind,reason});}}).catch(()=>{});
   return false;
  }finally{if(acquired)await connection.query('SELECT RELEASE_LOCK(?) AS released',[WORKER_LOCK]).catch(()=>{});connection?.off?.('error',loseLease);connection?.off?.('end',loseLease);connection?.release();localBusy=false;}
 }
 function startWorker(){if(timer)return()=>{};stopped=false;timer=setInterval(()=>processNext().catch(()=>{}),2500);timer.unref?.();kick();return()=>{stopped=true;clearInterval(timer);timer=null;};}
 return{handle,processNext,startWorker};
}
const services=new WeakMap();
export function getChipWizardService(db=pool,options={}){if(Object.keys(options).length)return createChipWizardService({db,...options});let service=services.get(db);if(!service){service=createChipWizardService({db});services.set(db,service);}return service;}
export function startChipWizardWorker(db=pool,options={}){return getChipWizardService(db,options).startWorker();}
