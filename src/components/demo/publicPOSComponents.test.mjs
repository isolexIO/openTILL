import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

// Render the actual shared component functions with a small hook/JSX harness.
// Network and storage are traps, while UI primitives remain inert JSX nodes.
// This verifies the local callbacks prevent their real default side effects.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const files={Cart:'src/components/pos/Cart.jsx',ProductGrid:'src/components/pos/ProductGrid.jsx',CustomerSelector:'src/components/pos/CustomerSelector.jsx',GeneralTab:'src/components/settings/GeneralTab.jsx',ProductForm:'src/components/products/ProductForm.jsx',
  ApprovalScreen:'src/components/customer-display/ApprovalScreen.jsx',TipScreen:'src/components/customer-display/TipScreen.jsx',PaymentMethodSelectionScreen:'src/components/customer-display/PaymentMethodSelectionScreen.jsx',CardPaymentStatusScreen:'src/components/customer-display/CardPaymentStatusScreen.jsx',TransactionStatusScreen:'src/components/customer-display/TransactionStatusScreen.jsx'};
const names=new Set(['DialogFooter']);
for(const relative of Object.values(files)){
  const source=fs.readFileSync(path.join(root,relative),'utf8');
  for(const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"](?:lucide-react|@\/components\/ui\/[^'"]+)['"]/g)){
    for(const name of match[1].replace(/\/\/[^\n]*/g,'').split(',').map(s=>s.trim()).filter(Boolean)) names.add(name);
  }
}
const inertExports=[...names].map(name=>`export const ${name}=${JSON.stringify(name)};`).join('\n');
globalThis.__publicDemoHooks={effects:[]};
globalThis.__publicDemoApi=new Proxy({}, {get(){throw Error('Actual component attempted to access the live API');}});
const result=await build({stdin:{contents:Object.entries(files).map(([name,file])=>`export {default as ${name}} from ${JSON.stringify(path.join(root,file))};`).join('\n'),resolveDir:root,loader:'js'},bundle:true,format:'esm',platform:'node',write:false,jsx:'automatic',logLevel:'silent',alias:{'@':path.join(root,'src')},plugins:[{name:'isolated-component-harness',setup(builder){
  builder.onResolve({filter:/^(react(?:\/jsx-runtime)?|lucide-react|framer-motion|@\/components\/ui\/|@\/components\/SelectWrapper|@\/components\/shared\/DUCPrice|@\/api\/openTILLClient|@\/lib\/i18n\/useLanguage|@\/hooks\/useMerchantPayments|@\/components\/payment\/OpenTILLPaymentsLogo)/},args=>({path:args.path,namespace:'harness'}));
  builder.onLoad({filter:/.*/,namespace:'harness'},args=>{
    let contents;
    if(args.path==='react')contents=`export const useState=value=>[typeof value==='function'?value():value,()=>{}];export const useEffect=fn=>{globalThis.__publicDemoHooks.effects.push(fn);};`;
    else if(args.path==='react/jsx-runtime')contents=`export const Fragment='Fragment';export const jsx=(type,props)=>({type,props});export const jsxs=jsx;`;
    else if(args.path.includes('openTILLClient'))contents=`export const openTILL=globalThis.__publicDemoApi;`;
    else if(args.path.includes('useLanguage'))contents=`export const useLanguage=()=>({t:key=>key});`;
    else if(args.path==='framer-motion')contents=`export const motion=new Proxy({}, {get:(_,name)=>'motion.'+name});`;
    else if(args.path.includes('useMerchantPayments'))contents=`export default ()=>({cardsAvailable:true,ebtAvailable:true,solanaPayAvailable:true});`;
    else contents=`export default 'Inert';\n${inertExports}`;
    return {contents,loader:'js'};
  });
}}]});
const components=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return [];return [node,...nodes(node.props?.children)];}
function textOf(node){if(Array.isArray(node))return node.map(textOf).join(' ');if(typeof node==='string'||typeof node==='number')return String(node);return node&&typeof node==='object'?textOf(node.props?.children):'';}
function render(name,props){globalThis.__publicDemoHooks.effects=[];return components[name](props);}
async function effects(){for(const effect of globalThis.__publicDemoHooks.effects)effect();await new Promise(resolve=>setImmediate(resolve));}

test('actual Cart effect uses the supplied local compliance loader without touching API',async()=>{
  let reads=0;
  render('Cart',{cart:[],totals:{subtotal:'0.00',discountAmount:'0.00',taxAmount:'0.00'},settings:{currency:'USD',pricing_and_surcharge:{enable_dual_pricing:false}},loadComplianceRules:async()=>{reads++;return [];}});
  await effects();assert.equal(reads,1);
});

test('actual CustomerSelector create handler stays on the local callback',async()=>{
  let created=0,selected;
  const tree=render('CustomerSelector',{customers:[],selectedCustomer:null,onCreateCustomer:async value=>{created++;return {id:'sample',...value};},onSelectCustomer:value=>{selected=value;}});
  const add=nodes(tree).find(node=>node.props?.onClick&&nodes(node.props.children).length===0&&node.props.children==='Add Customer');
  assert.ok(add,'Actual Add Customer button exists');await add.props.onClick();assert.equal(created,1);assert.equal(selected.id,'sample');
});

test('actual ProductForm local save returns before any PIN storage lookup',async()=>{
  let saved;
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error('Public product form read auth storage');}});
  try{
    const tree=render('ProductForm',{product:{name:'Sample',price:4},onSaveLocal:async value=>{saved=value;}});
    await nodes(tree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
    assert.equal(saved.name,'Sample');assert.equal(saved.merchant_id,undefined);
  }finally{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage;}
});

test('actual GeneralTab preview changes no document theme or browser storage',async()=>{
  const priorWindow=globalThis.window, priorDocument=globalThis.document, priorStorage=globalThis.localStorage;
  globalThis.window={matchMedia:()=>({addEventListener(){},removeEventListener(){}})};
  globalThis.document=new Proxy({}, {get(){throw Error('Public GeneralTab modified document theme');}});
  globalThis.localStorage=new Proxy({}, {get(){throw Error('Public GeneralTab accessed browser storage');}});
  let theme;
  try{
    const tree=render('GeneralTab',{merchant:{business_name:'Sample',settings:{theme:'dark'}},onPreviewTheme:value=>{theme=value;},onSave:async()=>{}});
    await effects();assert.equal(theme,'dark');
    assert.equal(nodes(tree).some(node=>node.props?.children==='Delete My Merchant Account'),false);
  }finally{globalThis.window=priorWindow;globalThis.document=priorDocument;globalThis.localStorage=priorStorage;}
});

test('actual POS cart and product tiles display EUR without routing EUR values into DUC conversion',()=>{
  const settings={currency:'EUR',pricing_and_surcharge:{enable_dual_pricing:false},solana_pay:{enabled:true,wallet_address:'sample',network:'mainnet-beta',accepted_token:'DUC'}};
  const cart=render('Cart',{cart:[{id:'sample',name:'Coffee',quantity:1,itemTotal:10,modifiers:[]}],discountPercent:0,totals:{subtotal:'10.00',discountAmount:'0.00',taxAmount:'0.75',cardTotal:10.75},settings,loadComplianceRules:async()=>[]});
  assert.match(textOf(cart),/EUR\s*10\.75/);assert.equal(textOf(cart).includes('Solana Pay estimate'),false);
  const grid=render('ProductGrid',{products:[{id:'sample',name:'Coffee',price:10,modifiers:[]}],currency:'EUR',acceptsDUC:true,isMobile:false});
  assert.match(textOf(grid),/€10\.00/);assert.equal(nodes(grid).some(node=>node.type==='Inert'),false);
});

test('customer display preserves CAD order currency and historical USD regardless of current merchant currency',()=>{
  const order={currency:'CAD',order_number:'SAMPLE',subtotal:10,tax_amount:0.75,total:10.75,items:[{product_name:'Sample',quantity:1,item_total:10}]};
  for(const component of ['ApprovalScreen','TipScreen','CardPaymentStatusScreen','TransactionStatusScreen']){
    const tree=render(component,{order,settings:{currency:'EUR'},success:true});assert.match(textOf(tree),/CAD\s*10/);
    const historical=render(component,{order:{...order,currency:undefined},settings:{currency:'EUR'},success:true});assert.match(textOf(historical),/USD\s*10/);
  }
});

test('international customer display totals use saved currency and do not offer USD-only Solana or EBT',()=>{
  const tree=render('PaymentMethodSelectionScreen',{order:{currency:'EUR',subtotal:10,total:10.75,tax_amount:0.75,items:[{ebt_eligible:true,item_total:10,quantity:1}]},settings:{currency:'USD',pricing_and_surcharge:{enable_dual_pricing:false},solana_pay:{enabled:true,wallet_address:'sample'},payment_gateways:{ebt:{enabled:true}}}});
  const content=textOf(tree);assert.match(content,/EUR\s*10\.75/);assert.equal(content.includes('Solana Pay'),false);assert.equal(content.includes('EBT/SNAP'),false);
});
