import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {transformSync} from '@babel/core';
import {transformSync as compileJSX} from 'esbuild';
import plugin,{normalizeJSXText,uiSourceId,uiSourceExclusion,uiTranslationFileAllowed} from '../../scripts/ui-translation-plugin.mjs';
import {generateUITranslationCatalog} from '../../scripts/generate-ui-translations.mjs';

const filename=path.resolve('src/pages/TranslationFixture.jsx');
function transform(source,options={}){return transformSync(source,{filename,configFile:false,babelrc:false,parserOpts:{plugins:['jsx']},plugins:[plugin],...options});}
function evaluated(source,translations={}){
 const result=transform(source),compiled=compileJSX(result.code,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code;
 const module={exports:{}},state={hooks:0};
 const React={Fragment:'fragment',createElement:(type,props,...children)=>({type,props:props||{},children}),memo:value=>value,forwardRef:value=>value};
 const context={module,exports:module.exports,React,require:()=>({useStaticTranslation:()=>{state.hooks++;return(id,english)=>translations[id]??english;}})};
 vm.runInNewContext(compiled,context);
 return {component:module.exports.default,exports:module.exports,state,metadata:result.metadata.uiTranslation,code:result.code};
}

test('source IDs use exact rendered UTF-8 strings and JSX whitespace matches React',()=>{
 assert.equal(normalizeJSXText('\n  Save\n  changes\n'),'Save changes');
 assert.equal(normalizeJSXText(' Hello '),' Hello ');
 assert.equal(normalizeJSXText('\n\t Hello\n\n world\n\t'),'Hello world');
 assert.notEqual(uiSourceId('Hello'),uiSourceId(' Hello '));
 assert.match(uiSourceId('Save changes'),/^[a-f0-9]{64}$/);
});
test('compile replaces static text and display attributes with plain strings, preserving DOM and dynamic values',()=>{
 const source=`export default function Page({customer,amount}) { return <button title="Save changes" data-id="merchant-123" value="save"><strong>Save changes</strong>{customer}<span>{amount}</span></button>; }`;
 const translated={[uiSourceId('Save changes')]:'Guardar cambios'},f=evaluated(source,translated);
 const tree=f.component({customer:'PRIVATE CUSTOMER',amount:123.45});
 assert.equal(tree.type,'button');assert.equal(tree.props.title,'Guardar cambios');assert.equal(tree.props['data-id'],'merchant-123');assert.equal(tree.props.value,'save');
 assert.equal(tree.children[0].type,'strong');assert.equal(tree.children[0].children[0],'Guardar cambios');assert.equal(tree.children[1],'PRIVATE CUSTOMER');assert.equal(tree.children[2].children[0],123.45);
 assert.equal(f.state.hooks,1);assert.equal(f.metadata.components,1);assert.deepEqual(Object.values(f.metadata.sources),['Save changes']);
 assert.doesNotMatch(f.code,/PRIVATE CUSTOMER/);
});
test('one unconditional hook precedes early returns and nested map callbacks capture it',()=>{
 const f=evaluated(`export default function Page({items}) { if(!items)return <p>Nothing yet</p>; return <ul>{items.map(item=><li key={item.id} title="Item details">{item.name} — Remove item</li>)}</ul>; }`);
 assert.match(f.code,/function Page[\s\S]*?const _translateUi = _useStaticTranslation\(\);[\s\S]*?if \(!items\)/);
 f.component({items:null});f.component({items:[{id:'private-id',name:'Private inventory'}]});assert.equal(f.state.hooks,2);assert.equal(f.metadata.components,1);
 assert.ok(Object.values(f.metadata.sources).includes('Item details'));assert.ok(!Object.values(f.metadata.sources).includes('Private inventory'));
});
test('conditional children translate literal branches without touching logic, interpolation or existing dictionary calls',()=>{
 const f=evaluated("export default function Page({busy,name,t}) {return <div>{busy?'Please wait':'Continue'}{busy&&'Working'}{`Hello ${name}`}{t('common.cancel')}<input placeholder={busy?'Please wait':'Enter name'} value={name}/></div>;}");
 const tree=f.component({busy:true,name:'Private name',t:key=>'Existing '+key});
 assert.deepEqual(Object.values(f.metadata.sources).sort(),['Continue','Enter name','Please wait','Working']);
 assert.equal(tree.children[2],'Hello Private name');assert.equal(tree.children[3],'Existing common.cancel');assert.equal(tree.children[4].props.value,'Private name');
});
test('memo and forwardRef components preserve plain-string children and refs without wrapper elements',()=>{
 const f=evaluated(`export const Field=React.memo(React.forwardRef((props,ref)=><input ref={ref} placeholder="Enter name"/>)); export default Field;`);
 const ref={current:null},tree=f.component({},ref);assert.equal(tree.type,'input');assert.equal(tree.props.ref,ref);assert.equal(f.state.hooks,1);assert.equal(f.metadata.components,1);
});
test('ordinary PascalCase helpers and comparison callbacks never receive hooks',()=>{
 const f=transform(`function Helper(){return <p>Helper text</p>} export const value=Helper(); export const Page=React.memo(()=> <p>Ready now</p>,()=> <p>Comparator text</p>);`);
 assert.deepEqual(Object.values(f.metadata.uiTranslation.sources),['Ready now']);assert.equal(f.metadata.uiTranslation.components,1);
 assert.equal(f.metadata.uiTranslation.skipped.outside_react_function,2);
});
test('parameter defaults and non-React memo callbacks never reference a body-only hook',()=>{
 const f=transform(`function memo(fn){return fn()} export const Factory=memo(()=> <p>Factory text</p>); export default function Page({content=<p>Default content</p>}){return <main title="Visible heading">{content}</main>}`);
 assert.deepEqual(Object.values(f.metadata.uiTranslation.sources),['Visible heading']);assert.equal(f.metadata.uiTranslation.components,1);
 assert.equal(f.metadata.uiTranslation.skipped.outside_react_function,2);
});
test('generated translator names cannot collide with nested callback bindings',()=>{
 const f=evaluated(`export default function Page({items}){return <ul>{items.map(_translateUi=><li>{_translateUi.name}Remove entry</li>)}</ul>}`);
 const tree=f.component({items:[{name:'Original customer name'}]});
 assert.equal(tree.children[0][0].children[0],'Original customer name');assert.equal(tree.children[0][0].children[1],'Remove entry');
});
test('memoized JSX updates when translations change without altering existing dependencies',()=>{
 const result=transform(`import {useMemo,useCallback} from 'react'; export default function Page({items,deps}){const view=useMemo(()=> <p>Memo heading</p>,[items]);const draw=useCallback(()=> <p>Callback heading</p>,[]);const opaque=useMemo(()=> <p>Opaque heading</p>,deps);return <>{view}{draw()}{opaque}</>}`);
 assert.match(result.code,/\[items, _translateUi\]/);assert.match(result.code,/Callback heading[\s\S]*?\[_translateUi\]/);
 assert.deepEqual(Object.values(result.metadata.uiTranslation.sources),['Memo heading','Callback heading']);assert.equal(result.metadata.uiTranslation.skipped.memo_dependency_expression,1);
});
test('code, textarea, implicit option values and explicit opt-outs remain untouched',()=>{
 const f=transform(`export default function Page(){return <><pre>Code example</pre><code>Secret command</code><textarea placeholder="Enter notes">Saved text</textarea><option>Unchanged value</option><option value="fixed">Visible label</option><div translate="no">Preserve words</div><div className="notranslate">Keep original</div><span data-no-translate>Do not translate</span></>}`);
 assert.deepEqual(Object.values(f.metadata.uiTranslation.sources),['Visible label']);
 assert.equal(f.metadata.uiTranslation.skipped.implicit_option_value,1);assert.equal(f.metadata.uiTranslation.skipped.explicit_opt_out,3);
});
test('identifiers, URLs, standalone financial labels and brand-only strings stay unchanged; payment sentences are eligible',()=>{
 for(const value of ['https://main.opentill.io','person@example.com','$25 per month','$25.00','100 DUC','USD','USDC','Price: $25 USD / month','DUC balance','abc123def456abc123','openTILL PAY','Stripe','MoonPay Commerce'])assert.ok(uiSourceExclusion(value),value);
 for(const value of ['Connect Stripe','Manage your openTILL account','Select a language','Twelve words','Pay 100 DUC','Pay $25 USD each month to activate the Chip.','The merchant receives USDC on Solana after the customer completes payment.','$25 USD includes the monthly subscription and a 2.5% fee.'])assert.equal(uiSourceExclusion(value),null,value);
 const f=transform(`export default function Page(){return <><span>openTILL PAY</span><p>Connect Stripe</p><span>$25 USD per month</span><a href="https://example.test" title="https://example.test">Visit website</a></>}`);
 assert.deepEqual(Object.values(f.metadata.uiTranslation.sources),['Connect Stripe','Visit website']);
});
test('payment instructions reach the translation service as exact known source strings; dynamic amounts remain separate',()=>{
 const source='Pay $25 USD each month to activate the Chip; your 2.5% fee remains unchanged.';
 const f=evaluated(`export default function Page({amount}){return <><p>${source}</p><span>{amount}</span><span>100 DUC</span></>}`);
 assert.deepEqual(f.metadata.sources,{[uiSourceId(source)]:source});
 const tree=f.component({amount:123.45});assert.equal(tree.children[0].children[0],source);assert.equal(tree.children[1].children[0],123.45);assert.equal(tree.children[2].children[0],'100 DUC');
});
test('class and module-level JSX stay unchanged and are recorded as uncovered',()=>{
 const f=transform(`const outside=<p>Outside component</p>; export default class Page extends React.Component {render(){return <h1>Class heading</h1>}}`);
 assert.equal(f.metadata.uiTranslation.components,0);assert.equal(f.metadata.uiTranslation.skipped.outside_react_function,2);assert.ok(!f.code.includes('useStaticTranslation'));
});
test('i18n machinery, UI primitives and tests are excluded from compilation',()=>{
 for(const name of ['src/lib/i18n/LanguageContext.jsx','src/components/ui/button.jsx','src/pages/Example.test.jsx','src/__tests__/Example.jsx']){
  assert.equal(uiTranslationFileAllowed(path.resolve(name)),false);
  const result=transform('export default function Page(){return <p>Original text</p>}',{filename:path.resolve(name)});assert.equal(result.metadata.uiTranslation.components,0);
 }
 assert.equal(uiTranslationFileAllowed(path.resolve('src/pages/Settings.jsx')),true);
});
test('extractor writes a deterministic allowlist matching transformed sources and reviewed dictionary IDs only',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-ui-translation-test-'));
 t.after(async()=>{assert.equal(path.dirname(root),os.tmpdir());assert.ok(path.basename(root).startsWith('opentill-ui-translation-test-'));await fs.rm(root,{recursive:true,force:true});});
 await fs.mkdir(path.join(root,'src/pages'),{recursive:true});await fs.mkdir(path.join(root,'src/lib/i18n'),{recursive:true});
 await fs.writeFile(path.join(root,'package.json'),' {"type":"module"}');
 await fs.writeFile(path.join(root,'src/pages/Example.jsx'),'export default function Page({customer}){return <p title="Account details">Welcome back{customer}</p>}');
 await fs.writeFile(path.join(root,'src/lib/i18n/translations.js'),`export const translations={en:{'hello':'Welcome back','cancel':'Cancel','url':'https://example.test'}};`);
 await fs.writeFile(path.join(root,'src/lib/i18n/languageAdditions.js'),`export const languageAdditions={en:{'extra':'New interface label'}};`);
 const a=await generateUITranslationCatalog({root}),b=await generateUITranslationCatalog({root});assert.deepEqual(a,b);
 assert.deepEqual(a.catalog.sources,{[uiSourceId('Account details')]:'Account details',[uiSourceId('Cancel')]:'Cancel',[uiSourceId('Welcome back')]:'Welcome back',[uiSourceId('New interface label')]:'New interface label'});
 assert.deepEqual(a.keyIds,{cancel:uiSourceId('Cancel'),extra:uiSourceId('New interface label'),hello:uiSourceId('Welcome back')});
 assert.equal(a.coverage.translated_components,1);assert.equal(a.coverage.unique_sources,4);assert.equal(a.coverage.existing_dictionary_keys,3);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'server/generated/ui-translation-catalog.json'),'utf8')),a.catalog);
});
