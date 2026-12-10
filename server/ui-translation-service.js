import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Google Cloud Translation Basic v2. Credentials stay in a header on the server.
// https://cloud.google.com/translate/docs/reference/rest/v2/translate
// https://cloud.google.com/docs/authentication/api-keys-use
const endpoint='https://translation.googleapis.com/language/translate/v2';
const defaultCatalog=fileURLToPath(new URL('./generated/ui-translation-catalog.json',import.meta.url));
const defaultStorage=fileURLToPath(new URL('../var/ui-translations',import.meta.url));
const MAX_STATE=32*1024*1024, MAX_RESPONSE=512*1024, LANGUAGE_TTL=86400000;
const hash=value=>crypto.createHash('sha256').update(value,'utf8').digest('hex');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const failure=(status,message)=>Object.assign(new Error(message),{status});
const unavailable=()=>failure(503,'Interface translation is temporarily unavailable. English remains available.');
const plain=text=>typeof text==='string'&&text.length>0&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)&&!/<\/?[A-Za-z][^>]*>/.test(text);
const code=value=>typeof value==='string'&&/^[a-z]{2,3}(?:-[A-Za-z]{2,8})?$/.test(value);
// Keep static prices, date/range fragments, percentages and PIN lengths exact.
// Unicode numeric matching also rejects provider-invented localized digits;
// it never converts the source's ASCII amounts to a different numeral system.
const protectedText=/\$\{[^{}]+\}|\{\{[^{}]+\}\}|\{[A-Za-z_][\w.:-]*\}|%\([\w.]+\)[sdf]|%[sdf]|https?:\/\/[^\s]+|\$(?:DUC|USDC|SOL|SEEKER)\b|\b(?:openTILL PAY|openTILL|SMPF|DUC|USDC|SOL|SEEKER|Solana Pay|Solana|Stripe|PayPal|MoonPay|North|Shift4|CardPointe|Jupiter|Solflare|SNS|Freename|Mercury|USD|EUR|GBP|CAD|AUD|NZD|CHF|SEK|NOK|DKK|SGD|HKD|MXN|MYR|PLN|CZK|HUF|RON|BGN|BRL|AED|THB|INR|ZAR|BTC|ETH|USDT)\b|ReactR☢️?|(?:[+\-−]?\p{Sc}[ \u00a0]?|[+\-−])?\p{N}+(?:[.,:/\-–—]\p{N}+|[ \u00a0\u202f]\p{N}{3}(?!\p{N}))*(?:[ \u00a0]?(?:%|‰))?/gu;
function decodeEntities(value){
 if(typeof value!=='string')return value;
 const named={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'};
 return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi,(whole,entity)=>{
  if(entity[0]!=='#')return named[entity.toLowerCase()]||whole;
  const number=entity[1].toLowerCase()==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1));
  return Number.isInteger(number)&&number>=0&&number<=0x10ffff&&!(number>=0xd800&&number<=0xdfff)?String.fromCodePoint(number):whole;
 });
}
function validTranslation(source,value){
 if(!plain(value)||value.length>Math.max(1000,source.length*6)||/ZXQKEEP\d+QXZ/.test(value))return false;
 const expected=(source.match(protectedText)||[]).sort(),actual=(value.match(protectedText)||[]).sort();
 return JSON.stringify(expected)===JSON.stringify(actual);
}

export function protectTranslationSource(source){
 const originals=[];
 const text=source.replace(protectedText,value=>{const token=`ZXQKEEP${originals.length}QXZ`;originals.push({token,value});return token;});
 return {text,restore(translated){
  translated=decodeEntities(translated);
  if(!plain(translated)||translated.length>Math.max(1000,source.length*6))return null;
  let value=translated;
  for(const entry of originals){if(value.split(entry.token).length!==2)return null;value=value.replace(entry.token,entry.value);}
  if(/ZXQKEEP\d+QXZ/.test(value)||!plain(value))return null;
  // Provider output must not introduce executable markup, template placeholders,
  // URLs or new brands. These are always restored from the fixed source text.
  return validTranslation(source,value)?value:null;
 }};
}

export function createUITranslationService({env=process.env,fetchImpl=globalThis.fetch,clock=()=>Date.now(),catalogPath=defaultCatalog,sources:providedSources,storageDir,timeoutMs=15000}={}){
 const configured=()=>env.OPENTILL_TRANSLATION_ENABLED==='true'&&typeof env.GOOGLE_TRANSLATE_API_KEY==='string'&&env.GOOGLE_TRANSLATE_API_KEY.trim().length>0;
 const limit=()=>{const v=env.OPENTILL_TRANSLATION_DAILY_CHAR_LIMIT===undefined?50000:Number(env.OPENTILL_TRANSLATION_DAILY_CHAR_LIMIT);if(!Number.isInteger(v)||v<0||v>1000000)throw unavailable();return v;};
 let sourcesPromise,tail=Promise.resolve(),queued=0;
 async function catalog(){
  if(!sourcesPromise)sourcesPromise=(async()=>{
   let sources=providedSources;
   if(!sources){const stat=await fs.stat(catalogPath);if(stat.size>16*1024*1024)throw unavailable();const value=JSON.parse(await fs.readFile(catalogPath,'utf8'));if(value.version!==1)throw unavailable();sources=value.sources;}
   if(!object(sources)||Object.keys(sources).length>100000)throw unavailable();
   const valid=Object.create(null);
   for(const [id,text] of Object.entries(sources)){
    if(!/^[a-f0-9]{64}$/.test(id)||typeof text!=='string'||hash(text)!==id)throw unavailable();
    // Overlong and markup-bearing source entries can still be displayed in English.
    if(plain(text)&&[...text].length<=12000)valid[id]=text;
   }
   return valid;
  })().catch(()=>{sourcesPromise=null;throw unavailable();});
  return sourcesPromise;
 }
 async function atomicWrite(filename,value){
  const serialized=JSON.stringify(value);if(Buffer.byteLength(serialized)>MAX_STATE)throw unavailable();
  const temp=filename+'.'+crypto.randomUUID()+'.tmp';let handle;
  try{handle=await fs.open(temp,'wx',0o600);await handle.writeFile(serialized,'utf8');await handle.sync();await handle.close();handle=null;await fs.rename(temp,filename);if(process.platform!=='win32'){const directory=await fs.open(path.dirname(filename),'r');try{await directory.sync();}finally{await directory.close();}}}
  finally{if(handle)await handle.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});}
 }
 async function loadState(filename){
  try{
   const stat=await fs.lstat(filename);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_STATE)throw unavailable();
   const value=JSON.parse(await fs.readFile(filename,'utf8'));
   if(value.version!==1||!object(value.translations)||!object(value.usage)||!/^\d{4}-\d{2}-\d{2}$/.test(value.usage.day)||!Number.isSafeInteger(value.usage.characters)||value.usage.characters<0)throw unavailable();
   return value;
  }catch(error){if(error.code!=='ENOENT')throw unavailable();return {version:1,usage:{day:new Date(clock()).toISOString().slice(0,10),characters:0},languages:null,translations:{}};}
 }
 function serialized(operation){
  if(queued>=8)return Promise.reject(failure(429,'Translation is busy. Try again shortly.'));
  queued++;
  const result=tail.then(async()=>{
   // dotenv is loaded after ESM imports in the server entry point. Resolve all
   // environment-controlled values at request time, including private storage.
   const directory=storageDir||env.OPENTILL_TRANSLATION_STORAGE_DIR||defaultStorage;
   if(!path.isAbsolute(directory))throw unavailable();
   await fs.mkdir(directory,{recursive:true,mode:0o700});
   const stat=await fs.lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink())throw unavailable();
   const lockfile=path.join(directory,'service.lock');let lock;
   // An exclusive filesystem lock also prevents separate application processes
   // from double-reserving the persisted daily budget. Never break a live lock.
   try{lock=await fs.open(lockfile,'wx',0o600);await lock.writeFile(JSON.stringify({pid:process.pid,created_at:new Date(clock()).toISOString()}));}
   catch{if(lock)await lock.close().catch(()=>{});throw unavailable();}
   try{const filename=path.join(directory,'state.json');const state=await loadState(filename);return await operation(state,()=>atomicWrite(filename,state));}
   finally{await lock.close().catch(()=>{});await fs.unlink(lockfile).catch(()=>{});}
  });
  tail=result.catch(()=>{});return result.finally(()=>{queued--;});
 }
 async function provider(suffix,body){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl(endpoint+suffix,{method:body?'POST':'GET',headers:{'X-goog-api-key':env.GOOGLE_TRANSLATE_API_KEY,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal,redirect:'error'});
   if(!response.ok)throw unavailable();
   const length=Number(response.headers?.get?.('content-length')||0);if(length>MAX_RESPONSE)throw unavailable();
   let bytes=0,text='';
   if(response.body&&Symbol.asyncIterator in response.body){const chunks=[];for await(const part of response.body){bytes+=part.byteLength;if(bytes>MAX_RESPONSE){controller.abort();throw unavailable();}chunks.push(Buffer.from(part));}text=Buffer.concat(chunks).toString('utf8');}
   else{text=await response.text();if(Buffer.byteLength(text)>MAX_RESPONSE)throw unavailable();}
   return JSON.parse(text);
  }catch{throw unavailable();}finally{clearTimeout(timer);}
 }
 function validLanguages(value){
  if(!Array.isArray(value)||!value.length||value.length>1000)return null;
  const result=[],seen=new Set();
  for(const item of value){if(!code(item.code)||!plain(item.name)||item.name.length>100||seen.has(item.code))return null;seen.add(item.code);result.push({code:item.code,name:item.name});}
  return result;
 }
 async function languagesFor(state,save){
  const cached=validLanguages(state.languages?.items),age=clock()-Number(state.languages?.fetchedAt),retryIn=Number(state.languages?.retryAfter)-clock();
  if(cached&&age>=0&&age<LANGUAGE_TTL)return cached;
  if(cached&&retryIn>0&&retryIn<=60000)return cached;
  let items;
  try{
   const result=await provider('/languages?target=en&model=nmt');
   items=validLanguages(result?.data?.languages?.map(item=>({code:item.language,name:item.name})));
   if(!items)throw unavailable();
  }catch(error){
   if(!cached)throw error;
   // A provider outage must not hide already verified languages or cached
   // translations. Retain the last successful timestamp and back off refresh.
   state.languages={...state.languages,items:cached,retryAfter:clock()+60000};await save();return cached;
  }
  state.languages={fetchedAt:clock(),items};await save();return items;
 }
 async function languages(){
  if(!configured())return {success:true,configured:false,languages:[]};
  return serialized(async(state,save)=>({success:true,configured:true,languages:await languagesFor(state,save)}));
 }
 async function batch(body){
  if(!object(body)||Object.keys(body).some(key=>!['language','ids'].includes(key))||!code(body.language)||!Array.isArray(body.ids)||body.ids.length<1||body.ids.length>32||body.ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))||new Set(body.ids).size!==body.ids.length)throw failure(400,'Provide one supported language and 1–32 distinct source IDs.');
  const sources=await catalog();
  if(body.ids.some(id=>!Object.hasOwn(sources,id)))throw failure(400,'Unknown interface source ID. Refresh this page.');
  const characters=body.ids.reduce((sum,id)=>sum+[...sources[id]].length,0);
  if(characters>12000)throw failure(413,'The translation batch exceeds 12,000 characters.');
  if(!configured())return {success:true,configured:false,translations:{},missing:body.ids};
  return serialized(async(state,save)=>{
   const languages=await languagesFor(state,save);
   if(!languages.some(item=>item.code===body.language))throw failure(400,'This translation language is not supported.');
   if(body.language==='en')return {success:true,configured:true,translations:Object.fromEntries(body.ids.map(id=>[id,sources[id]])),missing:[]};
   const translations={},missing=[],cache=object(state.translations[body.language])?state.translations[body.language]:{};
   for(const id of body.ids){const value=cache[id];if(validTranslation(sources[id],value))translations[id]=value;else missing.push(id);}
   if(!missing.length)return {success:true,configured:true,translations,missing:[]};
   const retryIn=Number(state.translationRetryAfter)-clock();
   if(retryIn>0&&retryIn<=60000)return {success:true,configured:true,translations,missing};
   const protectedSources=missing.map(id=>protectTranslationSource(sources[id]));
   const billed=protectedSources.reduce((sum,item)=>sum+[...item.text].length,0),day=new Date(clock()).toISOString().slice(0,10);
   if(billed>12000)throw failure(413,'The protected translation batch exceeds 12,000 characters.');
   // Never roll a persisted budget backwards if the server clock moves back.
   if(day>state.usage.day)state.usage={day,characters:0};
   if(day<state.usage.day||state.usage.characters+billed>limit())return {success:true,configured:true,translations,missing};
   state.usage.characters+=billed;
   await save(); // A failure here must prevent any billable provider request.
   let result;
   try{
    result=await provider('',{q:protectedSources.map(item=>item.text),source:'en',target:body.language,format:'text',model:'nmt'});
    if(!Array.isArray(result?.data?.translations)||result.data.translations.length!==missing.length)throw unavailable();
   }catch(error){state.translationRetryAfter=clock()+60000;await save();throw error;}
   delete state.translationRetryAfter;
   const remaining=[];
   for(let index=0;index<missing.length;index++){
    const id=missing[index],value=protectedSources[index].restore(result.data.translations[index]?.translatedText);
    if(value===null){remaining.push(id);continue;}cache[id]=value;translations[id]=value;
   }
   state.translations[body.language]=cache;
   // Cache is bounded independently of the daily spend budget. Pruning leaves
   // today's reserved character count intact and never refunds failed requests.
   if(Buffer.byteLength(JSON.stringify(state))>MAX_STATE-1024*1024)state.translations={[body.language]:cache};
   if(Buffer.byteLength(JSON.stringify(state))>MAX_STATE-1024*1024)state.translations={};
   await save();
   return {success:true,configured:true,translations,missing:remaining};
  });
 }
 return {languages,batch};
}

export const uiTranslationService=createUITranslationService();
