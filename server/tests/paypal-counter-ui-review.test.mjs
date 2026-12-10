import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const built=await build({entryPoints:[path.join(root,'src/components/payment/PayPalCounterPayment.jsx')],bundle:true,format:'esm',platform:'node',write:false,jsx:'automatic',logLevel:'silent',plugins:[{name:'counter-review-harness',setup(builder){
 builder.onResolve({filter:/^(react(?:\/jsx-runtime)?|qrcode|@\/api\/openTILLClient)$/},args=>({path:args.path,namespace:'harness'}));
 builder.onLoad({filter:/.*/,namespace:'harness'},args=>{
  const contents=args.path==='react'?`export const useState=value=>[value,next=>globalThis.__counterReview.states.push(next)];export const useRef=value=>({current:value});export const useEffect=fn=>globalThis.__counterReview.effects.push(fn);`
   :args.path==='react/jsx-runtime'?`export const Fragment='Fragment';export const jsx=(type,props)=>({type,props});export const jsxs=jsx;`
   :args.path==='qrcode'?`export default {toDataURL:async url=>{globalThis.__counterReview.qrs.push(url);return 'data:image/png;base64,fixture';}};`
   :`export const openTILL={functions:{invoke:(...args)=>globalThis.__counterReview.invoke(...args)},entities:{Order:{get:(...args)=>globalThis.__counterReview.get(...args)}}};`;
  return {contents,loader:'js'};
 });
}}]});
const {default:Counter}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return [];return [node,...nodes(node.props?.children)];}
const storageKey='opentill-paypal-counter:merchant:station';
const checkout={provider:'paypal',merchant_id:'merchant',target_type:'order',target_id:'draft',environment:'live',currency:'USD',checkout_id:'checkout',checkout_token:'token',status:'paid',capture_id:'capture',amount:10};
function mount({saved={key:'a'.repeat(64)},invoke,get=async()=>{throw Error('Unexpected receipt lookup');},onPaid=()=>{}}){
 const store=new Map([[storageKey,JSON.stringify(saved)]]),prior=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)}});
 globalThis.__counterReview={states:[],effects:[],qrs:[],invoke,get};
 const props={merchantId:'merchant',stationId:'station',orderId:'draft',orderData:{items:[],total:10},staffProof:'fixture-proof',onPaid};
 const wrapper=Counter(props),tree=typeof wrapper.type==='function'?wrapper.type(wrapper.props):wrapper;
 const cleanups=globalThis.__counterReview.effects.map(fn=>fn()).filter(fn=>typeof fn==='function');
 return {store,tree,cleanup(){cleanups.forEach(fn=>fn());},restore(){if(prior)Object.defineProperty(globalThis,'sessionStorage',prior);else delete globalThis.sessionStorage;}};
}
test('counter remembers an existing order before a request can lose its response',async()=>{
 let h;
 h=mount({invoke:async name=>{assert.equal(name,'createPayPalCounterCheckout');assert.equal(JSON.parse(h.store.get(storageKey)).orderId,'draft');throw Error('Response lost');}});
 try{const button=nodes(h.tree).find(node=>node.type==='button'&&node.props.children==='Show customer payment QR');assert.ok(button);await button.props.onClick();assert.equal(JSON.parse(h.store.get(storageKey)).orderId,'draft');}finally{h.cleanup();h.restore();}
});
test('PayPal does not dispatch a payment when browser recovery storage is blocked',async()=>{
 let calls=0;const h=mount({invoke:async()=>{calls++;throw Error('Must not dispatch');}});
 try{globalThis.sessionStorage.setItem=()=>{throw Error('Storage blocked');};const button=nodes(h.tree).find(node=>node.type==='button'&&node.props.children==='Show customer payment QR');await button.props.onClick();assert.equal(calls,0);assert.ok(globalThis.__counterReview.states.some(value=>typeof value==='string'&&value.includes('session storage')));}finally{h.cleanup();h.restore();}
});
test('closing while the final receipt loads cannot mark a subsequent cart paid',async()=>{
 let resolveReceipt,started,paid=0;const reached=new Promise(resolve=>started=resolve);
 const h=mount({invoke:async()=>({data:{success:true,order:{id:'draft',merchant_id:'merchant'},checkout}}),get:()=>{started();return new Promise(resolve=>resolveReceipt=resolve);},onPaid:()=>{paid++;}});
 try{
  const button=nodes(h.tree).find(node=>node.type==='button'&&node.props.children==='Show customer payment QR'),pending=button.props.onClick();await reached;h.cleanup();
  resolveReceipt({id:'draft',merchant_id:'merchant',payment_provider:'paypal',payment_status:'paid',transaction_id:'capture'});await pending;assert.equal(paid,0);assert.ok(h.store.has(storageKey),'unmount preserves the pending checkout for explicit recovery');
 }finally{h.restore();}
});
test('saved browser data cannot display a cached payment URL before merchant/order revalidation',async()=>{
 const h=mount({saved:{key:'a'.repeat(64),orderId:'draft',checkout:{...checkout,status:'open',checkout_url:'https://main.opentill.io/PayPalCheckout#id=foreign&token=foreign'}},invoke:async()=>({data:{...checkout,merchant_id:'foreign'}}),get:async()=>({id:'draft',merchant_id:'merchant'})});
 try{await new Promise(resolve=>setImmediate(resolve));assert.equal(globalThis.__counterReview.qrs.length,0);assert.equal(nodes(h.tree).filter(node=>node.type==='img').length,0);assert.ok(globalThis.__counterReview.states.some(value=>typeof value==='string'&&value.includes('does not match')));}finally{h.cleanup();h.restore();}
});
