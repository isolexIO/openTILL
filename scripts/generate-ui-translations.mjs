import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {transformAsync} from '@babel/core';
import uiTranslationPlugin,{uiTranslationFileAllowed,uiSourceExclusion,uiSourceId} from './ui-translation-plugin.mjs';

const defaultRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
async function sourceFiles(directory){
 const entries=await fs.readdir(directory,{withFileTypes:true}),result=[];
 for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
  if(entry.isSymbolicLink())continue;
  const filename=path.join(directory,entry.name);
  if(entry.isDirectory())result.push(...await sourceFiles(filename));
  else if(entry.isFile()&&/\.[jt]sx?$/.test(entry.name))result.push(filename);
 }
 return result;
}
const sorted=value=>Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)));
async function writeIfChanged(filename,value){
 const text=JSON.stringify(value,null,2)+'\n';
 try{if(await fs.readFile(filename,'utf8')===text)return false;}catch(error){if(error.code!=='ENOENT')throw error;}
 await fs.mkdir(path.dirname(filename),{recursive:true});await fs.writeFile(filename,text,'utf8');return true;
}
export async function generateUITranslationCatalog({root=defaultRoot,write=true}={}){
 const sources={},keyIds={},fileReports=[];
 let scanned=0,excluded=0,components=0,textOccurrences=0,attributeOccurrences=0;
 const skipped={};
 for(const filename of await sourceFiles(path.join(root,'src'))){
  scanned++;
  if(!uiTranslationFileAllowed(filename)){excluded++;continue;}
  const result=await transformAsync(await fs.readFile(filename,'utf8'),{filename,configFile:false,babelrc:false,code:false,ast:false,parserOpts:{sourceType:'unambiguous',plugins:['jsx',...(/\.tsx?$/.test(filename)?['typescript']:[])]},plugins:[uiTranslationPlugin]});
  const info=result.metadata.uiTranslation;
  Object.assign(sources,info.sources);components+=info.components;textOccurrences+=info.text_occurrences;attributeOccurrences+=info.attribute_occurrences;
  for(const[key,count]of Object.entries(info.skipped))skipped[key]=(skipped[key]||0)+count;
  if(info.components||Object.keys(info.skipped).length)fileReports.push({file:path.relative(root,filename).replaceAll('\\','/'),components:info.components,sources:Object.keys(info.sources).length,text_occurrences:info.text_occurrences,attribute_occurrences:info.attribute_occurrences,skipped:sorted(info.skipped)});
 }
 const {translations}=await import(pathToFileURL(path.join(root,'src/lib/i18n/translations.js')).href);
 const additionsPath=path.join(root,'src/lib/i18n/languageAdditions.js');
 let additions={};try{await fs.access(additionsPath);additions=(await import(pathToFileURL(additionsPath).href)).languageAdditions?.en||{};}catch(error){if(error.code!=='ENOENT')throw error;}
 for(const[key,source]of Object.entries({...translations.en,...additions})){
  if(uiSourceExclusion(source))continue;
  const id=uiSourceId(source);sources[id]=source;keyIds[key]=id;
 }
 const catalog={version:1,sources:sorted(sources)};
 const coverage={version:1,scanned_files:scanned,excluded_files:excluded,translated_components:components,static_text_occurrences:textOccurrences,static_attribute_occurrences:attributeOccurrences,existing_dictionary_keys:Object.keys(keyIds).length,unique_sources:Object.keys(sources).length,skipped:sorted(skipped),limitations:['Only compile-time static JSX text, display attributes and literal text branches in recognized React function components are included.','User, merchant, customer, product and other dynamic values are not extracted or sent for translation.','Code blocks, input values, implicit option values, UI primitives, i18n internals, classes and module-level JSX are excluded.','URLs, email addresses, standalone currency/token values and price labels, identifiers, brand-only strings and long content remain unchanged. Payment instruction sentences are eligible; the translation service must preserve their exact financial amounts and identifiers.','Static labels stored in data objects, dynamic templates, toasts, errors, Markdown, external widgets and PDF/email output require separate reviewed localization.'],files:fileReports};
 if(write){
  await writeIfChanged(path.join(root,'server/generated/ui-translation-catalog.json'),catalog);
  await writeIfChanged(path.join(root,'server/generated/ui-translation-coverage.json'),coverage);
  await writeIfChanged(path.join(root,'src/lib/i18n/generated-key-ids.json'),sorted(keyIds));
 }
 return {catalog,coverage,keyIds:sorted(keyIds)};
}
export function uiTranslationCatalogPlugin(){return {name:'opentill-ui-translation-catalog',async buildStart(){const {coverage}=await generateUITranslationCatalog();this.info(`Static UI translation: ${coverage.unique_sources} allowlisted sources across ${coverage.translated_components} React components.`);}};}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const check=process.argv.includes('--check');
 const {catalog,coverage,keyIds}=await generateUITranslationCatalog({write:!check});
 if(check){
  for(const[relative,expected]of [['server/generated/ui-translation-catalog.json',catalog],['server/generated/ui-translation-coverage.json',coverage],['src/lib/i18n/generated-key-ids.json',keyIds]]){
   let stored;try{stored=JSON.parse(await fs.readFile(path.join(defaultRoot,relative),'utf8'));}catch{throw Error('Missing generated UI translation artifact: '+relative);}
   if(JSON.stringify(stored)!==JSON.stringify(expected))throw Error('Regenerate UI translations before release: '+relative);
  }
 }
 console.log(JSON.stringify({sources:coverage.unique_sources,components:coverage.translated_components,text_occurrences:coverage.static_text_occurrences,attribute_occurrences:coverage.static_attribute_occurrences,dictionary_keys:coverage.existing_dictionary_keys,skipped:coverage.skipped}));
}
