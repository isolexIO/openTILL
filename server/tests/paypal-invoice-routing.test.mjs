import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../north-invoice-routes.js',import.meta.url),'utf8');
const start=source.indexOf(' const preference=commerce?.preferred_card_provider;'),end=source.indexOf(" const url='https://main.opentill.io/PayInvoice?",start);
assert.ok(start>0&&end>start);
async function provider({preference='paypal',solana=true,ready=true,terms=null,stripeReady=true,stripeCurrency='USD',currency='USD',invoiceProvider='north'}={}){
 const calls=[],context=vm.createContext({
  commerce:{preferred_card_provider:preference},m:{country:'US'},i:{merchant_id:'merchant',currency,payment_provider:invoiceProvider},terms,db:{},
  stripeMerchantCountry:m=>m.country,invoiceSolanaSettings:()=>({enabled:solana}),orderCurrency:i=>i.currency,
  getPayPalReadiness:async mid=>{calls.push(mid);return {ready};},
  requireNorthConfig:async()=>{calls.push('north');},requireMoonPayCommerceConfig:async()=>{calls.push('commerce');},
  stripeInvoices:{publicStatus:async mid=>{calls.push('stripe:'+mid);return {ready:stripeReady,currency:stripeCurrency};}},
  fail:(status,message)=>Object.assign(Error(message),{status}),
 });
 const result=await vm.runInContext('(async()=>{'+source.slice(start,end)+';return provider;})()',context);
 return {result,calls};
}
test('explicit PayPal invoice preference wins over optional Solana and verifies readiness',async()=>{
 assert.deepEqual(await provider(),{result:'paypal',calls:['merchant']});
 await assert.rejects(provider({ready:false}),{status:409});
});
test('existing recurring agreements do not switch to PayPal',async()=>{
 assert.deepEqual(await provider({preference:null,solana:false,terms:{state:'active'}}),{result:'north',calls:['north']});
});
test('US invoices honor openTILL PAY selection and fail closed when Stripe readiness or currency is wrong',async()=>{
 assert.deepEqual(await provider({preference:'stripe'}),{result:'stripe',calls:['stripe:merchant']});
 assert.deepEqual(await provider({preference:null,invoiceProvider:'stripe'}),{result:'stripe',calls:['stripe:merchant']});
 for(const input of [{stripeReady:false},{stripeCurrency:'GBP'}])await assert.rejects(provider({preference:'stripe',...input}),{status:409});
 assert.deepEqual(await provider({preference:'paypal',invoiceProvider:'stripe'}),{result:'paypal',calls:['merchant']});
 assert.deepEqual(await provider({preference:'stripe',terms:{state:'active'},solana:false}),{result:'north',calls:['north']});
});
