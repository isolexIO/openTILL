import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {commerceReady,merchantCardProvider,invoiceCardProvider,verifiedCommerceCheckout,commerceCheckoutURL,commercePaymentConfirmed} from '../../src/lib/moonPayCommerce.js';
import {assertPaymentQuoteOpen} from '../../src/lib/paymentQuoteExpiry.js';

const ready={success:true,provider:'moonpay_commerce',ready:true,environment:'live',currency:'USD',settlement_currency:'USDC',network:'solana',preferred_card_provider:'moonpay_commerce'};
const checkout={...ready,checkout_id:'local-order-123',checkout_token:'opaque-order-token',status:'pending',amount:'12.34',expires_at:new Date(Date.now()+60000).toISOString(),checkout_url:'https://app.hel.io/charge/12345678-1234-1234-1234-123456789abc?cardonly=true'};

test('Merchant Commerce requires approved live USDC readiness and an explicit provider choice',()=>{
  assert.equal(commerceReady(ready),true);
  assert.equal(merchantCardProvider({commerce:ready,paypalReady:true,northReady:true}),'moonpay_commerce');
  for(const change of [{ready:false},{environment:'sandbox'},{network:'devnet'},{settlement_currency:'DUC'},{currency:'USDC'},{provider:'moonpay_gateway'}]){
    assert.equal(commerceReady({...ready,...change}),false);
    assert.equal(merchantCardProvider({commerce:{...ready,...change},paypalReady:true,northReady:true}),null);
  }
  assert.equal(merchantCardProvider({commerce:{...ready,preferred_card_provider:null},paypalReady:true,northReady:true}),'paypal');
  assert.equal(merchantCardProvider({commerce:{...ready,preferred_card_provider:'north'},paypalReady:true,northReady:false}),null);
  assert.equal(merchantCardProvider({commerce:null,paypalReady:true,northReady:true}),null);
});

test('Commerce URL is restricted to the provider charge path and never an onramp or arbitrary host',()=>{
  assert.equal(commerceCheckoutURL(checkout),checkout.checkout_url);
  for(const url of ['https://buy.moonpay.com/v2/buy','https://app.hel.io.evil.example/charge/123','http://app.hel.io/charge/123','https://app.hel.io/pay/123','https://secret@app.hel.io/charge/123','https://app.hel.io:444/charge/123',checkout.checkout_url+'&cardonly=false',checkout.checkout_url.replace('true','false'),checkout.checkout_url+'#paid=true'])assert.throws(()=>commerceCheckoutURL({...checkout,checkout_url:url}),/payment link/);
  for(const change of [{provider:'moonpay_gateway'},{settlement_currency:'DUC'},{network:'devnet'},{amount:0},{checkout_token:null}])assert.throws(()=>verifiedCommerceCheckout({...checkout,...change}),/verified/);
});

test('A different checkout result or provider return cannot confirm payment',()=>{
  assert.equal(commercePaymentConfirmed(checkout,checkout),false);
  assert.equal(commercePaymentConfirmed({...checkout,status:'pending',paid:true},checkout),false);
  assert.throws(()=>commercePaymentConfirmed({...checkout,status:'paid',checkout_id:'different-order'},checkout),/verified/);
  assert.throws(()=>commercePaymentConfirmed({...checkout,status:'paid',checkout_token:'different-token'},checkout),/verified/);
  assert.equal(commercePaymentConfirmed({...checkout,status:'paid'},checkout),true);
});

test('Actual Commerce completion callback only runs once after the matching verified server result',()=>{
  const source=fs.readFileSync(new URL('../../src/components/payment/MoonPayCommerceCheckout.jsx',import.meta.url),'utf8');
  const start=source.indexOf('  const accept=useCallback('),end=source.indexOf('\n  useEffect(()=>{let active=true;',start);
  const calls=[],context=vm.createContext({useCallback:fn=>fn,verifiedCommerceCheckout,commercePaymentConfirmed,checkoutRef:{current:null},setCheckout(){},setPaid(){},finished:{current:false},paidCallback:{current:data=>calls.push(data)}});
  vm.runInContext(source.slice(start,end)+'\nglobalThis.runAccept=accept;',context);
  context.runAccept(checkout,checkout);assert.equal(calls.length,0);
  assert.throws(()=>context.runAccept({...checkout,status:'paid',checkout_id:'another'},checkout));assert.equal(calls.length,0);
  context.runAccept({...checkout,status:'paid'},checkout);context.runAccept({...checkout,status:'paid'},checkout);assert.equal(calls.length,1);
});

test('An expired Commerce payment link is blocked even before the timer rerenders',()=>{
  const source=fs.readFileSync(new URL('../../src/components/payment/MoonPayCommerceCheckout.jsx',import.meta.url),'utf8');
  const start=source.indexOf('  function openPayment('),end=source.indexOf('\n  return <div',start);
  let prevented=false;const errors=[];
  const context=vm.createContext({checkout:{...checkout,expires_at:new Date(Date.now()-1).toISOString()},assertPaymentQuoteOpen,commerceCheckoutURL,setError:e=>errors.push(e)});
  vm.runInContext(source.slice(start,end),context);context.openPayment({preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.equal(errors.length,1);
});

test('An existing North recurring invoice never switches to Commerce or PayPal',()=>{
  for(const provider of ['moonpay_commerce','paypal','north',null]){
    assert.equal(invoiceCardProvider({recurring:{terms_hash:'agreed'},provider,northAvailable:true}),'north');
    assert.equal(invoiceCardProvider({recurring:{terms_hash:'agreed'},provider,northAvailable:false}),null);
    assert.equal(invoiceCardProvider({recurring:null,provider,northAvailable:false}),provider);
  }
});

test('Commerce mobile checkout sends the unlocked station proof rather than treating a URL link as authorization',async()=>{
  const source=fs.readFileSync(new URL('../../src/api/openTILLClient.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  const start=source.indexOf('invoke: async (name, payload = {}) => {');
  const end=source.indexOf('\n    },\n  },\n  integrations:',start);
  const requests=[];
  const context=vm.createContext({window:{sessionStorage:{getItem:key=>key==='opentill_mobile_access_station-link'?'verified-station-jwt':null}},request:async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});return{success:true};},setToken(){throw new Error('Must not change login');}});
  vm.runInContext('globalThis.invoke = '+source.slice(start+'invoke: '.length,end)+'\n}',context);
  await context.invoke('createMoonPayCommerceCheckout',{target_type:'order',merchant_id:'merchant-1',order_id:'order-1',mobile_token:'station-link'});
  assert.equal(requests[0].body.mobile_access_token,'verified-station-jwt');
  assert.equal(requests[0].body.order_id,'order-1');
});

test('Changing the Commerce merchant binding clears old approval and activation in the actual form handler',()=>{
  const source=fs.readFileSync(new URL('../../src/components/payment/MoonPayCommerceSettings.jsx',import.meta.url),'utf8');
  const start=source.indexOf('  const update='),end=source.indexOf('\n  async function action',start);
  let form={enabled:true,card_payments_approved:true,company_id:'old',settlement_wallet:'old-wallet'};
  const context=vm.createContext({setForm:callback=>{form=callback(form);}});
  vm.runInContext(source.slice(start,end)+'\nglobalThis.runUpdate=update;',context);
  context.runUpdate('company_id','new');assert.equal(form.enabled,false);assert.equal(form.card_payments_approved,false);
  form={...form,enabled:true,card_payments_approved:true};context.runUpdate('settlement_wallet','new-wallet');assert.equal(form.enabled,false);assert.equal(form.card_payments_approved,false);
});
