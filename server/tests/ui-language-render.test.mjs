import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const built=await build({entryPoints:[path.join(root,'src/lib/i18n/LanguageContext.jsx')],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',external:['react','react/jsx-runtime'],logLevel:'silent'});
const module={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(module,module.exports,createRequire(import.meta.url));
const {LanguageProvider,useLanguage}=module.exports;
function Example(){const {t,language,dir}=useLanguage();return React.createElement('section',{'data-language':language,dir},t('home.statCustomers'),' / ',t('common.selectLanguage'));}
function render(language){const prior=globalThis.localStorage;try{globalThis.localStorage={getItem:()=>language};return renderToStaticMarkup(React.createElement(LanguageProvider,null,React.createElement(Example)));}finally{if(prior===undefined)delete globalThis.localStorage;else globalThis.localStorage=prior;}}
test('the real language provider renders manual French and Arabic with the correct direction',()=>{
 const french=render('fr');assert.match(french,/data-language="fr"/);assert.match(french,/Clients/);assert.match(french,/dir="ltr"/);assert.doesNotMatch(french,/>Customers/);
 const arabic=render('ar');assert.match(arabic,/dir="rtl"/);assert.match(arabic,/العملاء/);
});
test('saved legacy Chinese preferences retain the manual Simplified Chinese dictionary',()=>{
 const chinese=render('zh');assert.match(chinese,/data-language="zh-CN"/);assert.match(chinese,/dir="ltr"/);assert.doesNotMatch(chinese,/>Customers/);
});
