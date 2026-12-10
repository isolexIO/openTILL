import test from 'node:test';
import assert from 'node:assert/strict';
import {selectCardProvider} from '../../src/lib/cardGatewayRouting.js';
const routing={success:true,gateways:['north','paypal','moonpay_commerce'].map(id=>({id,enabled:true})),north_ready:true,terminal_ready:true,requested_terminal_provider:null};
const commerce={success:true,provider:'moonpay_commerce',ready:true,environment:'live',currency:'USD',settlement_currency:'USDC',network:'solana',preferred_card_provider:null};
test('pausing one gateway does not hide unrelated available card providers',()=>{
 for(const disabled of ['moonpay_commerce','north']){
  const r={...routing,gateways:routing.gateways.map(g=>({...g,enabled:g.id!==disabled}))};
  assert.equal(selectCardProvider({routing:r,commerce,paypalReady:true}),'paypal');
 }
 assert.equal(selectCardProvider({routing:{...routing,gateways:routing.gateways.map(g=>({...g,enabled:g.id!=='paypal'}))},commerce,paypalReady:true}),'north');
});
test('an explicit disabled hosted preference cannot silently route to another processor',()=>{
 const r={...routing,gateways:routing.gateways.map(g=>({...g,enabled:g.id!=='moonpay_commerce'}))};
 assert.equal(selectCardProvider({routing:r,commerce:{...commerce,preferred_card_provider:'moonpay_commerce'},paypalReady:true}),null);
});
test('POS requires a ready terminal while online checkout uses independent hosted readiness',()=>{
 const r={...routing,terminal_ready:false,requested_terminal_provider:'cardpointe'};
 assert.equal(selectCardProvider({routing:r,commerce,inPerson:true}),null);
 assert.equal(selectCardProvider({routing:r,commerce,inPerson:false}),'north');
 assert.equal(selectCardProvider({routing:r,commerce,inPerson:true,paypalReady:true}),null);
});

test('in-person routing never falls back to hosted cards for any online preference',()=>{
 for(const preferred_card_provider of [null,'paypal','moonpay_commerce','north']){
  for(const requested_terminal_provider of [null,'north','shift4','cardpointe']){
   for(const terminal_ready of [false,true]){
    for(const northEnabled of [false,true]){
     const r={...routing,terminal_ready,requested_terminal_provider,gateways:routing.gateways.map(g=>({...g,enabled:g.id==='north'?northEnabled:true}))};
     const selected=selectCardProvider({routing:r,commerce:{...commerce,preferred_card_provider},paypalReady:true,inPerson:true});
     assert.equal(selected,terminal_ready&&northEnabled&&[null,'north'].includes(requested_terminal_provider)?'north':null);
    }
   }
  }
 }
});
test('explicit North terminal preference takes priority only for in-person checkout and fails closed',()=>{
 const r={...routing,requested_terminal_provider:'north'};
 assert.equal(selectCardProvider({routing:r,commerce,paypalReady:true,inPerson:true}),'north');
 assert.equal(selectCardProvider({routing:r,commerce,paypalReady:true}),'paypal');
 assert.equal(selectCardProvider({routing:{...r,terminal_ready:false},commerce,paypalReady:true,inPerson:true}),null);
 assert.equal(selectCardProvider({routing:null,commerce,paypalReady:true}),null);
});

test('Stripe selection in US and other countries requires readiness and preserves explicit processor preferences',()=>{
 const r={...routing,merchant_country:'GB',stripe_ready:true,stripe_terminal_ready:true,gateways:[...routing.gateways,{id:'stripe',enabled:true}]};
 assert.equal(selectCardProvider({routing:r,commerce}), 'stripe');
 assert.equal(selectCardProvider({routing:r,commerce:{...commerce,preferred_card_provider:'paypal'},paypalReady:true}),'paypal');
 assert.equal(selectCardProvider({routing:{...r,stripe_ready:false},commerce:{...commerce,preferred_card_provider:'stripe'},paypalReady:true}),null);
 assert.equal(selectCardProvider({routing:r,commerce:null,paypalReady:true}),null);
 assert.equal(selectCardProvider({routing:{...r,requested_terminal_provider:'north'},commerce,inPerson:true}),'north');
 assert.equal(selectCardProvider({routing:{...r,requested_terminal_provider:'stripe'},commerce,inPerson:true}),'stripe');
 const us={...r,merchant_country:'US'};
 assert.equal(selectCardProvider({routing:us,commerce}),'stripe');
 assert.equal(selectCardProvider({routing:{...us,requested_terminal_provider:'stripe'},commerce,inPerson:true}),'stripe');
 assert.equal(selectCardProvider({routing:{...us,stripe_terminal_ready:false,requested_terminal_provider:'stripe'},commerce,inPerson:true}),null);
 assert.equal(selectCardProvider({routing:{...us,gateways:us.gateways.map(g=>({...g,enabled:g.id!=='stripe'}))},commerce:{...commerce,preferred_card_provider:'stripe'}}),null);
});
