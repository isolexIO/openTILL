import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness(file,props,{query='invoice=i1&token=public-invoice-access',invoke=async()=>{},sdk={mount:async()=>{},submit:async()=>{},onPaymentComplete:()=>()=>{}}}={}){
 let cursor=0,initial=true,tree,loads=0;
 const state=[],effects=[],pending=[],module={exports:{}};
 const react={useState(value){const i=cursor++;if(initial)state[i]=typeof value==='function'?value():value;return[state[i],next=>{state[i]=typeof next==='function'?next(state[i]):next;}];},useRef(value){const i=cursor++;if(initial)state[i]={current:value};return state[i];},useEffect(effect,deps){const i=cursor++,old=effects[i];if(!old||deps.some((v,n)=>v!==old.deps[n])){old?.cleanup?.();effects[i]={deps};pending.push(()=>effects[i].cleanup=effect());}}};
 const context=vm.createContext({module,exports:module.exports,URLSearchParams,console,crypto:{randomUUID:()=> 'fixture'},createElement:(type,props,...children)=>({type,props:{...props,children}}),Fragment:'Fragment',require:id=>{
  if(id==='react')return react;
  if(id==='@/components/payment/SiteInvoicePayment')return{__esModule:true,default:'SiteInvoicePayment'};
  if(id==='@/api/openTILLClient')return{openTILL:{functions:{invoke}}};
  if(id==='react-router-dom')return{useSearchParams:()=>[new URLSearchParams(query)]};
  if(id==='@/hooks/useMerchantPayments')return{__esModule:true,default:()=>({cardProvider:'north',northCardsAvailable:true})};
  if(id==='@/lib/moonPayCommerce')return{invoiceCardProvider:()=> 'north'};
  if(id==='@/components/payment/NorthCheckout')return{__esModule:true,default:'NorthCheckout',loadNorthCheckout:async()=>{loads++;return sdk;},northCheckoutLoadError:()=> 'Card setup unavailable'};
  if(id==='@/components/payment/NorthStorageCheckout')return{__esModule:true,default:'NorthStorageCheckout'};
  return new Proxy({},{get:(_,key)=>key==='__esModule'?true:key==='default'?id.split('/').at(-1):String(key)});
 }});
 vm.runInContext(transformSync(fs.readFileSync(new URL('../../src/'+file,import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'createElement',jsxFragment:'Fragment'}).code,context);
 const render=()=>{cursor=0;tree=module.exports.default(props);
  // PayInvoice dispatches to an isolated page for each invoice type. Render the selected merchant page too.
  if (file==='pages/PayInvoice.jsx' && typeof tree.type==='function') tree=tree.type(tree.props);
  initial=false;while(pending.length)pending.shift()();return tree;};render();
 return{render,get tree(){return tree;},get loads(){return loads;},exports:module.exports,unmount(){for(const e of effects)e?.cleanup?.();}};
}
const words=n=>Array.isArray(n)?n.map(words).join(' '):n&&typeof n==='object'?words(n.props?.children):String(n??'');
function find(n,match){if(!n||typeof n!=='object')return null;if(Array.isArray(n)){for(const item of n){const result=find(item,match);if(result)return result;}return null;}return match(n)?n:find(n.props?.children,match);}
const button=(h,label)=>find(h.tree,n=>['button','Button'].includes(n.type)&&words(n).includes(label));
test('site links render their own invoice page without loading a merchant or recurring billing',async()=>{
 const calls=[];
 const h=harness('pages/PayInvoice.jsx',{}, {query:'site_invoice=site1&invoice=i1&token=other',invoke:async name=>calls.push(name)});
 await flush();h.render();
 assert.equal(h.tree.type,'SiteInvoicePayment');
 assert.equal(h.tree.props.invoiceId,'site1');
 assert.deepEqual(calls,[]);
});
const file='components/payment/NorthStorageCheckout.jsx';
const session={id:'storage-1',amount:0,transaction_type:'STORAGE',mode:'fields',token:'opaque-fixture'};
const stored={status:'stored',provider:'north_storage',transaction_type:'STORAGE',session_id:session.id};

test('only verified storage for the same live session completes enrollment',()=>{
 const h=harness(file,{session:{...session,resume_only:true}}),complete=h.exports.northStorageComplete;
 assert.equal(complete(stored,session.id),true);
 for(const result of [{...stored,status:'paid'},{...stored,provider:'north'},{...stored,transaction_type:'SALE'},{...stored,session_id:'other'},{...stored,sandbox:true},{status:'stored'}])assert.equal(complete(result,session.id),false);
});

test('invalid or sandbox storage sessions cannot load Fields or call confirmation',async()=>{
 for(const changed of [{amount:1},{amount:'0'},{mode:'form'},{transaction_type:'SALE'},{sandbox:true}]){
  let confirmations=0;const h=harness(file,{session:{...session,...changed},confirm:async()=>confirmations++});
  await flush();h.render();assert.equal(h.loads,0);
  assert.equal(button(h,'Check card setup').props.disabled,true);
  await button(h,'Check card setup').props.onClick();assert.equal(confirmations,0);
 }
});

test('Fields submission is never trusted until server storage confirmation',async()=>{
 let submitted=0,confirmed=0,completed=0,resolve;
 const waiting=new Promise(r=>resolve=r);
 const h=harness(file,{session,confirm:async id=>{confirmed++;assert.equal(id,session.id);return waiting;},onStored:()=>completed++},{sdk:{mount:async(token)=>assert.equal(token,session.token),onPaymentComplete:()=>()=>{},submit:async()=>{submitted++;return{status:'paid',auth_guid:'untrusted'};}}});
 await flush();h.render();const action=button(h,'Save card and authorize billing').props.onClick();
 await flush();assert.equal(submitted,1);assert.equal(confirmed,1);assert.equal(completed,0);
 h.render();await button(h,'Card submitted for verification').props.onClick();assert.equal(submitted,1);
 resolve(stored);await action;assert.equal(completed,1);
});

test('late storage confirmation after closing cannot activate page state',async()=>{
 let completed=0,resolve;const pending=new Promise(r=>resolve=r);
 const h=harness(file,{session:{...session,resume_only:true},confirm:()=>pending,onStored:()=>completed++});
 const action=button(h,'Check card setup').props.onClick();h.unmount();resolve(stored);await action;assert.equal(completed,0);
});

test('ambiguous Fields error checks existing storage session without leaking provider text',async()=>{
 let verified=0,completed=0;
 const h=harness(file,{session,confirm:async()=>{verified++;return{status:'pending'};},onStored:()=>completed++},{sdk:{mount:async()=>{},onPaymentComplete:()=>()=>{},submit:async()=>{throw Error('secret-provider-token');}}});
 await flush();h.render();await button(h,'Save card and authorize billing').props.onClick();h.render();
 assert.equal(verified,1);assert.equal(completed,0);assert.doesNotMatch(words(h.tree),/secret-provider-token/);assert.match(words(h.tree),/not confirmed yet/);
});

test('paid invoice enrolls separately with explicit consent and never reopens SALE',async()=>{
 const calls=[];let active=false;
 const data=()=>({invoice:{id:'i1',merchant_id:'m1',status:'paid',amount:10,invoice_number:'INV-1'},merchant_name:'Merchant',recurring:{state:active?'active':'awaiting_storage',description:'10 USD monthly',terms_hash:'terms',storage_required:true,enrollment_available:!active}});
 const h=harness('pages/PayInvoice.jsx',{}, {invoke:async(name,body)=>{calls.push({name,body});if(name==='getInvoicePublic')return{data:data()};if(name==='createNorthStorageSession')return{data:{north_session:session}};if(name==='confirmNorthStorageSession'){active=true;return{data:stored};}throw Error('Unexpected call '+name);}});
 await flush();h.render();assert.match(words(h.tree),/invoice has been paid/);assert.match(words(h.tree),/Automatic billing is not active yet/);
 assert.equal(button(h,'Set up automatic billing').props.disabled,true);
 find(h.tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();
 await button(h,'Set up automatic billing').props.onClick();h.render();
 const storage=find(h.tree,n=>n.type==='NorthStorageCheckout');assert.ok(storage);assert.equal(storage.props.onPaid,undefined);
 const reply=await storage.props.confirm(session.id);storage.props.onStored(reply);await flush();h.render();
 assert.match(words(h.tree),/recurring schedule is active/);
 assert.equal(calls.filter(c=>c.name==='createInvoiceCheckoutSession'||c.name==='confirmNorthInvoicePayment').length,0);
 const requested=calls.find(c=>c.name==='createNorthStorageSession');assert.equal(requested.body.recurring_consent,true);assert.equal(requested.body.terms_hash,'terms');
});

test('uncertified storage leaves invoice paid and automatic billing unavailable',async()=>{
 const h=harness('pages/PayInvoice.jsx',{}, {invoke:async()=>({data:{invoice:{id:'i1',merchant_id:'m1',status:'paid',amount:10},recurring:{state:'awaiting_storage',storage_required:true,enrollment_available:false,description:'10 USD monthly'}}})});
 await flush();h.render();assert.equal(button(h,'Set up automatic billing'),null);assert.match(words(h.tree),/merchant needs to finish automatic billing setup/);assert.match(words(h.tree),/invoice has been paid/);
});
