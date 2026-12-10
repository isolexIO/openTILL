import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createChipWizardService,publicChipWizardDraft,CHIP_WIZARD_LIMITS} from '../chip-wizard-service.js';
import {requestChipWizardAI,readChipWizardOllamaStream,chipWizardAIDiagnostic} from '../chip-wizard-ai.js';
import {normalizeWizardInterview,normalizeWizardBuild,normalizeWizardSpec,normalizeWizardControls,buildWizardPackage,validateWizardHTML} from '../chip-wizard-package.js';
import {parseChipPackage} from '../chip-package-service.js';
import {submitChip} from '../chip-submission-service.js';

const user={id:'builder-user',email:'builder@example.test',role:'builder',status:'active'};
const controls={name:'Merchant checklist',category:'productivity',pricing_model:'free',price:0,billing_period:'one-time',app_version:'1.0.0',support_contact:'Builder profile support',license:'Builder owns this example and permits review and merchant use.'};
const interview={supported:true,summary:'A merchant-specific checklist stored in the Chip workspace.',questions:[{id:'q1',question:'What should the checklist track?',options:['Opening tasks','Closing tasks']}],limitations:['No connection to POS inventory or orders.'],unsupported_needs:[]};
const html=`<!doctype html><html><head><meta charset="utf-8"><title>Checklist</title><style>body{font:16px system-ui;margin:24px}button{padding:12px}</style></head><body><h1>Checklist</h1><label for="note">Task</label><input id="note"><button id="save" disabled>Save</button><button id="reload" disabled>Reload</button><p id="status" role="status"></p><script src="https://main.opentill.io/chip-sdk/v1.js" crossorigin="anonymous"></script><script>(async()=>{let client,saved={};const note=document.getElementById('note'),save=document.getElementById('save'),reload=document.getElementById('reload'),status=document.getElementById('status');async function load(){saved=await client.getStorage();note.value=saved.note||'';}try{client=await openTILLChip.connect();await load();save.disabled=false;reload.disabled=false;}catch(e){status.textContent=e.message;return;}save.addEventListener('click',async()=>{try{await client.setStorage({...saved,note:note.value});status.textContent='Saved';}catch(e){status.textContent='Save failed. Reload and resolve changes.';}});reload.addEventListener('click',()=>load().catch(e=>status.textContent=e.message));})();</script></body></html>`;
const build={supported:true,kind:'checklist',name:controls.name,short_description:'Save a merchant-specific task checklist.',purpose:'Create and save your own checklist. No live order or inventory access.',instructions:'Add a task, save and reload.',fields:[],starter_items:['Prepare the counter'],calculation:null,limitations:['No live POS order, inventory, payment or external service access.'],unsupported_needs:[]};
function database(){
 const records=new Map([['Builder:builder-1',{id:'builder-1',user_id:user.id,status:'verified'}],['Builder:builder-2',{id:'builder-2',user_id:'other-user',status:'verified'}]]),users=new Map([[user.id,{...user}],['other-user',{...user,id:'other-user'}]]),audits=[],locks=new Map();let serial=0;
 const db={records,users,audits,locks,connections:[]};
 function connection(owner){let snapshot;return{async query(sql,args=[]){
  if(sql.startsWith('SELECT GET_LOCK')){if(locks.has(args[0])&&locks.get(args[0])!==owner)return[[{acquired:0}]];locks.set(args[0],owner);return[[{acquired:1}]];}
  if(sql.startsWith('SELECT RELEASE_LOCK')){if(locks.get(args[0])===owner)locks.delete(args[0]);return[[{released:1}]];}
  if(sql.startsWith('SELECT id,email,role,status'))return[[...(users.has(args[0])?[{...users.get(args[0])}]:[])]];
  if(sql.startsWith('SELECT id,record_json')&&sql.includes('JSON_UNQUOTE')){
   let rows=[...records.entries()].filter(([key])=>key.startsWith(args[0]+':')).map(([,record])=>record);
   rows=sql.includes('$._job.state')?rows.filter(d=>['queued','running'].includes(d._job?.state)):rows.filter(d=>d.builder_id===args[1]);
   return[rows.map(record=>({id:record.id,record_json:JSON.stringify(record)}))];
  }
  if(sql.startsWith('SELECT id,record_json')||sql.startsWith('SELECT record_json')){const row=records.get(args[0]+':'+args[1]);return[[...(row?[{id:row.id,record_json:JSON.stringify(row)}]:[])]];}
  if(sql.startsWith('INSERT INTO entity_records')){if(records.has(args[0]+':'+args[1]))throw Error('Duplicate record');records.set(args[0]+':'+args[1],JSON.parse(args[2]));return[{affectedRows:1}];}
  if(sql.startsWith('UPDATE entity_records')){records.set(args[1]+':'+args[2],JSON.parse(args[0]));return[{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO audit_logs')){audits.push(args);return[{}];}
  throw Error('Unexpected test query '+sql);
 },async beginTransaction(){snapshot=structuredClone(records);},async commit(){snapshot=null;},async rollback(){if(snapshot){records.clear();for(const pair of snapshot)records.set(...pair);snapshot=null;}},release(){}};}
 Object.assign(db,{query:(...args)=>connection('pool').query(...args),getConnection:async()=>{const c=connection(++serial),events=new EventEmitter();c.owner=serial;c.on=events.on.bind(events);c.off=events.off.bind(events);c.emit=events.emit.bind(events);db.connections.push(c);return c;}});return db;
}
function fixture({ai,savePackage,submit,configured=()=>true}={}){
 const db=database(),packages=new Map(),calls=[];
 const save=savePackage||(async(_db,req,builderId,file)=>{const parsed=parseChipPackage(file);const record={id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',builder_id:builderId,status:'ready',sha256:parsed.sha256,launch_url:`https://main.opentill.io/chip-apps/${parsed.sha256}/index.html`};packages.set(record.id,record);return{package:record};});
 const service=createChipWizardService({db,autoRun:false,configured,ai:ai||(async(kind,input)=>{calls.push({kind,input});return structuredClone(kind==='interview'?interview:build);}),savePackage:save,submit:submit||((db,actor,body,ip)=>submitChip(db,actor,body,ip,{packageReader:async(_db,id,{builderId})=>{const p=packages.get(id);assert.equal(p.builder_id,builderId);return p;}}))});
 const request=(extra={},account=user)=>({user:account,ip:'127.0.0.1',body:{builder_id:'builder-1',...extra}});
 const action=(name,extra={},account=user)=>service.handle(name,request(extra,account));
 const start=async()=>{const{draft}=await action('start',{idea:'A small checklist with merchant-specific saved tasks.'});await service.processNext();return(await action('get',{draft_id:draft.id})).draft;};
 const generate=async draft=>{await action('generate',{draft_id:draft.id,answers:[{id:'q1',answer:'Opening tasks'}],fields:controls,public_assets_confirmed:true});await service.processNext();return(await action('get',{draft_id:draft.id})).draft;};
 return{db,service,packages,calls,request,action,start,generate};
}

test('guided draft generates real static package, source/docs, controlled terms and a review-only submission',async()=>{
 const f=fixture(),questions=await f.start();assert.equal(questions.status,'questions_ready');
 const draft=await f.generate(questions);assert.equal(draft.status,'ready');assert.equal(draft.result.validation.runtime_checks,'not_run');assert.equal(draft.result.validation.review_required,true);
 assert.equal(draft.result.fields.price,0);assert.equal(draft.result.fields.logo_url,'');assert.equal(draft.result.files.length,7);assert.ok(draft.result.files.find(x=>x.path==='source.txt').content===draft.result.files.find(x=>x.path==='index.html').content);
 assert.match(draft.result.source_url,/\/source\.html$/);assert.match(draft.result.documentation_url,/\/readme\.html$/);assert.match(draft.result.launch_url,new RegExp(draft.result.package_sha256));
 assert.equal(parseChipPackage({originalname:'chip-app.zip',buffer:Buffer.from(draft.result.download.base64,'base64')}).sha256,draft.result.package_sha256);
 assert.equal(draft.submission_key,undefined);assert.equal(draft._job,undefined);assert.equal(draft.actor_id,undefined);
 const submitted=(await f.action('submit',{draft_id:draft.id,confirmed:true,preview_confirmed:true})).draft;
 assert.equal(submitted.status,'submitted');assert.equal(submitted.submission_status,'submitted');assert.ok(submitted.submission_id);
 const retry=(await f.action('submit',{draft_id:draft.id,confirmed:true,preview_confirmed:true})).draft;assert.equal(retry.submission_id,submitted.submission_id);
 const entries=[...f.db.records.entries()];assert.equal(entries.filter(([key])=>key.startsWith('ChipSubmission:')).length,1);assert.equal(entries.filter(([key])=>key.startsWith('Chip:')).length,0);
 assert.equal(entries.find(([key])=>key.startsWith('ChipSubmission:'))[1].app_tested,undefined);
});

test('all operations require live builder ownership, fresh active role and reject demo/impersonation/admin',async()=>{
 const f=fixture();
 for(const account of [{...user,role:'super_admin'},{...user,is_impersonating:true},{...user,demo_session:true},{...user,id:'other-user'}])await assert.rejects(f.action('start',{idea:'Checklist'},account),{status:403});
 await assert.rejects(f.service.handle('list',{...f.request(),merchantPreview:{}}),{status:403});
 const draft=await f.start();
 await assert.rejects(f.action('get',{builder_id:'builder-2',draft_id:draft.id},{...user,id:'other-user'}),{status:404});
 f.db.users.get(user.id).status='disabled';
 for(const action of ['list','get','save','generate','retry','submit'])await assert.rejects(f.action(action,{draft_id:draft.id}),{status:403});
 f.db.users.get(user.id).status='active';f.db.records.get('Builder:builder-1').is_active=false;
 await assert.rejects(f.action('get',{draft_id:draft.id}),{status:403});
});

test('partial saves persist, ready edits require regeneration, and client metadata cannot escalate scope',async()=>{
 const f=fixture(),d=await f.start();
 const saved=(await f.action('save',{draft_id:d.id,answers:[{id:'q1',answer:''}],fields:{name:'',support_contact:'',license:''}})).draft;assert.equal(saved.answers[0].answer,'');
 await assert.rejects(f.action('generate',{draft_id:d.id,public_assets_confirmed:true}),{status:422});
 await assert.rejects(f.action('save',{draft_id:d.id,fields:{feature_flags:['payments']}}),{status:400});
 await assert.rejects(f.action('generate',{draft_id:d.id,fields:controls,answers:[{id:'q1',answer:'tasks'}]}),{status:400});
 const ready=await f.generate(d);const edited=(await f.action('save',{draft_id:d.id,fields:{name:'Changed checklist'}})).draft;
 assert.equal(edited.status,'questions_ready');assert.equal(edited.result,undefined);assert.equal(edited.public_assets_confirmed,false);assert.equal(f.packages.size,1);
 await assert.rejects(f.action('submit',{draft_id:d.id,confirmed:true,preview_confirmed:true}),{status:409});assert.ok(ready.result.package_id);
});

test('unsupported integrations require explicit reduced scope and cannot become ready from unsupported output',async()=>{
 const f=fixture({ai:async kind=>kind==='interview'?{...interview,supported:false,unsupported_needs:['Live inventory API is not available.']}: {supported:false,unsupported_needs:['Live inventory API']}}),draft=await f.start();
 const body={draft_id:draft.id,answers:[{id:'q1',answer:'Keep live inventory'}],fields:controls,public_assets_confirmed:true};
 await assert.rejects(f.action('generate',body),{status:409});
 await f.action('generate',{...body,supported_scope_confirmed:true});await f.service.processNext();const failed=(await f.action('get',{draft_id:draft.id})).draft;
 assert.equal(failed.status,'failed');assert.match(failed.error,/unsupported platform integration/);assert.equal(f.packages.size,0);
});

test('interrupted running calls require explicit retry and are not charged or invoked again automatically',async()=>{
 const f=fixture(),{draft}=await f.action('start',{idea:'Checklist'});const record=f.db.records.get('BuilderChipDraft:'+draft.id);record._job.state='running';record._job.started_at=new Date().toISOString();
 await f.service.processNext();const interrupted=(await f.action('get',{draft_id:draft.id})).draft;assert.equal(interrupted.status,'interrupted');assert.equal(f.calls.length,0);
 const budget=[...f.db.records.values()].find(x=>x.day);assert.equal(budget.count,1);
 await f.action('retry',{draft_id:draft.id});await f.service.processNext();assert.equal(f.calls.length,1);assert.equal((await f.action('get',{draft_id:draft.id})).draft.status,'questions_ready');
 assert.equal([...f.db.records.values()].find(x=>x.day).count,2);
});

test('daily budgets persist and duplicate queue requests cannot spend or launch concurrently',async()=>{
 const f=fixture(),{draft}=await f.action('start',{idea:'Checklist'});
 await assert.rejects(f.action('start',{idea:'Another checklist'}),{status:409});
 await assert.rejects(f.action('retry',{draft_id:draft.id}),{status:409});
 await f.service.processNext();
 const budget=[...f.db.records.values()].find(x=>x.day);budget.count=CHIP_WIZARD_LIMITS.global_daily_jobs;
 await assert.rejects(f.action('start',{idea:'New draft'}),{status:429});
 budget.count=1;budget.builders['builder-1']=CHIP_WIZARD_LIMITS.builder_daily_jobs;
 await assert.rejects(f.action('generate',{draft_id:draft.id,fields:controls,answers:[{id:'q1',answer:'tasks'}],public_assets_confirmed:true}),{status:429});
 assert.equal(f.calls.length,1);
});

test('global worker lock prevents a second service from making an overlapping AI request',async()=>{
 let release;const pending=new Promise(resolve=>release=resolve),f=fixture({ai:async()=>{await pending;return interview;}});
 await f.action('start',{idea:'Checklist'});const first=f.service.processNext();await new Promise(resolve=>setImmediate(resolve));
 const second=createChipWizardService({db:f.db,autoRun:false,configured:()=>true,ai:()=>assert.fail('second model call')});assert.equal(await second.processNext(),false);
 release();assert.equal(await first,true);assert.equal(f.db.locks.size,0);
});

test('revocation during generation prevents attaching or submitting generated content',async()=>{
 const f=fixture();const draft=await f.start();
 const second=createChipWizardService({db:f.db,autoRun:false,configured:()=>true,ai:async()=>{f.db.users.get(user.id).role='customer';return build;},savePackage:()=>assert.fail('revoked user cannot upload')});
 await f.action('generate',{draft_id:draft.id,fields:controls,answers:[{id:'q1',answer:'tasks'}],public_assets_confirmed:true});await second.processNext();
 const stored=f.db.records.get('BuilderChipDraft:'+draft.id);assert.equal(stored.status,'failed');assert.equal(stored.result,null);assert.equal(f.packages.size,0);
});

test('uncertain submission uses its same idempotency key and get reconciles a committed submission',async()=>{
 const f=fixture();const draft=await f.generate(await f.start());let key;
 const second=createChipWizardService({db:f.db,autoRun:false,configured:()=>true,submit:async(db,actor,body)=>{key=body.submission_key;await submitChip(db,actor,body,null,{packageReader:async()=>f.packages.get(body.package_id)});throw Error('network secret provider details');}});
 await assert.rejects(second.handle('submit',f.request({draft_id:draft.id,confirmed:true,preview_confirmed:true})),{status:503});
 const result=(await f.action('get',{draft_id:draft.id})).draft;assert.equal(result.status,'submitted');assert.equal(result.submission_id,key);assert.equal(result.error,null);
 assert.equal([...f.db.records.keys()].filter(x=>x.startsWith('ChipSubmission:')).length,1);
});

test('malformed model data fails safely without packages and obvious secrets are refused in requests/output',async()=>{
 const f=fixture({ai:async()=>({summary:'private internal details',questions:[],api_key:'sk-'+ 'x'.repeat(30)})});
 await assert.rejects(f.action('start',{idea:'Use sk-'+ 'x'.repeat(30)}),{status:400});
 const{draft}=await f.action('start',{idea:'Checklist'});await f.service.processNext();const result=(await f.action('get',{draft_id:draft.id})).draft;
 assert.equal(result.status,'failed');assert.doesNotMatch(result.error,/private internal|sk-/);assert.equal(f.packages.size,0);
 assert.throws(()=>normalizeWizardBuild({...build,purpose:'Bearer '+ 'a'.repeat(40)}),{status:422});
});

test('static validation parses without running generated scripts and rejects remote/code execution paths',()=>{
 delete globalThis.__chip_wizard_executed;
 const parsed=validateWizardHTML(html.replace('(async()=>{','(async()=>{globalThis.__chip_wizard_executed=true;'));
 assert.equal(globalThis.__chip_wizard_executed,undefined);assert.equal(parsed.runtime_checks,'not_run');
 for(const candidate of [html.replace('let client','const = invalid; let client'),html.replace("status.textContent='Saved'","fetch('https://evil.example')"),html.replace("status.textContent='Saved'","eval('1')"),html.replace("status.textContent='Saved'","new Function('return 1')()"),html.replace('id="save"','id="save" onclick="alert(1)"'),html.replace('</head>','<iframe src="https://evil.example"></iframe></head>'),html.replace('https://main.opentill.io/chip-sdk/v1.js','https://evil.example/app.js'),html.replace("status.textContent='Saved'","document.body.innerHTML=note.value"),html.replace('client.setStorage','client.fakeStorage')])assert.throws(()=>validateWizardHTML(candidate),{status:422});
});

test('pricing and version use backend limits; default artwork and escaped docs cannot grant included or script rights',()=>{
 for(const value of [{...controls,price:0.001,pricing_model:'one-time'},{...controls,pricing_model:'INCLUDED'},{...controls,pricing_model:'subscription',price:10,billing_period:'one-time'},{...controls,app_version:'01.0.0'}])assert.throws(()=>normalizeWizardControls(value));
 const result=buildWizardPackage({...build,purpose:'<script>leak()</script>'},controls),docs=result.files.find(x=>x.path==='readme.html').content;
 assert.match(docs,/&lt;script&gt;leak\(\)&lt;\/script&gt;/);assert.equal(result.fields.logo_url,'');assert.equal(result.fields.app_tested,undefined);assert.equal(result.fields.price,0);
 assert.equal(parseChipPackage(result.file).files.get('source.txt').toString(),parseChipPackage(result.file).files.get('index.html').toString());
 assert.equal(normalizeWizardInterview({...interview,questions:[{...interview.questions[0],options:[]}]}).questions[0].options,undefined);
});

test('provider requests are fixed-origin bounded JSON with existing config and no automatic fallback',async()=>{
 let seen;
 const response=await requestChipWizardAI('interview',{idea:'Checklist'},{env:{MARKETING_AI_PROVIDER:'ollama',OLLAMA_MARKETING_MODEL:'qwen3:4b',OPENAI_API_KEY:'do-not-send'},fetchImpl:async(url,options)=>{seen={url,options};return new Response(JSON.stringify({done:true,message:{content:JSON.stringify(interview)}}));}});
 assert.equal(response.summary,interview.summary);assert.equal(seen.url,'http://127.0.0.1:11434/api/chat');assert.equal(seen.options.headers.Authorization,undefined);assert.equal(seen.options.redirect,'error');assert.equal(JSON.parse(seen.options.body).options.num_predict,650);
 await assert.rejects(requestChipWizardAI('generate',{}, {env:{},fetchImpl:()=>assert.fail('must not request')}),{status:503});
 for(const payload of [{done:true,done_reason:'length',message:{content:JSON.stringify(build)}},{done:true,message:{content:'not json'}}])await assert.rejects(requestChipWizardAI('generate',{}, {env:{MARKETING_AI_PROVIDER:'ollama'},fetchImpl:async()=>new Response(JSON.stringify(payload))}),{status:503});
 await assert.rejects(requestChipWizardAI('generate',{}, {env:{OPENAI_API_KEY:'private-key'},fetchImpl:async()=>new Response('private upstream credentials',{status:401})}),error=>error.status===503&&!/private-key|credentials/.test(error.message));
 await assert.rejects(requestChipWizardAI('generate',{}, {env:{MARKETING_AI_PROVIDER:'ollama'},fetchImpl:async()=>new Response(' '.repeat(300000))}),{status:503});
});

test('submission failure before commit survives service reconstruction with the same package, key and confirmed preview',async()=>{
 const f=fixture(),ready=await f.generate(await f.start());let originalBody;
 const failed=createChipWizardService({db:f.db,autoRun:false,configured:()=>true,submit:async(_db,_user,body)=>{originalBody=structuredClone(body);throw Error('provider unreachable');}});
 await assert.rejects(failed.handle('submit',f.request({draft_id:ready.id,confirmed:true,preview_confirmed:true})),{status:503});
 const stored=f.db.records.get('BuilderChipDraft:'+ready.id);assert.equal(stored.status,'submitting');assert.equal(stored.preview_confirmed,true);assert.ok(stored.submission_confirmed_at);
 assert.equal((await f.action('get',{draft_id:ready.id})).draft.status,'submitting');
 const rebuilt=createChipWizardService({db:f.db,autoRun:false,configured:()=>true,submit:async(db,actor,body)=>{assert.deepEqual(body,originalBody);return submitChip(db,actor,body,null,{packageReader:async()=>f.packages.get(body.package_id)});}});
 const completed=await rebuilt.handle('submit',f.request({draft_id:ready.id,confirmed:true,preview_confirmed:true}));assert.equal(completed.draft.status,'submitted');assert.equal(completed.draft.submission_id,originalBody.submission_key);
 assert.equal([...f.db.records.keys()].filter(key=>key.startsWith('ChipSubmission:')).length,1);
});

test('combined context limit fails before reserving budget; unauthenticated requests and missing confirmations fail closed',async()=>{
 const f=fixture();await assert.rejects(f.service.handle('list',{body:{builder_id:'builder-1'}}),{status:401});
 await assert.rejects(f.action('start',{idea:'x'.repeat(3500)}),error=>error.status===400&&/Shorten/.test(error.message));assert.equal(f.db.records.size,2);
 const draft=await f.start(),budget=()=>[...f.db.records.values()].find(x=>x.day).count;
 assert.equal(budget(),1);
 await assert.rejects(f.action('generate',{draft_id:draft.id,fields:controls,answers:[{id:'q1',answer:'漢'.repeat(1500)}],public_assets_confirmed:true}),error=>error.status===400&&/Shorten/.test(error.message));assert.equal(budget(),1);
 const ready=await f.generate(draft);await assert.rejects(f.action('submit',{draft_id:ready.id,confirmed:true}),{status:400});
});

test('local streaming accepts split NDJSON and UTF-8 boundaries while exposing only safe progress metrics',async()=>{
 const expected={...interview,summary:'Français العربية checklist'},json=JSON.stringify(expected),middle=Math.floor(json.length/2);
 const ndjson=JSON.stringify({message:{content:json.slice(0,middle)},done:false})+'\n'+JSON.stringify({message:{content:json.slice(middle)},done:false})+'\n'+JSON.stringify({message:{content:''},done:true,done_reason:'stop',eval_count:123,eval_duration:9000000000})+'\n';
 const bytes=Buffer.from(ndjson),parts=[];for(let i=0;i<bytes.length;i+=17)parts.push(bytes.subarray(i,i+17));
 const progress=[],diagnostics=[];
 const result=await requestChipWizardAI('interview',{idea:'Checklist'},{env:{MARKETING_AI_PROVIDER:'ollama'},onProgress:value=>progress.push(value),onDiagnostic:value=>diagnostics.push(value),fetchImpl:async(_url,options)=>{assert.equal(JSON.parse(options.body).stream,true);return new Response(new ReadableStream({start(controller){for(const part of parts)controller.enqueue(part);controller.close();}}));}});
 assert.deepEqual(result,expected);assert.ok(progress.length);assert.deepEqual(Object.keys(progress[0]).sort(),['elapsed_ms','received_characters']);assert.equal(diagnostics[0].category,'complete');assert.equal(diagnostics[0].output_tokens,123);assert.equal(diagnostics[0].eval_duration_ns,9000000000);assert.equal(JSON.stringify(diagnostics).includes('العربية'),false);
});

test('streaming refuses incomplete, oversized and error frames without leaking provider content',async()=>{
 for(const [body,category] of [[JSON.stringify({message:{content:'{}'},done:false})+'\n','incomplete_stream'],['not json\n','invalid_json'],[JSON.stringify({error:'secret upstream path and key'})+'\n','provider_stream'],[JSON.stringify({message:{content:'x'.repeat(70000)},done:true})+'\n','oversized'],[JSON.stringify({message:{content:'{}'},done:true,done_reason:'length'})+'\n','truncated']]){
  const diagnostics=[];await assert.rejects(requestChipWizardAI('interview',{idea:'Checklist'},{env:{MARKETING_AI_PROVIDER:'ollama'},onDiagnostic:value=>diagnostics.push(value),fetchImpl:async()=>new Response(body)}),error=>error.status===503&&error.ai_diagnostic===category&&!/secret|upstream path/.test(error.message));
  assert.equal(diagnostics[0].category,category);assert.doesNotMatch(JSON.stringify(diagnostics),/secret|upstream path/);
 }
});

test('fetch diagnostics classify Node transport failures from safe codes, never raw errors or credentials',async()=>{
 for(const [code,category]of [['UND_ERR_HEADERS_TIMEOUT','headers_timeout'],['UND_ERR_BODY_TIMEOUT','body_timeout'],['ECONNRESET','network']]){
  const diagnostics=[];await assert.rejects(requestChipWizardAI('interview',{idea:'Checklist'},{env:{MARKETING_AI_PROVIDER:'ollama',OPENAI_API_KEY:'SECRET_VALUE'},onDiagnostic:value=>diagnostics.push(value),fetchImpl:async()=>{throw Object.assign(new TypeError('SECRET_VALUE private provider details'),{cause:{code,message:'private details'}});}}),error=>error.status===503&&error.ai_diagnostic===category&&!error.message.includes('SECRET_VALUE'));
  assert.equal(diagnostics[0].category,category);assert.doesNotMatch(JSON.stringify(diagnostics),/SECRET_VALUE|private/);
 }
 assert.deepEqual(chipWizardAIDiagnostic({name:'TimeoutError',message:'private'}),{category:'timeout'});
});

test('compact app specs reject raw code and silently ignored fields or unsafe calculator definitions',()=>{
 const number=id=>({id,label:id,type:'number'}),calculator={...build,kind:'calculator',fields:[number('value'),number('rate')],starter_items:[],calculation:{operation:'percentage',inputs:['value','rate']}};
 assert.equal(normalizeWizardSpec(calculator).kind,'calculator');assert.equal(normalizeWizardBuild(calculator).validation.generation_mode,'reviewed_template');
 for(const candidate of [{...build,html:'<script>evil()</script>'},{...build,kind:'scheduler'},{...build,fields:[{id:'note',label:'Note',type:'text'}]},{...calculator,calculation:{operation:'eval',inputs:['value','rate']}},{...calculator,calculation:{operation:'sum',inputs:['value','value']}},{...calculator,calculation:{operation:'sum',inputs:['value','other']}},{...calculator,fields:[...calculator.fields,number('unused')]},{...build,kind:'records',fields:[{id:'constructor',label:'Bad',type:'text'}],starter_items:[]},{...build,kind:'records',fields:[{id:'choice',label:'Choice',type:'select',options:['A','A']}],starter_items:[]}])assert.throws(()=>normalizeWizardSpec(candidate),{status:422});
 assert.equal(normalizeWizardBuild({...build,name:'TODO checklist'}).name,'TODO checklist');
});

test('worker failure audits use only an allowlisted diagnostic enum and suggest a smaller complete version after truncation',async()=>{
 const f=fixture({ai:async()=>{throw Object.assign(Error('private prompt secret in raw error'),{code:'chip_wizard_ai_failed',ai_diagnostic:'truncated'});}}),{draft}=await f.action('start',{idea:'Checklist'});
 await f.service.processNext();const result=(await f.action('get',{draft_id:draft.id})).draft;assert.match(result.error,/Simplify the first version/);assert.doesNotMatch(result.error,/private prompt/);
 const log=f.db.audits.find(row=>row[1]==='chip.wizard.step_failed');assert.deepEqual(JSON.parse(log[5]),{kind:'interview',reason:'truncated'});assert.doesNotMatch(JSON.stringify(log),/private prompt secret/);
});

test('unknown inherited action names are rejected and cannot invoke object prototype methods',async()=>{
 const f=fixture();for(const action of ['constructor','toString','__proto__','hasOwnProperty','delete'])await assert.rejects(f.action(action),{status:404});assert.equal(f.db.records.size,2);
});

test('loss of worker lock connection aborts the AI and requires explicit retry without package creation',async()=>{
 let calls=0;
 const f=fixture({ai:async(_kind,_input,{signal})=>{calls++;return new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});}});
 const{draft}=await f.action('start',{idea:'Checklist'}),processing=f.service.processNext();await new Promise(resolve=>setImmediate(resolve));
 const owner=f.db.locks.get('opentill:chip-wizard-worker-v1'),connection=f.db.connections.find(c=>c.owner===owner);assert.ok(connection);connection.emit('error',Error('private database transport details'));
 await processing;const result=(await f.action('get',{draft_id:draft.id})).draft;assert.equal(result.status,'interrupted');assert.match(result.error,/retry explicitly/);assert.doesNotMatch(result.error,/private database/);
 await f.service.processNext();assert.equal(calls,1);assert.equal(f.packages.size,0);
 const log=f.db.audits.find(row=>row[1]==='chip.wizard.step_failed');assert.equal(JSON.parse(log[5]).reason,'lock_lost');
});

test('operational instructions are platform-derived and never repeat inaccurate model reset advice',()=>{
 const wrong='Clear all tasks automatically for the next day.',result=buildWizardPackage({...build,instructions:wrong},controls);
 const spec=JSON.parse(result.files.find(file=>file.path==='chip-spec.json').content);
 assert.match(spec.instructions,/Reset completion unchecks every task without deleting it/);assert.match(spec.instructions,/reset is manual, never scheduled/);
 assert.match(result.fields.setup_instructions,/Save changes/);
 for(const file of result.files)assert.equal(file.content.includes(wrong),false,file.path);
 assert.throws(()=>normalizeWizardSpec({...build,supported:true,unsupported_needs:['POS integration']}),error=>error.status===422&&error.code==='chip_wizard_unsupported');
});
