import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {createUITranslationService,protectTranslationSource} from '../ui-translation-service.js';
import {createUITranslationRouter} from '../ui-translation-routes.js';

const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
const response=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
const languageResponse=()=>response({data:{languages:[{language:'en',name:'English'},{language:'es',name:'Spanish'},{language:'zh-TW',name:'Chinese (Traditional)'},{language:'ar',name:'Arabic'}]}});
async function fixture(t,{texts=['Save changes','Pay with openTILL PAY and {amount} USDC'],env={},translate,fetchImpl,timeoutMs}={}){
 const storageDir=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-translations-'));
 t.after(()=>fs.rm(storageDir,{recursive:true,force:true}));
 const calls=[],sources=Object.fromEntries(texts.map(text=>[sha(text),text]));let now=Date.parse('2026-12-07T12:00:00Z');
 const config={OPENTILL_TRANSLATION_ENABLED:'true',GOOGLE_TRANSLATE_API_KEY:'fixture-unused-key',...env};
 const fetcher=fetchImpl||(async(url,options)=>{
  calls.push({url,options});
  if(url.includes('/languages?'))return languageResponse();
  const request=JSON.parse(options.body);
  return response({data:{translations:request.q.map(text=>({translatedText:translate?translate(text):'Traducido '+text}))}});
 });
 const options={env:config,sources,storageDir,clock:()=>now,fetchImpl:fetcher,...(timeoutMs?{timeoutMs}:{})};
 return {service:createUITranslationService(options),options,config,calls,sources,storageDir,ids:Object.keys(sources),advance:ms=>{now+=ms;},state:async()=>JSON.parse(await fs.readFile(path.join(storageDir,'state.json'),'utf8'))};
}
test('disabled or unconfigured service makes no provider request, creates no cache and exposes no key',async t=>{
 for(const env of [{OPENTILL_TRANSLATION_ENABLED:'false'},{GOOGLE_TRANSLATE_API_KEY:''}]){
  const f=await fixture(t,{env});assert.deepEqual(await f.service.languages(),{success:true,configured:false,languages:[]});
  const result=await f.service.batch({language:'es',ids:[f.ids[0]]});assert.equal(result.configured,false);assert.deepEqual(result.missing,[f.ids[0]]);assert.equal(f.calls.length,0);assert.deepEqual(await fs.readdir(f.storageDir),[]);assert.ok(!JSON.stringify(result).includes('fixture-unused-key'));
 }
});
test('only known static hashes are accepted, with exact request schema and bounded batches',async t=>{
 const f=await fixture(t);
 for(const body of [{language:'es',ids:[sha('Customer name')]},{language:'es',ids:[f.ids[0]],text:'private data'},{language:'es',ids:[f.ids[0],f.ids[0]]},{language:'es',ids:[]},{language:'../es',ids:[f.ids[0]]},{language:'es',ids:Array(33).fill(f.ids[0])}])await assert.rejects(f.service.batch(body),e=>e.status===400);
 assert.equal(f.calls.length,0);
 const huge=await fixture(t,{texts:['x'.repeat(7000),'y'.repeat(6000)]});await assert.rejects(huge.service.batch({language:'es',ids:huge.ids}),e=>e.status===413);assert.equal(huge.calls.length,0);
});
test('catalog tampering fails closed before using any provider',async t=>{
 const f=await fixture(t);const service=createUITranslationService({...f.options,sources:{[f.ids[0]]:'different private text'}});
 await assert.rejects(service.batch({language:'es',ids:[f.ids[0]]}),e=>e.status===503);assert.equal(f.calls.length,0);
});
test('supported languages are authoritative and cached for 24 hours',async t=>{
 const f=await fixture(t);assert.equal((await f.service.languages()).languages.length,4);await f.service.languages();assert.equal(f.calls.length,1);
 await assert.rejects(f.service.batch({language:'xx',ids:[f.ids[0]]}),e=>e.status===400);assert.equal(f.calls.length,1);
 f.advance(86400001);await f.service.languages();assert.equal(f.calls.length,2);
 assert.equal(f.calls[0].options.headers['X-goog-api-key'],'fixture-unused-key');assert.ok(!f.calls[0].url.includes('fixture-unused-key'));assert.equal(f.calls[0].options.redirect,'error');
});
test('Google receives fixed English source only and protected brands/placeholders restore exactly',async t=>{
 const f=await fixture(t);const result=await f.service.batch({language:'es',ids:f.ids});
 assert.equal(result.translations[f.ids[1]],'Traducido Pay with openTILL PAY and {amount} USDC');assert.deepEqual(result.missing,[]);
 const request=JSON.parse(f.calls[1].options.body);assert.equal(request.source,'en');assert.equal(request.target,'es');assert.equal(request.format,'text');assert.equal(request.model,'nmt');assert.ok(!request.q[1].includes('openTILL'));assert.ok(!request.q[1].includes('{amount}'));
 assert.equal(f.calls[1].options.headers['X-goog-api-key'],'fixture-unused-key');assert.equal(f.calls[1].url,'https://translation.googleapis.com/language/translate/v2');
 const stored=await f.state();assert.ok(!JSON.stringify(stored).includes('fixture-unused-key'));assert.equal(stored.usage.characters,request.q.reduce((total,text)=>total+[...text].length,0));
});
test('translation cache survives restart and does not spend twice for protected phrases',async t=>{
 const f=await fixture(t);const body={language:'es',ids:f.ids};const initial=await f.service.batch(body),spent=(await f.state()).usage.characters;
 const restarted=createUITranslationService(f.options);assert.deepEqual(await restarted.batch(body),initial);assert.equal(f.calls.length,2);assert.equal((await f.state()).usage.characters,spent);
});
test('expired language list survives a provider outage without blocking cached translations or debiting budget',async t=>{
 const f=await fixture(t);const body={language:'es',ids:f.ids};const initial=await f.service.batch(body),before=await f.state();f.advance(86400001);let refreshes=0,translationCalls=0;
 const offline=createUITranslationService({...f.options,fetchImpl:async url=>{if(url.includes('/languages?'))refreshes++;else translationCalls++;throw Error('provider offline');}});
 assert.deepEqual(await offline.batch(body),initial);assert.equal(refreshes,1);assert.equal(translationCalls,0);
 assert.equal((await offline.languages()).languages.length,4);assert.deepEqual(await offline.batch(body),initial);assert.equal(refreshes,1,'language refresh retries are bounded during an outage');
 const after=await f.state();assert.deepEqual(after.usage,before.usage);assert.equal(after.languages.fetchedAt,before.languages.fetchedAt);
 f.advance(60001);assert.deepEqual(await offline.batch(body),initial);assert.equal(refreshes,2);assert.equal(translationCalls,0);assert.deepEqual((await f.state()).usage,before.usage);
});
test('late dotenv-style configuration supplies key, enable flag, storage and budget after service construction',async t=>{
 const f=await fixture(t,{texts:['Hello']});const env={};const service=createUITranslationService({...f.options,env,storageDir:undefined});assert.equal((await service.languages()).configured,false);
 Object.assign(env,{OPENTILL_TRANSLATION_ENABLED:'true',GOOGLE_TRANSLATE_API_KEY:'late-fixture-key',OPENTILL_TRANSLATION_STORAGE_DIR:f.storageDir,OPENTILL_TRANSLATION_DAILY_CHAR_LIMIT:'5'});
 assert.deepEqual((await service.batch({language:'es',ids:f.ids})).missing,[]);assert.equal(f.calls[0].options.headers['X-goog-api-key'],'late-fixture-key');assert.equal((await f.state()).usage.characters,5);
 env.OPENTILL_TRANSLATION_ENABLED='false';assert.equal((await service.languages()).configured,false);assert.equal(f.calls.length,2);
});
test('uncached translations back off failed provider calls without repeatedly spending the reserved budget',async t=>{
 const f=await fixture(t,{texts:['Hello']});let attempts=0;
 const offline=createUITranslationService({...f.options,fetchImpl:async url=>{if(url.includes('/languages?'))return languageResponse();attempts++;throw Error('provider offline');}}),body={language:'es',ids:f.ids};
 await assert.rejects(offline.batch(body),e=>e.status===503);const spent=(await f.state()).usage.characters;
 assert.deepEqual((await offline.batch(body)).missing,f.ids);assert.equal(attempts,1);assert.equal((await f.state()).usage.characters,spent);
 f.advance(60001);await assert.rejects(offline.batch(body),e=>e.status===503);assert.equal(attempts,2);assert.equal((await f.state()).usage.characters,spent*2);
});
test('mutated protected tokens and markup fail safely without being cached',async t=>{
 for(const translate of [()=>'<script>alert(1)</script>',text=>text.replace('ZXQKEEP0QXZ','Altered'),text=>text+' {unexpected}',()=>'&lt;img src=x onerror=x&gt;',()=>'<img src=x onerror=x>']){
  const f=await fixture(t,{translate});const result=await f.service.batch({language:'es',ids:[f.ids[1]]});assert.deepEqual(result.translations,{});assert.deepEqual(result.missing,[f.ids[1]]);assert.ok((await f.state()).usage.characters>0);
 }
 const protectedSource=protectTranslationSource('Use $DUC, SMPF, SOL, SEEKER, ReactR☢️ and {{count}}.');assert.equal(protectedSource.restore(protectedSource.text),'Use $DUC, SMPF, SOL, SEEKER, ReactR☢️ and {{count}}.');
 assert.ok(!protectedSource.text.includes('$DUC'));assert.equal(protectTranslationSource('Save your settings').restore('Enregistrez l&#39;option'),'Enregistrez l\'option');
});
test('static prices, numeric PIN lengths, percentages and dates remain exact ASCII in translated instructions',()=>{
 const source='$25 per month, 6-digit PIN. Pay USD 1,250.50 or EUR 12.75 by 2026-12-07 at 10:30; 60% applies for 6–12 months.';
 const item=protectTranslationSource(source);assert.ok(!item.text.includes('$25'));assert.ok(!item.text.includes('6-digit'));assert.ok(!item.text.includes('USD'));assert.ok(!item.text.includes('60%'));assert.ok(!item.text.includes('2026-12-07'));
 assert.equal(item.restore(item.text.replace('per month','por mes').replace('digit PIN','dígitos PIN')),source.replace('per month','por mes').replace('digit PIN','dígitos PIN'));
 for(const invalid of [item.text.replace('ZXQKEEP0QXZ','$30'),item.text.replace('ZXQKEEP1QXZ','4'),item.text+' 99',item.text+' ٢٥'])assert.equal(item.restore(invalid),null);
 const codes='USD EUR GBP CAD AUD NZD CHF SEK NOK DKK SGD HKD MXN MYR PLN CZK HUF RON BGN BRL AED THB INR ZAR BTC ETH USDT';
 const protectedCodes=protectTranslationSource(codes);assert.equal(protectedCodes.restore(protectedCodes.text),codes);for(const code of codes.split(' '))assert.ok(!protectedCodes.text.includes(code));
});
test('currency instruction cache rejects changed protected numeric amounts from an older translation',async t=>{
 const f=await fixture(t,{texts:['Pay $25 per month and use a 6-digit PIN.']});const body={language:'es',ids:f.ids};await f.service.batch(body);
 const state=await f.state();state.translations.es[f.ids[0]]='Pay $30 per month and use a 4-digit PIN.';await fs.writeFile(path.join(f.storageDir,'state.json'),JSON.stringify(state));
 const result=await f.service.batch(body);assert.equal(result.translations[f.ids[0]],'Traducido Pay $25 per month and use a 6-digit PIN.');assert.equal(f.calls.filter(call=>!call.url.includes('/languages?')).length,2);
});
test('daily budget is reserved before the billable call, persists failures and resets only on next day',async t=>{
 const f=await fixture(t,{texts:['Hello'],env:{OPENTILL_TRANSLATION_DAILY_CHAR_LIMIT:'5'}});let reserved;
 const service=createUITranslationService({...f.options,fetchImpl:async(url,options)=>{if(url.includes('/languages?'))return languageResponse();reserved=(await f.state()).usage.characters;throw Error('provider secret must never escape');}});
 await assert.rejects(service.batch({language:'es',ids:f.ids}),e=>e.status===503&&!e.message.includes('secret'));assert.equal(reserved,5);
 const blocked=await f.service.batch({language:'es',ids:f.ids});assert.deepEqual(blocked.missing,f.ids);assert.equal(f.calls.length,0);
 f.advance(-86400000);assert.deepEqual((await f.service.batch({language:'es',ids:f.ids})).missing,f.ids);
 f.advance(2*86400000);assert.deepEqual((await f.service.batch({language:'es',ids:f.ids})).missing,[]);assert.equal((await f.state()).usage.characters,5);
});
test('zero or invalid configured budgets cannot cause billable translation',async t=>{
 for(const budget of ['0','-1','banana','1000001']){const f=await fixture(t,{env:{OPENTILL_TRANSLATION_DAILY_CHAR_LIMIT:budget}});if(budget==='0')assert.deepEqual((await f.service.batch({language:'es',ids:f.ids})).missing,f.ids);else await assert.rejects(f.service.batch({language:'es',ids:f.ids}),e=>e.status===503);assert.equal(f.calls.filter(call=>!call.url.includes('/languages?')).length,0);}
});
test('corrupt persisted budget fails closed, not reset to a fresh budget',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.storageDir,'state.json'),'{bad json');await assert.rejects(f.service.batch({language:'es',ids:f.ids}),e=>e.status===503);assert.equal(f.calls.length,0);
});
test('same-process duplicate requests are serialized and billed once',async t=>{
 const f=await fixture(t);const body={language:'es',ids:f.ids};const [a,b]=await Promise.all([f.service.batch(body),f.service.batch(body)]);assert.deepEqual(a,b);assert.equal(f.calls.length,2);
});
test('separate service processes cannot acquire an existing budget lock',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.storageDir,'service.lock'),'held');await assert.rejects(f.service.batch({language:'es',ids:f.ids}),e=>e.status===503);assert.equal(f.calls.length,0);assert.equal(await fs.readFile(path.join(f.storageDir,'service.lock'),'utf8'),'held');
});
test('English source does not incur a translation call',async t=>{
 const f=await fixture(t);const result=await f.service.batch({language:'en',ids:f.ids});assert.deepEqual(result.translations,f.sources);assert.equal(f.calls.length,1);assert.equal((await f.state()).usage.characters,0);
});
test('provider timeout releases the lock and sanitizes errors',async t=>{
 const f=await fixture(t,{timeoutMs:10,fetchImpl:async(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('private key request details'))))});
 await assert.rejects(f.service.languages(),e=>e.status===503&&!e.message.includes('private'));assert.ok(!(await fs.readdir(f.storageDir)).includes('service.lock'));
});
test('HTTP route preserves contract, rate limits IPs and hides unexpected internals',async t=>{
 let failure=false,calls=0;const service={languages:async()=>{calls++;if(failure)throw Error('database secret fixture');return {success:true,configured:false,languages:[]};},batch:async body=>({success:true,configured:false,translations:{},missing:body.ids})};
 const app=express();app.use(express.json({limit:'8kb'}));app.use(createUITranslationRouter({service}));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const base=`http://127.0.0.1:${server.address().port}/api/public/translations`;
 const first=await fetch(base+'/languages');assert.equal(first.status,200);assert.equal(first.headers.get('cache-control'),'no-store');assert.equal((await first.json()).configured,false);
 const batch=await fetch(base+'/batch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({language:'es',ids:['fixture']})});assert.deepEqual((await batch.json()).missing,['fixture']);
 failure=true;const error=await fetch(base+'/languages');assert.equal(error.status,503);assert.ok(!(await error.text()).includes('secret'));
 for(let i=3;i<60;i++)await (await fetch(base+'/languages')).text();const limited=await fetch(base+'/languages');assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'60');assert.equal(calls,59);
});
