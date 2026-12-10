import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {pricePayPalPOS,pricePayPalOnline} from '../paypal-pricing.js';
import {examplePizzaConfig,defaultPizzaSelection,quotePizza} from '../../shared/pizza.js';
after(async()=>{await pool.end();await northStore.end();});

const product={id:'p1',merchant_id:'m1',name:'Meal',price:10,modifiers:[{id:'extra',name:'Extra',group:'Options',price_adjustment:2,type:'add'},{name:'Remove side',price_adjustment:-1,type:'remove'}]};
const item=(modifiers=[],patch={})=>({product_id:'p1',quantity:1,modifiers,...patch});
const input=(items,total,patch={})=>({merchant_id:'m1',items,total,...patch});
const settings={tax_rate:0};
const pos=(items,total,products=[product],options={},patch={})=>pricePayPalPOS(input(items,total,patch),products,settings,false,options);
const group={id:'g1',merchant_id:'m1',name:'Milk',selection_type:'single',min_required:1,max_allowed:0,is_active:true,applies_to_product_ids:['p1'],options:[{id:'oat',name:'Oat',price_adjustment:1},{id:'soy',name:'Soy',price_adjustment:2},{id:'sold',name:'Sold out',price_adjustment:0,is_available:false}]};
const choice=(option_id,patch={})=>({group_id:'g1',option_id,...patch});

test('PayPal POS uses catalog base and modifiers, retaining canonical receipt details',()=>{
  const result=pos([item([{id:'extra',price_adjustment:-999,name:'Extra'},{name:'Remove side',price_adjustment:999}],{quantity:2,unit_price:0.01,item_total:0.02})],22);
  assert.equal(result.subtotal,22);assert.equal(result.items[0].unit_price,10);assert.equal(result.items[0].item_total,22);
  assert.deepEqual(result.items[0].modifiers.map(m=>m.price_adjustment),[2,-1]);assert.equal(result.surcharge_amount,0);
  assert.throws(()=>pos([item([{id:'extra'}])],10),/pricing changed/);
});
test('two lines of the same product retain different verified configurations',()=>{
  const result=pos([item([{id:'extra'}]),item([{name:'Remove side'}])],21);
  assert.deepEqual(result.items.map(i=>i.item_total),[12,9]);assert.deepEqual(result.items.map(i=>i.product_id),['p1','p1']);
});
test('unknown, duplicate, unavailable and ambiguous legacy modifiers fail closed',()=>{
  for(const mods of [[{name:'Invented'}],[{id:'extra'},{name:'Extra'}],[{id:'extra',name:'Forged'}],[{id:'extra',group:'Other'}]])assert.throws(()=>pos([item(mods)],12));
  assert.throws(()=>pos([item([{id:'extra'}])],12,[{...product,modifiers:[{...product.modifiers[0],is_available:false}]}]));
  assert.throws(()=>pos([item([{name:'Extra'}])],12,[{...product,modifiers:[product.modifiers[0],{name:'Extra',price_adjustment:1}]}]));
  assert.throws(()=>pos([item('not-an-array')],10));
});
test('grouped modifiers enforce application, required selections, maximums and availability',()=>{
  const options={modifierGroups:[group]};
  const result=pos([item([choice('oat',{price_adjustment:-9})])],11,[product],options);
  assert.equal(result.items[0].modifiers[0].price_adjustment,1);assert.equal(result.items[0].modifiers[0].group_id,'g1');
  for(const mods of [[],[choice('oat'),choice('soy')],[choice('oat'),choice('oat')],[choice('sold')],[choice('missing')]])assert.throws(()=>pos([item(mods)],11,[product],options));
  assert.throws(()=>pos([item([choice('oat')])],11,[product],{modifierGroups:[{...group,applies_to_product_ids:['other']}]}));
  assert.throws(()=>pos([item([choice('oat')])],11,[product],{modifierGroups:[{...group,merchant_id:'m2'}]}));
  assert.throws(()=>pos([item([choice('oat')])],11,[product],{modifierGroups:[{...group,is_active:false}]}));
});
test('group department/all-product application and multi-option limits use server configuration',()=>{
  const scoped={...product,department_id:'drinks'};
  const department={...group,selection_type:'multi',min_required:2,max_allowed:2,applies_to_product_ids:[],applies_to_department_ids:['drinks']};
  const result=pos([item([choice('oat'),choice('soy')])],13,[scoped],{modifierGroups:[department]});assert.equal(result.total,13);
  assert.throws(()=>pos([item([choice('oat')])],11,[scoped],{modifierGroups:[department]}));
  assert.equal(pos([item([choice('oat')])],11,[product],{modifierGroups:[{...group,applies_to_product_ids:[],apply_to_all_products:true}]}).total,11);
  assert.throws(()=>pos([item([choice('oat')])],11,[product],{modifierGroups:[{...group,min_required:2}]}),/configuration/);
});
test('catalog negative adjustments cannot produce negative or invalid unit totals',()=>{
  for(const price_adjustment of [-11,NaN,0.001,Infinity])assert.throws(()=>pos([item([{name:'Discount'}])],1,[{...product,modifiers:[{name:'Discount',price_adjustment}]}]));
});
test('pizza selections are repriced from current catalog and preserve base plus verified modifier',()=>{
  const pizza={...product,pizza_config:examplePizzaConfig,modifiers:[]};
  const selection={...defaultPizzaSelection(examplePizzaConfig),size:'large',toppings:[{id:'pepperoni',side:'left',portion:2}]};
  const quote=quotePizza(pizza,selection),marker={...quote.modifier,price_adjustment:-999,name:'Forged display'};
  const result=pos([item([marker],{quantity:2,unit_price:0.01})],32,[pizza]);
  assert.equal(result.items[0].unit_price,10);assert.equal(result.items[0].item_total,32);assert.deepEqual(result.items[0].modifiers,[quote.modifier]);
});
test('pizza marker deletion, stale version, forged options and duplicate toppings cannot bypass catalog',()=>{
  const pizza={...product,pizza_config:examplePizzaConfig,modifiers:[]};
  const marker=quotePizza(pizza,defaultPizzaSelection(examplePizzaConfig)).modifier;
  for(const modifiers of [[],[{...marker,type:undefined}],[{...marker,configuration_version:999}],[marker,marker],[{...marker,selection:{...marker.selection,size:'free'}}],[{...marker,selection:{...marker.selection,toppings:[{id:'pepperoni',side:'whole',portion:1},{id:'pepperoni',side:'whole',portion:1}]}}]])assert.throws(()=>pos([item(modifiers)],10,[pizza]));
  assert.throws(()=>pos([item([marker])],10,[product]));
});
test('POS preserves merchant scope, item availability, age verification and quantity limits',()=>{
  assert.throws(()=>pos([item()],10,[{...product,merchant_id:'m2'}]));
  for(const patch of [{is_active:false},{is_available:false},{age_restricted:true}])assert.throws(()=>pos([item()],10,[{...product,...patch}]));
  for(const quantity of [0,-1,1001,1.2])assert.throws(()=>pos([item([],{quantity})],10));
  assert.equal(pos([item()],10,[{...product,age_restricted:true}],{},{age_verification:{verified:true}}).total,10);
  assert.equal(pos([item([],{quantity:0.5})],5,[{...product,pricing_type:'weight'}]).total,5);
});
test('POS discount authorization and merchant tax calculation remain enforced after modifiers',()=>{
  const order=input([item([{id:'extra'}])],11,{discount_amount:2});
  assert.throws(()=>pricePayPalPOS(order,[product],{tax_rate:0.1},false),{status:403});
  const result=pricePayPalPOS(order,[product],{tax_rate:0.1},true);assert.equal(result.total,11);assert.equal(result.tax_amount,1);
});
test('open items require explicit caller authorization and cannot reprice normal catalog products',()=>{
  const open={product_id:'open-123',product_name:'Custom service',quantity:2,unit_price:7.5,is_open_item:true};
  assert.throws(()=>pos([open],15));
  const result=pos([open],15,[product],{allowOpenItems:true});assert.equal(result.items[0].unit_price,7.5);assert.equal(result.items[0].product_name,'Custom service');assert.equal(result.items[0].is_open_item,true);
  assert.throws(()=>pos([{...open,product_id:'p1'}],15,[product],{allowOpenItems:true}));
  assert.throws(()=>pos([{...open,modifiers:[{name:'Extra'}]}],15,[product],{allowOpenItems:true}));
  assert.throws(()=>pos([{...open,unit_price:-1}],15,[product],{allowOpenItems:true}));
  assert.throws(()=>pos([{...open,is_open_item:false}],15,[product],{allowOpenItems:true}));
});
test('online modifiers use server prices and retain existing delivery and tax rules',()=>{
  const result=pricePayPalOnline([item([{id:'extra',price_adjustment:0}],{quantity:2,unit_price:0.01})],[product],{tax_rate:0.1,online_ordering:{delivery_fee:3}},'delivery');
  assert.equal(result.total,29.4);assert.equal(result.items[0].unit_price,10);assert.equal(result.items[0].item_total,24);assert.equal(result.tax_amount,2.4);assert.equal(result.delivery_fee,3);
  assert.equal(pricePayPalOnline([item([choice('oat')])],[product],settings,'pickup',[group]).total,11);
});
test('online rejects open, age-restricted, invalid quantity and invalid tax items',()=>{
  const call=(row,p=product)=>pricePayPalOnline([row],[p],settings,'pickup');
  for(const row of [item([],{is_open_item:true}),item([],{quantity:0}),item([],{quantity:101}),item([],{quantity:0.5})])assert.throws(()=>call(row));
  for(const patch of [{is_open_item:true},{age_restricted:true},{tax_rate:-0.1},{tax_rate:1.1},{tax_rate:NaN},{is_active:false}])assert.throws(()=>call(item(),{...product,...patch}));
  assert.throws(()=>pricePayPalOnline([{product_id:'open-1',quantity:1,unit_price:1,is_open_item:true}],[],settings,'pickup'));
});
test('online uses catalog tax exemptions and overrides, preserves zero rates and rounds combined tax once',()=>{
  const products=[product,{...product,id:'exempt',tax_exempt:true,tax_rate:0.2},{...product,id:'override',tax_rate:0.05}];
  const items=products.map(p=>({product_id:p.id,quantity:1,tax_rate:0}));
  const result=pricePayPalOnline(items,products,{tax_rate:0.08,online_ordering:{delivery_fee:0}},'delivery');
  assert.equal(result.subtotal,30);assert.equal(result.tax_amount,1.3);assert.equal(result.total,31.3);assert.equal(result.delivery_fee,0);
  assert.deepEqual(result.items.map(i=>i.tax_rate),[0.08,0,0.05]);
  assert.equal(pricePayPalOnline([item()],[product],{tax_rate:0},'pickup').total,10);
  assert.equal(pricePayPalOnline([item()],[{...product,tax_rate:0}],{tax_rate:0.1},'pickup').total,10);
  assert.equal(pricePayPalOnline([item()],[{...product,tax_rate:null}],{tax_rate:null},'pickup').total,10.8);
  const small=[{...product,id:'small1',price:0.05},{...product,id:'small2',price:0.05}];
  assert.equal(pricePayPalOnline(small.map(p=>({product_id:p.id,quantity:1})),small,{tax_rate:0.1,online_ordering:{delivery_fee:1}},'delivery').tax_amount,0.01);
  for(const tax_rate of [-1,1.1,NaN,Infinity])assert.throws(()=>pricePayPalOnline([item()],[product],{tax_rate},'pickup'));
  for(const delivery_fee of [-1,NaN,Infinity])assert.throws(()=>pricePayPalOnline([item()],[product],{tax_rate:0,online_ordering:{delivery_fee}},'delivery'));
});
test('online pizza requires the same current catalog selection as POS',()=>{
  const pizza={...product,pizza_config:examplePizzaConfig,modifiers:[]},marker=quotePizza(pizza,{...defaultPizzaSelection(examplePizzaConfig),size:'large'}).modifier;
  assert.equal(pricePayPalOnline([item([marker])],[pizza],settings,'pickup').total,14);
  assert.throws(()=>pricePayPalOnline([item()],[pizza],settings,'pickup'));
  assert.throws(()=>pricePayPalOnline([item([{...marker,configuration_version:2}])],[pizza],settings,'pickup'));
});
