import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import {Keypair, PublicKey} from '@solana/web3.js';
import crypto from 'node:crypto';
import {pricePayPalOnline} from '../paypal-pricing.js';
import {examplePizzaConfig,defaultPizzaSelection,quotePizza} from '../../shared/pizza.js';

const online=fs.readFileSync(new URL('../../src/pages/OnlineMenu.jsx',import.meta.url),'utf8');
const wallet=fs.readFileSync(new URL('../../src/components/settings/WalletPaymentsTab.jsx',import.meta.url),'utf8');
const solanaScreen=fs.readFileSync(new URL('../../src/components/customer-display/SolanaPayScreen.jsx',import.meta.url),'utf8');
const optionsSource=fs.readFileSync(new URL('../../src/components/online-menu/OnlineMenuOptions.jsx',import.meta.url),'utf8');
const slice=(source,start,end)=>{
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from,'Payment regression harness must locate the real implementation');
  return source.slice(from,to);
};
const helpers=slice(wallet,'function validSolanaAddress(', '\nfunction WalletOptionButton');
const receiving=Keypair.generate().publicKey.toBase58(),mint=Keypair.generate().publicKey.toBase58();

test('online Solana screen passes its exact order capability to the payment request',async()=>{
  const element=online.match(/<SolanaPayScreen\b[\s\S]*?\/>/)[0];
  const checkoutToken='f'.repeat(64),order={id:'online-123',merchant_id:'merchant-1',total:12.34};
  const bindings=vm.createContext({React:{createElement:(_type,props)=>props},SolanaPayScreen:'SolanaPayScreen',currentOrder:order,merchant:{settings:{}},northCheckoutKey:{current:checkoutToken},handleSolanaPaymentComplete:()=>{}});
  vm.runInContext(transformSync('globalThis.props=('+element+');',{loader:'jsx'}).code,bindings);
  assert.equal(bindings.props.key,order.id,'Switching targets must remount the payment screen');
  assert.equal(bindings.props.targetType,'online_order');
  assert.equal(bindings.props.checkoutToken,checkoutToken);
  const calls=[];
  const state={...bindings.props,reference:'',token:'USDC',console:{log(){},error(){}},openTILL:{functions:{invoke:async(name,args)=>{
    calls.push({name,args});
    return name==='createSolanaPayTransaction'?{data:{success:true,reference:'payment-reference',paymentUrl:'solana:fixture',amount:12.34,token:'USDC'}}:{data:{success:true,qrCode:'data:image/png;base64,fixture'}};
  }}}};
  for(const setter of ['setStatus','setError','setPaymentUrl','setExpiresAt','setCheckedExpired','setNoPaymentSent','setToken','setNetwork','setCheckAttempts','setTokenPrice','setTokenAmount','setFeeQuote','setReference','setQrCode'])state[setter]=()=>{};
  const payment=vm.createContext({...state,invoiceToken:undefined,mobileToken:undefined});
  vm.runInContext(slice(solanaScreen,'  const initiateSolanaPayment =','\n  const checkTransaction')+'\nglobalThis.start=initiateSolanaPayment;',payment);
  await payment.start();
  assert.equal(calls.length,2);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),{name:'createSolanaPayTransaction',args:{target_type:'online_order',fee_disclosure_version:1,merchant_id:order.merchant_id,order_id:order.id,checkout_token:checkoutToken}});
});

function saveHarness({result=true,draft={},address=receiving,changeScope=false}={}){
  const calls=[],messages=[],busy=[];
  const scope={current:0};
  const context=vm.createContext({PublicKey,merchant:{id:'merchant-1',settings:{tax_rate:0.07}},solanaPay:{enabled:true,network:'mainnet',accepted_token:'USDC',...draft},primaryWallet:address,saving:false,merchantScope:scope,setSaving:value=>busy.push(value),showMsg:(type,text)=>messages.push({type,text}),onSave:async updates=>{calls.push(updates);if(changeScope)scope.current++;return result;}});
  vm.runInContext(helpers+slice(wallet,'  const handleSavePayments =','\n  const copyAddr')+'\nglobalThis.save=handleSavePayments;',context);
  return {context,calls,messages,busy};
}

test('merchant wallet setup never claims success when settings save returns false',async()=>{
  const h=saveHarness({result:false});await h.context.save();
  assert.equal(h.calls.length,1);assert.equal(h.messages.length,1);assert.equal(h.messages[0].type,'error');
  assert.match(h.messages[0].text,/not saved/);assert.deepEqual(h.busy,[true,false]);
});

test('custom mint is editable, validated and preserved in the merchant save',async()=>{
  assert.match(wallet,/id="merchant-solana-custom-mint"[^>]+value=\{solanaPay\.custom_token_mint \|\| ''\}/);
  const h=saveHarness({draft:{accepted_token:'CUSTOM',custom_token_mint:' '+mint+' ',custom_token_symbol:'TEST'},address:' '+receiving+' '});
  await h.context.save();assert.equal(h.calls.length,1);
  const saved=h.calls[0].settings;
  assert.equal(saved.solana_pay.custom_token_mint,mint);assert.equal(saved.solana_pay.wallet_address,receiving);assert.equal(saved.solana_pay.custom_token_symbol,'TEST');assert.equal(saved.tax_rate,0.07);assert.equal(h.messages[0].type,'success');
});

for(const [description,options] of [
  ['invalid receiving address',{address:'invalid'}],
  ['missing custom mint',{draft:{accepted_token:'CUSTOM'}}],
  ['invalid custom mint',{draft:{accepted_token:'CUSTOM',custom_token_mint:'invalid'}}],
  ['devnet on a live merchant',{draft:{network:'devnet'}}],
  ['unsupported token',{draft:{accepted_token:'FAKE'}}],
])test(`invalid wallet setup does not call save: ${description}`,async()=>{
  const h=saveHarness(options);await h.context.save();assert.equal(h.calls.length,0);assert.equal(h.messages[0].type,'error');
});

test('pausing payments does not require repairing stale token configuration',async()=>{
  const h=saveHarness({address:'',draft:{enabled:false,accepted_token:'CUSTOM',custom_token_mint:''}});await h.context.save();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].settings.solana_pay.enabled,false);assert.equal(h.messages[0].type,'success');
});

test('a prior merchant save cannot display success after changing merchant',async()=>{
  const h=saveHarness({changeScope:true});await h.context.save();
  assert.equal(h.calls.length,1);assert.equal(h.messages.length,0);assert.deepEqual(h.busy,[true]);
});

function cartTotals({taxRate=0.08,deliveryFee=0,fulfillment='delivery',demo=false,reward=null,cart=[{item_total:10}]}={}){
  const context=vm.createContext({cart,merchant:{settings:{tax_rate:taxRate,online_ordering:{delivery_fee:deliveryFee}}},customerInfo:{fulfillment_type:fulfillment},currentUser:{demo_session:demo},selectedReward:reward});
  vm.runInContext(slice(online,'  const calculateTotals =','\n  const resetOrderState')+'\nglobalThis.total=calculateTotals();',context);
  return JSON.parse(JSON.stringify(context.total));
}

test('online order summary preserves zero tax and zero delivery fee',()=>{
  assert.deepEqual(cartTotals({taxRate:0,deliveryFee:0}),{subtotal:'10.00',rewardDiscount:'0.00',deliveryFee:'0.00',taxAmount:'0.00',total:'10.00'});
});

test('online summary matches server tax rounding and excludes delivery from the taxable subtotal',()=>{
  assert.deepEqual(cartTotals({taxRate:0.0725,deliveryFee:4.99}),{subtotal:'10.00',rewardDiscount:'0.00',deliveryFee:'4.99',taxAmount:'0.73',total:'15.72'});
});

test('unsupported live reward discounts cannot produce an unpayable discounted quote',()=>{
  const reward={reward_type:'fixed_discount',discount_value:2};
  assert.equal(cartTotals({reward}).rewardDiscount,'0.00');
  assert.equal(cartTotals({reward,demo:true}).rewardDiscount,'2.00');
  assert.match(online,/currentUser\?\.demo_session === true && customerInfo.phone && merchant\?\.settings\?\.loyalty_program\?\.enabled/);
});

test('tax-exempt and individually taxed products use their exact effective rates',()=>{
  const totals=cartTotals({taxRate:0.08,cart:[{item_total:10,tax_exempt:true},{item_total:10,tax_rate:0.05},{item_total:10}]});
  assert.equal(totals.subtotal,'30.00');assert.equal(totals.taxAmount,'1.30');assert.equal(totals.total,'31.30');
});

test('invalid catalog tax settings cannot silently become zero-tax customer quotes',()=>{
  for(const rate of [-1,2,'invalid'])assert.match(cartTotals({taxRate:rate}).error,/invalid price or tax/);
});

async function loadMenu({linked='requested-merchant',user=null,responseId=linked,reject=false}={}) {
  const calls=[],errors=[],merchants=[],products=[];
  const state={linkedMerchantId:linked,menuLoad:{current:0},useCallback:fn=>fn,crypto,northCheckoutKey:{current:''},checkoutFingerprint:{current:null},paymentChoiceTouched:{current:false},loadUserData(){},openTILL:{auth:{me:async()=>{if(!user)throw Error('Not signed in');return user;}},publicOnlineMenu:async id=>{calls.push(id);if(reject)throw Error('Menu unavailable');return {success:true,merchant:{id:responseId||id},products:[{id:'item-1',merchant_id:responseId||id}],modifier_groups:[],demo:false};}}};
  for(const setter of ['setLoading','setModifierGroups','setCart','setPastOrders','setFavoriteProducts','setShowCheckout','setSelectedProductForModifiers','setCurrentOrder','setCommerceTarget','setPaypalTarget','setNorthSession','setShowSolanaPayModal','setSelectedReward','setPaymentMethod','setCurrentUser','setCustomerInfo'])state[setter]=()=>{};
  state.setMenuError=value=>errors.push(value);state.setMerchant=value=>merchants.push(value);state.setProducts=value=>products.push(value);
  const context=vm.createContext(state);
  vm.runInContext(slice(online,'  const loadInitialData =','\n  useEffect(() => {')+'\nglobalThis.load=loadInitialData;',context);
  await context.load();return {calls,errors,merchants,products};
}

test('anonymous shoppers load only the explicitly linked public merchant menu',async()=>{
  const h=await loadMenu();assert.deepEqual(h.calls,['requested-merchant']);assert.equal(h.merchants.at(-1).id,'requested-merchant');assert.equal(h.products.at(-1)[0].merchant_id,'requested-merchant');assert.deepEqual(h.errors,['']);
});

test('a merchant link takes priority over another merchant signed in on the same browser',async()=>{
  const h=await loadMenu({user:{id:'merchant-owner',merchant_id:'other-merchant'}});assert.deepEqual(h.calls,['requested-merchant']);assert.equal(h.merchants.at(-1).id,'requested-merchant');
});

test('missing merchant and wrong-tenant responses never fall back to an arbitrary catalog',async()=>{
  const missing=await loadMenu({linked:null});assert.equal(missing.calls.length,0);assert.match(missing.errors.at(-1),/No merchant was specified/);
  const mismatch=await loadMenu({responseId:'wrong-merchant'});assert.equal(mismatch.merchants.at(-1),null);assert.equal(mismatch.products.at(-1).length,0);assert.match(mismatch.errors.at(-1),/unavailable/);
});

test('public menu failure does not fall back to private generic product or merchant reads',async()=>{
  const h=await loadMenu({reject:true});assert.deepEqual(h.calls,['requested-merchant']);assert.match(h.errors.at(-1),/Menu unavailable/);assert.equal(h.merchants.at(-1),null);
});

test('required online options and pizza selections reach the canonical pricing validator intact',()=>{
  const context=vm.createContext({});
  vm.runInContext(slice(optionsSource,'export function onlineProductGroups','\nexport default').replaceAll('export function','function')+'\nglobalThis.group=onlineProductGroups;globalThis.select=onlineSelectedModifiers;',context);
  const product={id:'pizza-1',merchant_id:'m1',name:'Pizza',price:10,pizza_config:examplePizzaConfig,modifiers:[{id:'bag',name:'Bag',price_adjustment:0.25}]};
  const group={id:'drink',merchant_id:'m1',name:'Drink',selection_type:'single',min_required:1,max_allowed:1,applies_to_product_ids:['pizza-1'],options:[{id:'tea',name:'Tea',price_adjustment:1}]};
  const groups=context.group(product,[group,{...group,id:'other',merchant_id:'m2'}]);
  assert.equal(groups.length,2,'Other merchants’ groups cannot be selected');
  assert.throws(()=>context.select(groups,[]),/Choose 1 options/);
  const selected=groups.flatMap(g=>g.options.map(o=>o.selectionKey));
  const modifiers=JSON.parse(JSON.stringify(context.select(groups,selected)));
  const pizza=quotePizza(product,defaultPizzaSelection(examplePizzaConfig));
  const priced=pricePayPalOnline([{product_id:product.id,quantity:2,modifiers:[pizza.modifier,...modifiers]}],[product],{merchant_id:'m1',tax_rate:0.08},'pickup',[group]);
  assert.equal(priced.subtotal,22.50);assert.equal(priced.tax_amount,1.80);assert.equal(priced.total,24.30);assert.equal(priced.items[0].modifiers[0].configuration_version,examplePizzaConfig.version);
});
