import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const stripe=fs.readFileSync(new URL('../../src/components/payment/StripeTerminalPayment.jsx',import.meta.url),'utf8');
function slice(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);}
function harness({blocked=false,responseLost=false,unmount=false}={}){
 const writes=[],calls=[],errors=[],initial={current:{key:'a'.repeat(64)}},mounted={current:true};
 const context=vm.createContext({storageKey:'fixture',initial,mounted,order:null,orderId:'existing-draft',orderData:{items:[{product_id:'coffee'}],total:10},merchantId:'merchant',stationId:'station',staffProof:'proof',reader:'reader',
  sessionStorage:{setItem:(key,value)=>{if(blocked)throw Error('Blocked');writes.push(value);},getItem:()=>writes.at(-1)},setBusy(){},setError:value=>errors.push(value),setOrder(){},setStatus(){},callbacks:{current:{onPrepared(){},onCancel(){calls.push({name:'cancel-callback'});}}},clear(){calls.push({name:'clear-recovery'});},paid(){},
  stripeMerchantRequest:async(name,args)=>{calls.push({name,args});if(responseLost)throw Error('Response lost');if(unmount)mounted.current=false;return {order:{id:'existing-draft'},status:'open'};},
 });
 vm.runInContext(slice(stripe,'  const remember=','\n  const clear=')+slice(stripe,'  async function start()','\n  return <section')+';globalThis.startPayment=start;globalThis.cancelPayment=cancel;',context);
 return {context,calls,errors,writes,initial};
}
test('Stripe refuses provider dispatch when recovery storage is blocked',async()=>{
 const h=harness({blocked:true});await h.context.startPayment();assert.equal(h.calls.length,0);assert.ok(h.errors.some(error=>error.includes('session storage')));
});
test('Stripe persists original draft and cart before a lost preparation response',async()=>{
 const h=harness({responseLost:true});await h.context.startPayment();const saved=JSON.parse(h.writes[0]);
 assert.equal(saved.targetId,'existing-draft');assert.equal(saved.orderId,undefined);assert.equal(saved.orderData.total,10);
 assert.equal(h.calls[0].args.order_id,'existing-draft');assert.equal(h.calls[0].args.order_data.total,10);
});
test('Stripe does not start a reader charge after closing during preparation',async()=>{
 const h=harness({unmount:true});await h.context.startPayment();assert.deepEqual(h.calls.map(call=>call.name),['pos/prepare']);assert.equal(h.initial.current.orderId,'existing-draft');
});
test('lost Stripe preparation cannot discard its recovery key through Cancel',async()=>{
 const h=harness({responseLost:true});await h.context.startPayment();assert.equal(h.initial.current.dispatched,true);
 await h.context.cancelPayment();assert.deepEqual(h.calls.map(call=>call.name),['pos/prepare']);assert.ok(h.errors.some(error=>error.includes('preparation response is unconfirmed')));assert.equal(h.initial.current.key,'a'.repeat(64));
});

function receiptHarness({receipt,unmount=false,throws=false}={}){
 const calls=[],completed=[],mounted={current:true},reported={current:false},receiptPending={current:false};
 const context=vm.createContext({merchantId:'merchant',initial:{current:{orderId:'order'}},mounted,reported,receiptPending,clear:()=>calls.push('clear'),callbacks:{current:{onPaid:value=>completed.push(value)}},
  stripeMerchantRequest:async(name,args)=>{calls.push({name,args});if(throws)throw Error('Response lost');if(unmount)mounted.current=false;return receipt;},
 });
 vm.runInContext(slice(stripe,'  async function paid(','\n  useEffect')+';globalThis.complete=paid;',context);
 return {context,calls,completed,reported};
}
const paidResult={paid:true,status:'paid',order_id:'order',payment_id:'payment'};
const fullReceipt={...paidResult,order:{id:'order',merchant_id:'merchant',payment_provider:'stripe',payment_status:'paid',stripe_merchant_payment_id:'payment',total:25}};
test('paid cancel after refresh loads a full exact receipt before clearing recovery or notifying the parent',async()=>{
 const h=receiptHarness({receipt:fullReceipt});await h.context.complete(paidResult,{id:'order'});
 assert.equal(h.calls[0].name,'payment/status');assert.equal(h.calls[0].args.order_id,'order');assert.equal(h.calls[1],'clear');assert.equal(h.completed[0].order.merchant_id,'merchant');
 await h.context.complete(paidResult,{id:'order'});assert.equal(h.completed.length,1);
});
test('failed, mismatched or unmounted Stripe receipt recovery retains the pending key',async()=>{
 for(const options of [{throws:true},{unmount:true,receipt:fullReceipt},{receipt:{...fullReceipt,order:{...fullReceipt.order,merchant_id:'foreign'}}},{receipt:{...fullReceipt,payment_id:'other'}}]){
  const h=receiptHarness(options);await h.context.complete(paidResult,{id:'order'}).catch(()=>{});
  assert.equal(h.calls.includes('clear'),false);assert.equal(h.completed.length,0);assert.equal(h.reported.current,false);
 }
});
