import test from 'node:test';
import assert from 'node:assert/strict';
import {createWizardPreviewBridge, wizardAssetUrl, wizardFields, wizardPartialFields, wizardPreviewApp, wizardPrice, wizardUpdateField} from './chipWizardPreview.mjs';

const sha='a'.repeat(64), session='11111111-1111-4111-8111-111111111111';
const fields={name:'Opening checklist',category:'productivity',pricing_model:'subscription',price:'9.99',billing_period:'monthly',app_version:'1.0.0',support_contact:'support@example.com',license:'Builder-owned, distribution permitted'};
const result={package_id:'22222222-2222-4222-8222-222222222222',package_sha256:sha,launch_url:'https://main.opentill.io/chip-apps/'+sha+'/index.html',fields};
const msg=(id,method,extra={})=>({namespace:'opentill-chip',version:1,type:'request',session,id,method,...extra});

test('wizard USD amounts use explicit cents and reject fractional or exponent ambiguity',()=>{
  assert.equal(wizardPrice('0.29'),0.29);assert.equal(wizardPrice('1000000.00'),1000000);
  for(const value of ['0','0.001','1.005','1e3','NaN','-1','1,000','1000000.01',''])assert.throws(()=>wizardPrice(value));
  assert.equal(wizardFields({...fields,pricing_model:'free',price:'9.99'}).price,0);
  assert.equal(wizardFields({...fields,pricing_model:'one-time'}).billing_period,'one-time');
  assert.throws(()=>wizardFields({...fields,billing_period:'one-time'}));
  assert.throws(()=>wizardFields({...fields,app_version:'1.0.0-01'}));
  assert.throws(()=>wizardFields({...fields,support_contact:''}));
  assert.throws(()=>wizardFields({...fields,license:''}));
});

test('wizard preview accepts only exact immutable package URL and bounded package links',()=>{
  assert.equal(wizardPreviewApp(result).url,result.launch_url);
  for(const update of [{launch_url:'https://attacker.example/index.html'},{launch_url:result.launch_url+'?changed=1'},{package_sha256:'b'.repeat(64)},{package_id:'invalid'}])assert.throws(()=>wizardPreviewApp({...result,...update}));
  assert.equal(wizardAssetUrl(result.launch_url.replace('index.html','README.md'),result),result.launch_url.replace('index.html','README.md'));
  for(const url of ['javascript:alert(1)','https://attacker.example/file','https://main.opentill.io/chip-apps/'+sha+'/../other/file',result.launch_url+'?token=private'])assert.equal(wizardAssetUrl(url,result),null);
});

test('partial saves send numeric cents or omit an unfinished price without inventing terms',()=>{
  assert.equal(wizardPartialFields({...fields,price:'9.90'}).price,9.9);
  assert.equal(Object.hasOwn(wizardPartialFields({...fields,price:''}),'price'),false);
  assert.equal(wizardPartialFields({...fields,pricing_model:'free',price:''}).price,0);
  assert.equal(wizardPartialFields({...fields,name:'',license:'',support_contact:''}).license,'');
  assert.throws(()=>wizardPartialFields({...fields,price:'0.001'}));
});

test('switching to subscription assigns the visible monthly interval and preserves explicit yearly choice',()=>{
  assert.equal(wizardUpdateField({...fields,pricing_model:'free',billing_period:'one-time'},'pricing_model','subscription').billing_period,'monthly');
  assert.equal(wizardUpdateField({...fields,billing_period:'yearly'},'pricing_model','subscription').billing_period,'yearly');
  assert.equal(wizardUpdateField(fields,'pricing_model','one-time').billing_period,'one-time');
  assert.equal(wizardUpdateField(fields,'name','Changed').billing_period,'monthly');
});

test('builder sandbox verifies frame, opaque origin and nonce and never enables services',async()=>{
  const replies=[], frame={postMessage:(data,origin)=>replies.push({data,origin})};
  const bridge=createWizardPreviewBridge({result,draftId:'draft-1',session,getFrameWindow:()=>frame});
  await bridge.receive({source:{},origin:'null',data:msg('spoof','context')});
  await bridge.receive({source:frame,origin:'https://main.opentill.io',data:msg('origin','context')});
  await bridge.receive({source:frame,origin:'null',data:{...msg('nonce','context'),session:'wrong'}});
  assert.equal(replies.length,0);
  await bridge.receive({source:frame,origin:'null',data:msg('context','context')});
  assert.deepEqual(replies.at(-1).data.data,{merchant_id:'builder-preview',merchant_name:'Sample merchant · temporary preview',chip_id:'draft-1',chip_name:'Opening checklist'});
  assert.equal(replies.at(-1).origin,'*');assert.equal(replies.at(-1).data.session,session);
  await bridge.receive({source:frame,origin:'null',data:msg('service','requestService',{service:'social-scheduler',operation:'state',data:{}})});
  assert.equal(replies.at(-1).data.ok,false);assert.match(replies.at(-1).data.error,/not enabled/);
  bridge.dispose();
  const count=replies.length;await bridge.receive({source:frame,origin:'null',data:msg('disposed','context')});assert.equal(replies.length,count);
});

test('preview storage is revision-checked, copied and isolated between mounts',async()=>{
  const replies=[], frame={postMessage:data=>replies.push(data)};
  const make=()=>createWizardPreviewBridge({result,draftId:'draft-1',session,getFrameWindow:()=>frame});
  const bridge=make(), send=(id,method,extra={})=>bridge.receive({source:frame,origin:'null',data:msg(id,method,extra)});
  const input={completed:['door']};await send('save','setStorage',{data:input,revision:0});input.completed.push('untrusted-change');
  await send('read','getStorage');assert.deepEqual(replies.at(-1).data,{data:{completed:['door']},revision:1});
  await send('stale','setStorage',{data:{},revision:0});assert.equal(replies.at(-1).ok,false);
  await send('no-revision','setStorage',{data:{}});assert.equal(replies.at(-1).ok,false);
  bridge.dispose();const next=make();await next.receive({source:frame,origin:'null',data:msg('fresh','getStorage')});assert.deepEqual(replies.at(-1).data,{data:{},revision:0});next.dispose();
});
