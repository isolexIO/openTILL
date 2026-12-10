import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parse} from '@babel/parser';

const source=fs.readFileSync(new URL('../../src/pages/POS.jsx',import.meta.url),'utf8');
const functions=new Map(),effects=[];
function visit(node){
 if(!node||typeof node!=='object')return;
 if(node.type==='VariableDeclarator'&&node.id?.type==='Identifier'&&['ArrowFunctionExpression','FunctionExpression'].includes(node.init?.type))functions.set(node.id.name,source.slice(node.init.start,node.init.end));
 if(node.type==='CallExpression'&&node.callee?.name==='useEffect'&&node.arguments[0]?.type==='ArrowFunctionExpression')effects.push(source.slice(node.arguments[0].start,node.arguments[0].end));
 for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
}
visit(parse(source,{sourceType:'module',plugins:['jsx']}));
function install(context,names){for(const name of names){assert.ok(functions.has(name),'Actual POS callback exists: '+name);vm.runInContext(`const ${name}=${functions.get(name)};globalThis.${name}=${name};`,context);}}

test('pending PayPal state blocks actual cart and competing-tender handlers before any other action',async()=>{
 const names=['addToCart','updateCartQuantity','removeFromCart','handleDiscountChange','handleCheckout','handleCashPayment','handleEbtPayment','handleCustomerTerminal','handleSolanaPayment','startInteractivePaymentFlow','processOrder','sendToKitchen','processTicketPayment'];
 for(const state of ['memory','saved','stripe-memory','stripe-saved']){
  let alerts=0;
  const context=vm.createContext({paypalPending:state==='memory',stripePending:state==='stripe-memory',settings:{merchant_id:'merchant'},stationId:'station',sessionStorage:{getItem:key=>(state==='saved'&&key==='opentill-paypal-counter:merchant:station'||state==='stripe-saved'&&key==='opentill-stripe-pending:merchant:station')?JSON.stringify({key:'a'.repeat(64)}):null},alert:()=>alerts++});
  install(context,['storedPaymentPending','hasPendingPayment',...names]);
  for(const name of names)await context[name]();
  assert.equal(alerts,names.length,'each handler stops before staff, cart, DB or provider work');
 }
});
test('recovery lock is scoped to the current merchant and station',()=>{
 const context=vm.createContext({paypalPending:false,stripePending:false,settings:{merchant_id:'merchant'},stationId:'station',sessionStorage:{getItem:key=>key==='opentill-paypal-counter:foreign:station'?JSON.stringify({key:'a'.repeat(64)}):null},alert:()=>assert.fail('unrelated checkout cannot lock this merchant')});
 install(context,['storedPaymentPending','hasPendingPayment']);assert.equal(context.hasPendingPayment(),false);
});
test('PayPal entry uses the unsigned cash catalog total plus tip and requires current staff authorization',()=>{
 for(const scenario of ['ready','no-proof','no-staff','demo','disabled','empty','resume']){
  const drafts=[],opened=[],alerts=[];let locks=0;
  const context=vm.createContext({
   hasPendingPayment:()=>false,storedPaymentPending:()=>false,requireStaff:()=>scenario!=='no-staff',staffProof:scenario==='no-proof'?null:'proof',lock:()=>locks++,paypalCounterAvailable:!['disabled','resume'].includes(scenario),paypalPending:scenario==='resume',stationId:'station',isDemo:false,isDemoSession:scenario==='demo',
   cart:['empty','resume'].includes(scenario)?[]:[{id:'coffee',quantity:2,price:10}],paypalOrderData:null,posCheckoutQuantity:item=>item.quantity,
   calculateTotals:()=>({discountAmount:'1.00',cashTotal:'19.00',cardTotal:'99.00'}),order:{tip_amount:2},selectedCustomer:null,tableNumber:null,ageVerificationData:null,
   settings:{merchant_id:'merchant'},setPayPalOrderScope(){},setPayPalOrderData:value=>drafts.push(value),setShowPaymentChoice(){},setShowPayment(){},setPayPalPaymentOpen:value=>opened.push(value),alert:value=>alerts.push(value),
  });
  install(context,['handlePayPalPayment']);context.handlePayPalPayment();
  assert.deepEqual(opened,['ready','resume'].includes(scenario)?[true]:[]);assert.equal(locks,scenario==='no-proof'?1:0);
  if(scenario==='ready'){assert.equal(drafts[0].total,21);assert.equal(drafts[0].surcharge_amount,0);assert.equal(drafts[0].discount_amount,1);assert.equal(drafts[0].items[0].quantity,2);}
 }
});
test('all dialog-close paths can retain an issued checkout while discarding an unsubmitted cart snapshot',()=>{
 for(const pending of [true,false]){
  const opened=[],flags=[],cleared=[],context=vm.createContext({settings:{merchant_id:'merchant'},stationId:'station',sessionStorage:{getItem:()=>pending?JSON.stringify({key:'a'.repeat(64)}):null},setPayPalPaymentOpen:value=>opened.push(value),setPayPalPending:value=>flags.push(value),setPayPalOrderData:value=>cleared.push(['data',value]),setPayPalOrderScope:value=>cleared.push(['scope',value])});
  install(context,['closePayPalPayment']);context.closePayPalPayment();assert.deepEqual(opened,[false]);assert.deepEqual(flags,[pending]);assert.equal(cleared.length,pending?0:2);
 }
});
const pollingEffect=effects.find(effect=>effect.includes('const fetchOrder = async'));
function polling({provider='paypal',deferred=false}={}){
 assert.ok(pollingEffect,'Actual order polling effect is available');
 const orders=[],clears=[],timers=[];let resolve;
 const paid={id:'draft',merchant_id:'merchant',status:'completed',payment_status:'paid',payment_method:'card',payment_provider:provider};
 const response=deferred?new Promise(done=>resolve=done):Promise.resolve(paid);
 const context=vm.createContext({settings:{merchant_id:'merchant'},stationId:'station',currentOrderId:'draft',viewMode:'pos',order:{id:'draft',status:'ready_for_payment'},waitingForCustomer:false,isDemoSession:false,orderContextRef:{current:{id:'draft',scope:'merchant:station'}},posMountedRef:{current:true},console:{log(){},error(){}},openTILL:{entities:{Order:{get:()=>response}}},setOrder:value=>orders.push(value),setLastReceipt(){},setTimeout:callback=>{timers.push(callback);return 1;},setInterval:()=>1,clearInterval(){},setCurrentOrderId:value=>clears.push(value),setCart(){},setShowPayment(){},setShowPaymentChoice(){},setWaitingForCustomer(){}});
 const cleanup=vm.runInContext(`(${pollingEffect})()`,context);
 return {context,orders,clears,timers,cleanup,resolve:()=>resolve(paid)};
}
test('verified PayPal and Stripe completion use their receipt callbacks, never delayed generic cart resets',async()=>{
 for(const provider of ['paypal','stripe']){const h=polling({provider});try{await new Promise(resolve=>setImmediate(resolve));assert.equal(h.orders.length,1);assert.equal(h.timers.length,0);assert.equal(h.clears.length,0);}finally{h.cleanup();}}
});
test('only the original pending provider can be resumed; competing Stripe and PayPal paths remain blocked',async()=>{
 for(const provider of ['paypal','stripe']){
  const context=vm.createContext({paypalPending:provider==='paypal',stripePending:provider==='stripe',settings:{merchant_id:'merchant'},stationId:'station',sessionStorage:{getItem:()=>null},alert(){}});
  install(context,['storedPaymentPending','hasPendingPayment']);assert.equal(context.hasPendingPayment(provider),false);assert.equal(context.hasPendingPayment(provider==='paypal'?'stripe':'paypal'),true);
  if(provider==='paypal'){context.cardProvider='stripe';install(context,['handleCardPayment']);await context.handleCardPayment();}
  else {install(context,['handlePayPalPayment']);context.handlePayPalPayment();}
 }
});
test('Stripe recovery remains available with an empty cart or a changed gateway preference, with a fresh PIN proof',async()=>{
 for(const scenario of ['resume','missing-proof','missing-station','denied']){
  const opened=[],scopes=[],drafts=[];let locks=0;
  const context=vm.createContext({stripePending:true,storedPaymentPending:()=>true,hasPendingPayment:provider=>{assert.equal(provider,'stripe');return false;},cardProvider:'north',cardsAvailable:false,isDemoSession:false,isDemo:false,requireStaff:()=>scenario!=='denied',terminalBusy:{current:false},staffProof:scenario==='missing-proof'?null:'proof',lock:()=>locks++,cart:[],stationId:scenario==='missing-station'?null:'station',stripeOrderData:null,settings:{merchant_id:'merchant'},calculateTotals:()=>({discountAmount:0,cashTotal:0}),order:null,selectedCustomer:null,tableNumber:null,ageVerificationData:null,setStripeOrderData:value=>drafts.push(value),setStripeOrderScope:value=>scopes.push(value),setStripePaymentOpen:value=>opened.push(value),setShowPaymentChoice(){},setShowPayment(){},alert(){}});
  install(context,['handleCardPayment']);await context.handleCardPayment();assert.deepEqual(opened,scenario==='resume'?[true]:[]);assert.equal(locks,scenario==='missing-proof'?1:0);if(scenario==='resume'){assert.deepEqual(scopes,['merchant:station']);assert.equal(drafts.length,1);}
 }
});
test('Stripe close keeps a dispatched recovery key and discards only an unsubmitted snapshot',()=>{
 for(const pending of [true,false]){
  const flags=[],cleared=[],context=vm.createContext({storedPaymentPending:provider=>{assert.equal(provider,'stripe');return pending;},setStripePaymentOpen(){},setStripePending:value=>flags.push(value),setStripeOrderData:value=>cleared.push(value),setStripeOrderScope:value=>cleared.push(value)});
  install(context,['closeStripePayment']);context.closeStripePayment();assert.deepEqual(flags,[pending]);assert.equal(cleared.length,pending?0:2);
 }
});
test('stale Stripe prepared, paid and cancelled callbacks cannot mutate another merchant or station',()=>{
 const context=vm.createContext({paymentScopeRef:{current:'new-merchant:new-station'},stripeOrderScope:'old-merchant:old-station'});
 install(context,['handleStripePrepared','handleStripePaid','handleStripeCancelled']);context.handleStripePrepared({id:'old-order'});context.handleStripePaid({paid:true,order_id:'old-order'});context.handleStripeCancelled();
});
test('late order polling and old completion timers cannot overwrite another cart or merchant context',async()=>{
 const late=polling({deferred:true});late.cleanup();late.resolve();await new Promise(resolve=>setImmediate(resolve));assert.equal(late.orders.length,0);assert.equal(late.clears.length,0);
 for(const change of [h=>{h.context.orderContextRef.current.id='new-order';},h=>{h.context.orderContextRef.current.scope='foreign:station';},h=>{h.context.posMountedRef.current=false;}]){
  const h=polling({provider:'north'});await new Promise(resolve=>setImmediate(resolve));assert.equal(h.timers.length,1);change(h);h.timers[0]();assert.equal(h.clears.length,0);h.cleanup();
 }
});
