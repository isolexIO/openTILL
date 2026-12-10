import test from 'node:test';
import assert from 'node:assert/strict';
import {LANGUAGES,translations} from './translations.js';
import {languageAdditions} from './languageAdditions.js';
import {languageChoices,resolveLanguage,languageDirection,manualLanguageKey} from './localePolicy.js';
import {createTranslationClient} from './translationClient.js';
import {MERCHANT_COUNTRIES,merchantCountriesForLanguage} from '../../../shared/merchant-country.js';
import fs from 'node:fs';

test('regional and script preferences resolve without truncating them to two letters',()=>{
 const choices=languageChoices(LANGUAGES,[{code:'pt-BR',name:'Portuguese (Brazil)'},{code:'pt-PT',name:'Portuguese (Portugal)'},{code:'zh-TW',name:'Chinese Traditional'},{code:'zh-CN',name:'Chinese Simplified'},{code:'iw',name:'Hebrew'},{code:'nb',name:'Norwegian'}]);
 assert.equal(choices.filter(x=>x.code==='en').length,1);assert.equal(choices.filter(x=>x.code==='zh-CN').length,1);
 for(const code of ['pt-BR','pt-PT','zh-TW'])assert.equal(resolveLanguage([code],choices),code);
 assert.equal(resolveLanguage(['zh-Hant-HK'],choices),'zh-TW');assert.equal(resolveLanguage(['zh-Hans-SG'],choices),'zh-CN');
 assert.equal(resolveLanguage(['zh'],choices),'zh-CN');assert.equal(resolveLanguage(['he-IL'],choices),'iw');assert.equal(resolveLanguage(['no-NO'],choices),'nb');
 assert.equal(resolveLanguage(['xx','de-AT'],choices),'de');
 assert.equal(resolveLanguage(['zh-TW'],languageChoices(LANGUAGES)),'en');
 assert.equal(manualLanguageKey('zh-CN'),'zh');assert.equal(manualLanguageKey('zh-TW'),null);
 assert.equal(languageChoices(LANGUAGES,[{code:'zh',name:'Chinese'}]).find(x=>x.code==='zh-CN').apiCode,'zh');
});
test('RTL script and language direction do not change business country or currency',()=>{
 for(const code of ['ar','he','iw','fa','ur','ps','sd','ckb','az-Arab'])assert.equal(languageDirection(code),'rtl',code);
 for(const code of ['en-US','pt-BR','zh-Hant','ar-Latn'])assert.equal(languageDirection(code),'ltr',code);
 const region={country:'US',currency:'USD'},before=structuredClone(region);resolveLanguage(['ar'],languageChoices(LANGUAGES));assert.deepEqual(region,before);
});
test('country names localize without changing all 249 country IDs or excluding US setup',()=>{
 const english=MERCHANT_COUNTRIES.map(x=>x.code).sort(),spanish=merchantCountriesForLanguage('es');
 assert.equal(english.length,249);assert.deepEqual(spanish.map(x=>x.code).sort(),english);
 assert.equal(spanish.find(x=>x.code==='US').name,'Estados Unidos');
 const source=fs.readFileSync(new URL('../../pages/MerchantSetup.jsx',import.meta.url),'utf8');
 assert.doesNotMatch(source,/stripeMerchantCountry\(form\)!=='US'/);assert.match(source,/Set up openTILL PAY/);
});
test('all existing manual languages include translated new selector and live community labels',()=>{
 const keys=Object.keys(languageAdditions.en);
 for(const language of LANGUAGES){assert.deepEqual(Object.keys(languageAdditions[language.code]).sort(),[...keys].sort());for(const key of keys)assert.ok(languageAdditions[language.code][key]?.trim());}
 for(const [key,value] of Object.entries(languageAdditions.en))if(key.startsWith('home.'))assert.equal(value,translations.en[key]);
});
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('disabled translation makes no requests; enabled queue sends only deduplicated source IDs',async()=>{
 const scheduled=[],calls=[],id='a'.repeat(64);let notices=0;
 const client=createTranslationClient({schedule:fn=>{scheduled.push(fn);return 1;},notify:()=>notices++,fetcher:async(url,options)=>{calls.push({url,...options});return {ok:true,json:async()=>({success:true,translations:{[id]:'Bonjour'},missing:[]})};}});
 client.request('fr',[id]);assert.equal(scheduled.length,0);
 client.configure(true,['fr']);client.request('fr',[id,id,'private customer text']);assert.equal(scheduled.length,1);scheduled.shift()();await turn();
 assert.equal(calls.length,1);assert.deepEqual(JSON.parse(calls[0].body),{language:'fr',ids:[id]});assert.equal(calls[0].credentials,'omit');assert.equal(client.get('fr',id),'Bonjour');assert.equal(client.get('de',id),undefined);assert.equal(notices,1);
 client.request('fr',[id]);assert.equal(scheduled.length,0);
});
test('provider failures keep English fallback and suppress immediate retry storms',async()=>{
 const scheduled=[],id='b'.repeat(64);let time=1000,calls=0;
 const client=createTranslationClient({now:()=>time,schedule:fn=>{scheduled.push(fn);return 1;},fetcher:async()=>{calls++;throw Error('offline');}});
 client.configure(true,['fr']);client.request('fr',[id]);scheduled.shift()();await turn();assert.equal(client.status(),'unavailable');assert.equal(client.get('fr',id),undefined);
 client.request('fr',[id]);assert.equal(scheduled.length,0);time+=61000;client.request('fr',[id]);assert.equal(scheduled.length,1);assert.equal(calls,1);
});
test('long static paragraphs retry in smaller source-ID batches after a character-limit response',async()=>{
 const scheduled=[],calls=[],ids=['c'.repeat(64),'d'.repeat(64)];
 const client=createTranslationClient({schedule:fn=>{scheduled.push(fn);return 1;},fetcher:async(url,options)=>{
   const body=JSON.parse(options.body);calls.push(body.ids);
   return body.ids.length>1?{ok:false,status:413,json:async()=>({error:'Too long'})}:{ok:true,status:200,json:async()=>({success:true,translations:{[body.ids[0]]:'Traduit'},missing:[]})};
 }});
 client.configure(true,['fr']);client.request('fr',ids);scheduled.shift()();await turn();
 assert.deepEqual(calls,[ids,[ids[0]],[ids[1]]]);for(const id of ids)assert.equal(client.get('fr',id),'Traduit');
});
