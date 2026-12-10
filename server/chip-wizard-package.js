import crypto from 'node:crypto';
import {parse as parseJavaScript} from 'acorn';
import {z} from 'zod';
import {fail} from './workflow-store.js';
import {normalizeChipAppVersion} from '../shared/chip-app-policy.js';
import {cleanSubmission} from './chip-submission-service.js';
import {chipDeploymentZip} from './chip-deployment-service.js';
import {renderChipWizardTemplate} from './chip-wizard-template.js';

const categories=['payment','inventory','reporting','integration','productivity','security','customization','other'];
const line=max=>z.string().trim().min(1).max(max),lines=z.array(line(700)).max(12);
const question=z.object({id:line(40).regex(/^[a-zA-Z0-9_-]+$/),question:line(350),options:z.array(line(150)).min(2).max(4).optional()}).strict();
const interviewSchema=z.object({supported:z.boolean(),summary:line(1200),questions:z.array(question).min(1).max(3),limitations:lines,unsupported_needs:lines}).strict();
const specField=z.object({id:line(24).regex(/^[a-z][a-z0-9_]{0,23}$/),label:line(60),type:z.enum(['text','textarea','number','date','select','checkbox']),options:z.array(line(60)).min(2).max(8).optional()}).strict();
const buildSchema=z.object({supported:z.boolean(),kind:z.enum(['checklist','notes','records','calculator']),name:line(120),short_description:line(100),purpose:line(600),instructions:line(600),fields:z.array(specField).max(6),starter_items:z.array(line(100)).max(6),calculation:z.object({operation:z.enum(['sum','subtract','multiply','divide','percentage']),inputs:z.array(line(24)).min(2).max(6)}).strict().nullable(),limitations:z.array(line(300)).max(6),unsupported_needs:z.array(line(300)).max(6)}).strict();
const controlSchema=z.object({name:z.string().trim().max(120).optional(),category:z.enum(categories).optional(),pricing_model:z.enum(['free','one-time','subscription','freemium']),price:z.number().finite().min(0).max(1000000),billing_period:z.enum(['one-time','monthly','yearly']),app_version:line(64),support_contact:line(300),license:line(1000)}).strict();
const secret=/\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9_.-]{24,}/i;
const unsafe=(status,message,code='chip_wizard_validation')=>fail(status,message,code);
const checked=(schema,value,message)=>{const result=schema.safeParse(value);if(!result.success)throw unsafe(422,message);if(secret.test(JSON.stringify(result.data)))throw unsafe(422,'The generated content appears to include credentials. It was not published.');return result.data;};
export function normalizeWizardInterview(value){
 if(value&&Array.isArray(value.questions))value={...value,questions:value.questions.map(q=>q&&Array.isArray(q.options)&&q.options.length===0?Object.fromEntries(Object.entries(q).filter(([key])=>key!=='options')):q)};
 const result=checked(interviewSchema,value,'The AI interview was incomplete or invalid. Retry the questions.');
 if(new Set(result.questions.map(q=>q.id)).size!==result.questions.length)throw unsafe(422,'The AI returned duplicate question identifiers. Retry the questions.');return result;
}
export function normalizeWizardControls(value){
 const data=checked(controlSchema,value,'Complete the Chip price, billing interval, version, support contact and distribution terms.');
 normalizeChipAppVersion(data.app_version);
 if(Math.abs(data.price*100-Math.round(data.price*100))>0.000001||data.pricing_model==='free'&&data.price!==0||data.pricing_model!=='free'&&data.price<=0||data.pricing_model==='subscription'&&data.billing_period==='one-time')throw unsafe(400,'Set a valid USD price with at most two decimals and an appropriate billing interval.');
 if(['free','one-time'].includes(data.pricing_model))data.billing_period='one-time';
 return data;
}
export function normalizeWizardAnswers(value,questions){
 if(!Array.isArray(value)||value.length>3)throw unsafe(400,'Answer the displayed wizard questions.');
 const ids=new Set(questions.map(q=>q.id)),seen=new Set();
 const result=value.map(answer=>{if(!answer||typeof answer!=='object'||Array.isArray(answer)||Object.keys(answer).some(k=>!['id','answer'].includes(k))||!ids.has(answer.id)||seen.has(answer.id)||typeof answer.answer!=='string'||!answer.answer.trim()||answer.answer.trim().length>2000)throw unsafe(400,'Use one answer of at most 2000 characters for each displayed question.');seen.add(answer.id);return{id:answer.id,answer:answer.answer.trim()};});
 if(result.length!==questions.length)throw unsafe(400,'Answer every displayed question before building.');
 if(secret.test(JSON.stringify(result)))throw unsafe(400,'Do not include keys or credentials in wizard answers.');return result;
}
function attributes(text){
 const result={};const pattern=/([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s'"=<>`]+)))?/g;let match;
 while((match=pattern.exec(text))){const key=match[1].toLowerCase();if(Object.hasOwn(result,key))throw unsafe(422,'The generated HTML contains duplicate attributes.');result[key]=match[2]??match[3]??match[4]??'';}return result;
}
const blockedIdentifiers=new Set(['eval','Function','fetch','XMLHttpRequest','WebSocket','EventSource','Worker','SharedWorker','importScripts','localStorage','sessionStorage','indexedDB','parent','top','opener']);
const blockedProperties=new Set(['__proto__','prototype','constructor','innerHTML','outerHTML','insertAdjacentHTML','write','writeln','cookie','localStorage','sessionStorage','indexedDB','parent','top','opener','location']);
export function validateWizardHTML(html){
 if(typeof html!=='string'||Buffer.byteLength(html)>100000||!/<html\b/i.test(html)||!/<body\b/i.test(html)||!/<\/html\s*>\s*$/i.test(html.trim()))throw unsafe(422,'The AI did not produce a complete bounded HTML app. Retry the build.');
 if(secret.test(html))throw unsafe(422,'The generated app appears to contain credentials.');
 const scripts=[];let sdk=false;const tag=/<([a-z][a-z0-9:-]*)(\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\s*\/?\s*>/gi;let match;
 while((match=tag.exec(html))){const name=match[1].toLowerCase(),attrs=attributes(match[2]||'');
  if(['iframe','frame','frameset','object','embed','base','link','form','audio','video','source'].includes(name)||name==='meta'&&Object.hasOwn(attrs,'http-equiv'))throw unsafe(422,'The generated app requires an unsupported frame, form, asset or document policy.');
  for(const[key,value]of Object.entries(attrs)){
   if(/^on/i.test(key)||['srcdoc','srcset','action','formaction','xlink:href'].includes(key))throw unsafe(422,'The generated app contains unsupported inline handlers or navigation.');
   if(['src','href'].includes(key)){
    if(name==='script'&&key==='src'&&value==='https://main.opentill.io/chip-sdk/v1.js'&&attrs.crossorigin==='anonymous'){sdk=true;continue;}
    if(name==='a'&&key==='href'&&/^#[A-Za-z][A-Za-z0-9_-]*$/.test(value))continue;
    if(name==='img'&&key==='src'&&/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(value)&&value.length<50000)continue;
    throw unsafe(422,'Generated apps must be self-contained; only the official SDK and inline image assets are allowed.');
   }
   if(key==='style'&&/url\s*\(|@import/i.test(value))throw unsafe(422,'Remote styles and fonts are not supported in generated apps.');
  }
 }
 for(const style of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi))if(/url\s*\(|@import/i.test(style[1]))throw unsafe(422,'External CSS assets are not supported.');
 for(const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
  const attrs=attributes(script[1]);if(attrs.src){if(script[2].trim())throw unsafe(422,'The SDK script must not include inline code.');continue;}
  if(attrs.type&&!['text/javascript','application/javascript'].includes(attrs.type))throw unsafe(422,'Use ordinary inline JavaScript for this generated app.');
  if(script[2].trim())scripts.push(script[2]);
 }
 if(!sdk||!scripts.length)throw unsafe(422,'The app must load and connect to the official Chip SDK.');
 const calls={connect:false,getStorage:false,setStorage:false};let nodes=0;
 const visit=node=>{
  if(!node||typeof node!=='object')return;if(++nodes>30000)throw unsafe(422,'The generated app is too complex for this wizard.');
  if(node.type==='ImportExpression'||node.type==='ImportDeclaration'||node.type==='ExportNamedDeclaration'||node.type==='ExportDefaultDeclaration'||node.type==='WithStatement')throw unsafe(422,'Generated app code must be self-contained and cannot load or execute other code.');
  if(node.type==='Identifier'&&blockedIdentifiers.has(node.name))throw unsafe(422,'The generated app requests unsupported browser or network access.');
  if(node.type==='MemberExpression'){
   const prop=node.computed?node.property?.value:node.property?.name;
   if(blockedProperties.has(prop)||blockedIdentifiers.has(prop))throw unsafe(422,'The generated app uses an unsupported DOM or storage operation.');
  }
  if(node.type==='CallExpression'){
   const prop=node.callee?.type==='MemberExpression'?(node.callee.computed?node.callee.property?.value:node.callee.property?.name):null;
   if(Object.hasOwn(calls,prop)){const object=node.callee.object;const sdk=object?.type==='Identifier'&&object.name==='openTILLChip'||object?.type==='MemberExpression'&&!object.computed&&object.object?.name==='window'&&object.property?.name==='openTILLChip';if(prop!=='connect'||sdk)calls[prop]=true;}
   if(node.callee?.type==='Identifier'&&['setTimeout','setInterval'].includes(node.callee.name)&&typeof node.arguments[0]?.value==='string')throw unsafe(422,'Generated apps cannot execute code strings.');
   if(prop==='createElement'&&['script','iframe','object','embed','form','link'].includes(node.arguments[0]?.value))throw unsafe(422,'Dynamic executable elements are not supported.');
  }
  for(const[key,value]of Object.entries(node))if(!['start','end','loc'].includes(key))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
 };
 for(const source of scripts){let ast;try{ast=parseJavaScript(source,{ecmaVersion:'latest',sourceType:'script'});}catch{throw unsafe(422,'The generated JavaScript has a syntax error. Retry the build.');}visit(ast);}
 if(!Object.values(calls).every(Boolean))throw unsafe(422,'The generated app must connect, read storage and save through the official SDK.');
 return {static_checks:['HTML structure and size','JavaScript syntax parsed without execution','Official SDK and storage calls present','Restricted assets and blocked browser APIs','No obvious credential patterns'],runtime_checks:'not_run',review_required:true};
}
export function wizardTemplateInstructions(kind){
 const steps={
  checklist:'Add or edit tasks, check completed tasks, or remove tasks you no longer need. Reset completion unchecks every task without deleting it; reset is manual, never scheduled.',
  notes:'Enter a title and note, then choose Add note. Use Edit or Remove to change existing notes.',
  records:'Fill every configured field with a valid value; a checkbox may remain unchecked. Choose Add record, then use Edit or Remove for existing records. Data is entered manually.',
  calculator:'Enter all configured numbers and choose Calculate. The app uses its configured arithmetic operation; it does not look up live prices or send payments. Save changes retains the input numbers.'
 };
 return steps[kind]+' Choose Save changes to persist applied changes. Reload saved data returns to the last saved version and asks before discarding unsaved changes.';
}
export function normalizeWizardSpec(value){
 if(value?.supported===false)throw unsafe(422,'This idea needs behavior outside the supported checklist, notes, manual records or simple calculator templates. Refine the scope or use manual Chip submission for a separately reviewed integration.','chip_wizard_unsupported');
 const result=checked(buildSchema,value,'The AI returned an incomplete or invalid template specification. Retry the build.');
 if(result.unsupported_needs.length)throw unsafe(422,'This idea still needs an unsupported platform integration. Refine the answers to a supported standalone workflow.','chip_wizard_unsupported');
 if(new Set(result.fields.map(field=>field.id)).size!==result.fields.length)throw unsafe(422,'The app specification contains duplicate field identifiers.');
 for(const field of result.fields){
  if(['constructor','prototype','__proto__'].includes(field.id))throw unsafe(422,'The app specification contains an unsupported field identifier.');
  if(field.type==='select'&&!field.options||field.type!=='select'&&field.options||field.options&&new Set(field.options).size!==field.options.length)throw unsafe(422,'Use unique choices only for select fields.');
 }
 if(['checklist','notes'].includes(result.kind)&&(result.fields.length||result.calculation)||result.kind==='notes'&&result.starter_items.length)throw unsafe(422,'The chosen template cannot use the specified extra fields or calculations.');
 if(result.kind==='records'&&(!result.fields.length||result.calculation||result.starter_items.length))throw unsafe(422,'The records template requires manual fields and cannot perform calculations.');
 if(result.kind==='calculator'){
  const calc=result.calculation;if(result.fields.length<2||result.fields.some(field=>field.type!=='number')||!calc||result.starter_items.length||new Set(calc.inputs).size!==calc.inputs.length||calc.inputs.some(id=>!result.fields.some(field=>field.id===id))||calc.inputs.length!==result.fields.length||['subtract','divide','percentage'].includes(calc.operation)&&calc.inputs.length!==2)throw unsafe(422,'Choose numeric calculator fields and a supported arithmetic operation using all inputs.');
 }
 return {...result,instructions:wizardTemplateInstructions(result.kind)};
}
export function normalizeWizardBuild(value){
 const spec=normalizeWizardSpec(value),html=renderChipWizardTemplate(spec),validation=validateWizardHTML(html);
 const behavior={checklist:'Add, edit, check and remove manually entered tasks. Manual Reset completion unchecks tasks without deleting them.',notes:'Create and maintain titled notes.',records:'Create and maintain manually entered records using the configured fields.',calculator:'Calculate a numeric result from manually entered numbers using the selected arithmetic operation.'}[spec.kind];
 const limits=[...spec.limitations,'Uses a reviewed static '+spec.kind+' template. All data is entered manually; no live POS or external-provider connection is included.'];
 const description=spec.purpose+'\n\n'+behavior+'\n\n'+limits.join('\n');
 const setup=spec.instructions+'\nOpen the activated Chip, wait for the workspace connection, enter your own data, then use Save and Reload. No external account or server setup is included.';
 const docs=[spec.purpose,behavior,'Configured template: '+spec.kind,'Fields: '+(spec.fields.map(field=>field.label+' ('+field.type+')').join(', ')||'Standard template fields'),spec.calculation?'Calculation: '+spec.calculation.operation+'; input order: '+spec.calculation.inputs.join(', '):'',spec.instructions,'Save writes this merchant/Chip workspace only. Reload retrieves the latest saved state. If another session changed it, resolve the conflict before saving again.','Generated from a reviewed static template and this package’s chip-spec.json; it is not arbitrary AI-authored JavaScript.'].filter(Boolean).join('\n\n');
 const plan='Review this exact package in the isolated preview. '+behavior+' Verify input validation, add/edit/delete where available, save, reload and competing-session conflicts. Check the configured fields and labels against the approved idea. Check small-screen and keyboard use. '+(spec.kind==='calculator'?'Check known arithmetic examples, nonnumeric input, division by zero and non-finite results. ':'')+'No runtime tests have been run automatically by this generation step.';
 return {...spec,spec,html,description,category:'productivity',setup_instructions:setup,documentation:docs,test_plan:plan,limitations:limits,validation:{...validation,generation_mode:'reviewed_template',template:spec.kind}};
}

const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const page=(title,body)=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>body{max-width:900px;margin:40px auto;padding:0 24px;font:16px/1.6 system-ui;color:#14223a}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef3f8;padding:20px;border-radius:12px}a{color:#0369a1}</style></head><body>${body}</body></html>`;
export function buildWizardPackage(generated,controls){
 const fields=normalizeWizardControls(controls),result=normalizeWizardBuild({...generated,...(fields.name?{name:fields.name}:{})}),name=result.name;
 const listing={name,short_description:result.short_description,description:result.description,category:fields.category||result.category,app_version:fields.app_version,setup_instructions:result.setup_instructions,pricing_model:fields.pricing_model,price:fields.price,billing_period:fields.billing_period,demo_url:'',logo_url:'',keywords:[]};
 // URLs are placeholders only for local schema checking. Actual submission URLs are filled exclusively from the saved package.
 cleanSubmission({...listing,repository_url:'https://main.opentill.io/chip-apps/check/source.html',documentation_url:'https://main.opentill.io/chip-apps/check/readme.html',hosting_type:'platform'},{requireSetup:true});
 const notes=`${name}\nVersion: ${fields.app_version}\n\n${result.documentation}\n\nMERCHANT SETUP\n${result.setup_instructions}\n\nSUPPORT\n${fields.support_contact}\n\nDISTRIBUTION TERMS PROVIDED BY BUILDER\n${fields.license}\n\nDATA AND LIMITATIONS\nApp data is stored in openTILL's isolated merchant/Chip JSON storage (64 KiB maximum). This package does not grant access to POS orders, customer records, payments or wallet credentials.\n${result.limitations.join('\n')}\n\nVALIDATION\nStatic checks only; no browser workflow or merchant authorization test has been performed by this generator. Platform review and testing are required before publication.\n\nVERSION NOTES\nInitial generated review candidate.\n`;
 const files=new Map([['index.html',Buffer.from(result.html)],['source.txt',Buffer.from(result.html)],['source.html',Buffer.from(page(name+' source',`<h1>${escape(name)} source</h1><p>This is the exact source of the immutable generated single-file app; it is not a GitHub repository.</p><p><a href="./source.txt">Full source text</a> | <a href="./readme.html">Documentation</a></p><pre>${escape(result.html)}</pre>`))],['readme.html',Buffer.from(page(name+' documentation',`<h1>${escape(name)} documentation</h1><pre>${escape(notes)}</pre><p><a href="./source.html">Source</a> | <a href="./test-plan.txt">Reviewer test plan</a></p>`))],['test-plan.txt',Buffer.from('REVIEWER TEST PLAN - NOT YET EXECUTED\n\n'+result.test_plan+'\n\nRequired platform checks: SDK connects; primary workflow; save/reload; conflict handling; merchant separation; empty/error states; keyboard/mobile display; disabled/expired access. No test result is implied by this checklist.\n')]]);
 files.set('chip-spec.json',Buffer.from(JSON.stringify(result.spec,null,2)));
 const manifest={schema_version:1,runtime:'static',version:fields.app_version,root:'',files:[...files.keys(),'opentill-chip.json']};files.set('opentill-chip.json',Buffer.from(JSON.stringify(manifest,null,2)));
 const file=chipDeploymentZip(files);file.originalname='chip-app.zip';if(file.buffer.length>1024*1024)throw unsafe(422,'The generated app package exceeds the wizard download limit. Simplify the first version.');
 return {file,files:[...files].map(([path,buffer])=>({path,content:buffer.toString('utf8')})),fields:listing,validation:{...result.validation,archive_sha256:crypto.createHash('sha256').update(file.buffer).digest('hex')},limitations:result.limitations,download:{filename:'chip-app.zip',mime:'application/zip',base64:file.buffer.toString('base64')}};
}
