import test from 'node:test';
import assert from 'node:assert/strict';
import {initialPublicSession,publicSessionReducer as reduce,publicTotals,publicCartItems,LOCAL_COMPLIANCE_RULES} from './publicPOSSession.mjs';
import {demoReceiptMarkup} from './posDemoModel.mjs';

test('separate public sessions do not share merchant, product, order or settings state',()=>{
  const first=initialPublicSession(),second=initialPublicSession();
  assert.notEqual(first.products,second.products);assert.notEqual(first.merchant.settings,second.merchant.settings);
  const changed=reduce(first,{type:'merchant.save',value:{business_name:'Sample shop',merchant_id:'real-merchant',settings:{theme:'dark',solana_pay:{enabled:true,wallet_address:'real-wallet'},hardware:{barcodeScanner:{enabled:true}}}}});
  assert.equal(changed.merchant.business_name,'Sample shop');assert.equal(second.merchant.business_name,'openTILL Demo Café');
  assert.equal(changed.merchant.id,undefined);assert.equal(changed.merchant.merchant_id,undefined);
  assert.equal(changed.merchant.settings.solana_pay.enabled,false);assert.equal(changed.merchant.settings.hardware.barcodeScanner.enabled,false);
  assert.equal(changed.merchant.settings.currency,'USD');
});

test('catalog edits feed actual POS item shape with integer-cent prices and no foreign identity or image URL',()=>{
  let state=initialPublicSession();
  state=reduce(state,{type:'product.save',value:{name:'Sample special',price:5.01,department:'Drinks',stock_quantity:12,merchant_id:'foreign',image_url:'https://example.com/tracker',pricing_type:'weight'}});
  const product=state.products.at(-1);
  assert.equal(product.priceCents,501);assert.equal(product.merchant_id,undefined);assert.equal(product.image_url,'/duc-token.png');assert.equal(product.pricing_type,'fixed');
  state=reduce(state,{type:'cart.add',id:product.id});
  assert.equal(publicCartItems(state)[0].itemTotal,5.01);assert.equal(publicTotals(state).totalCents,539);
  const invalid=reduce(state,{type:'product.save',value:{name:'Bad price',price:Infinity}});assert.equal(invalid,state);
  assert.equal(reduce(state,{type:'cart.add',id:'real-merchant-product'}),state);
});

test('sample stock and archival operations are local and bounded',()=>{
  const state=initialPublicSession(),id=state.products[0].id;
  const stocked=reduce(state,{type:'inventory.save',values:{[id]:42}});
  assert.equal(stocked.products[0].stock_quantity,42);assert.equal(state.products[0].stock_quantity,30);
  assert.equal(reduce(state,{type:'inventory.save',values:{[id]:Infinity}}).products[0].stock_quantity,30);
  const archived=reduce(stocked,{type:'product.toggle',id});assert.equal(reduce(archived,{type:'cart.add',id}),archived);
});

test('customer preview discards contact details and account identifiers',()=>{
  const state=reduce(initialPublicSession(),{type:'customer.add',value:{name:'Fictional visitor',email:'not-stored@example.test',phone:'000',merchant_id:'real',wallet_address:'wallet'}});
  assert.deepEqual(Object.keys(state.customers.at(-1)).sort(),['id','loyalty_points','name']);
  assert.equal(state.customers.at(-1).name,'Fictional visitor');
});

test('kitchen tickets and sample online acceptance cannot replace an existing cart',()=>{
  let state=reduce(initialPublicSession(),{type:'cart.add',id:'cookie'});
  assert.equal(reduce(state,{type:'online.accept',id:'sample-online-1'}),state);
  state=reduce(state,{type:'kitchen.send'});assert.equal(state.cart.length,0);assert.equal(state.tickets.length,1);
  const withCart=reduce(state,{type:'cart.add',id:'cappuccino'});assert.equal(reduce(withCart,{type:'ticket.load',id:state.tickets[0].id}),withCart);
  const restored=reduce(state,{type:'ticket.load',id:state.tickets[0].id});assert.equal(restored.cart[0].id,'cookie');assert.equal(restored.tickets.length,0);
  const online=reduce(initialPublicSession(),{type:'online.accept',id:'sample-online-1'});assert.equal(online.cart[0].id,'cheese-pizza');assert.equal(online.onlineOrders.length,0);
});

test('local checkout refuses insufficient cash, snapshots receipts and resets the whole session',()=>{
  let state=reduce(initialPublicSession(),{type:'cart.add',id:'cookie'});
  state=reduce(state,{type:'discount',value:20});assert.equal(publicTotals(state).totalCents,258);
  assert.equal(reduce(state,{type:'sale.complete',method:'cash',cashReceived:'2.00'}),state);
  const paid=reduce(state,{type:'sale.complete',method:'cash',cashReceived:'5.00'});
  assert.equal(paid.receipt.changeCents,242);assert.equal(paid.receipts.length,1);assert.equal(paid.cart.length,0);
  assert.match(demoReceiptMarkup(paid.receipt),/Sample discount \(20%\)/);assert.match(demoReceiptMarkup(paid.receipt),/openTILL Demo Café/);
  assert.deepEqual(reduce(paid,{type:'reset'}),initialPublicSession());
});

test('the public adapter has no network, auth storage, wallet or hardware dependencies',async()=>{
  const priorFetch=globalThis.fetch;
  globalThis.fetch=()=>{throw new Error('Public demo attempted a network request');};
  try {
    for(const method of ['cash','card','solana']){
      let state=reduce(initialPublicSession(),{type:'cart.add',id:'cappuccino'});
      state=reduce(state,{type:'sale.complete',method,cashReceived:'10.00'});
      assert.equal(state.receipt.method,method);assert.equal(state.receipt.number,'DEMO-0001');
    }
    assert.deepEqual(await LOCAL_COMPLIANCE_RULES(),[]);
  } finally {globalThis.fetch=priorFetch;}
});
