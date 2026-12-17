import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {Keypair,PublicKey} from '@solana/web3.js';
import {createSolanaIntent,confirmSolanaPayment,createSolanaPOSOrder,createSolanaOnlineOrder} from '../solana-pay-workflows.js';
import {examplePizzaConfig,defaultPizzaSelection,quotePizza} from '../../shared/pizza.js';

const MINT='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const clone=value=>JSON.parse(JSON.stringify(value));
function database(seed){
 let records=new Map(seed.map(([entity,record])=>[entity+':'+record.id,clone(record)])),before;
 const log=[];let gatewayEnabled=true;
 const db={
  async beginTransaction(){before=new Map([...records].map(([key,value])=>[key,clone(value)]));},
  async commit(){before=null;},async rollback(){if(before)records=before;before=null;},release(){},
  async query(sql,args=[]){
   log.push({sql,args});
   if(sql.startsWith('SELECT enabled,fee_bps,wallet,version FROM solana_pay_fee_config'))return [[db.fee||{enabled:0,fee_bps:0,wallet:'',version:0}]];
   if(sql==='SELECT provider,enabled,version FROM card_gateway_availability')return [[{provider:'solana_pay',enabled:gatewayEnabled?1:0,version:0}]];
   if(sql.includes('FROM moonpay_commerce_attempts'))return [[]];if(sql.includes('FROM paypal_payment_attempts'))return [[]];
   if(sql.startsWith('SELECT id,record_json FROM entity_records')&&sql.includes('ORDER BY created_at'))return [[...records].filter(([key])=>key.startsWith(args[0]+':')).map(([,record])=>({id:record.id,record_json:clone(record)}))];
   if(sql.startsWith('SELECT id,record_json FROM entity_records')){const record=records.get(args[0]+':'+args[1]);return [record?[{id:record.id,record_json:clone(record)}]:[]];}
   if(sql.startsWith('SELECT invoice_id FROM north_recurring_agreements')||sql.startsWith('SELECT id FROM north_payment_attempts'))return [[]];
   if(sql.startsWith('INSERT INTO entity_records')){const [entity,id,json]=args,key=entity+':'+id;if(records.has(key))throw Object.assign(Error('Duplicate record'),{code:'ER_DUP_ENTRY'});records.set(key,JSON.parse(json));return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE entity_records SET record_json=')){const [json,entity,id]=args;assert.ok(records.has(entity+':'+id));records.set(entity+':'+id,JSON.parse(json));return [{affectedRows:1}];}
   if(sql.startsWith('INSERT INTO audit_logs'))return [{affectedRows:1}];
   throw Error('Unexpected mock query: '+sql);
  }
 };
 return {setFee:fee=>{db.fee=fee;},setGateway:enabled=>{gatewayEnabled=enabled;},query:db.query,getConnection:async()=>db,record:(entity,id)=>records.get(entity+':'+id),set:(entity,record)=>records.set(entity+':'+record.id,clone(record)),records:()=>[...records],log};
}
function fixture(extra=[]){
 const wallet=Keypair.generate().publicKey.toBase58();
 const merchant={id:'merchant-1',status:'active',settings:{solana_pay:{enabled:true,wallet_address:wallet,accepted_token:'USDC',network:'mainnet'}}};
 const order={id:'order-1',merchant_id:merchant.id,status:'pending',payment_status:'unpaid',total:12.34};
 const db=database([['Merchant',merchant],['Order',order],...extra]);
 const req={user:{id:'owner-1',role:'merchant_owner',merchant_id:merchant.id},ip:'127.0.0.1',body:{order_id:order.id,target_type:'order'}};
 const rpc={getParsedAccountInfo:async()=>({value:{owner:new PublicKey(TOKEN_PROGRAM),data:{parsed:{type:'mint',info:{decimals:6}}}}}),getSignaturesForAddress:async()=>[],getParsedTransaction:async()=>null};
 return {db,merchant,order,req,rpc,deps:{dbPool:db,rpcFor:()=>rpc,quote:async()=>1}};
}
function tokenTransaction(intent,{raw=intent.raw_amount,references=[intent.reference],blockTime=Math.floor(Date.now()/1000)}={}){
 return {blockTime,transaction:{message:{accountKeys:references.map(reference=>({pubkey:new PublicKey(reference)}))}},meta:{err:null,preBalances:[],postBalances:[],preTokenBalances:[{accountIndex:0,owner:intent.recipient,mint:intent.mint,uiTokenAmount:{amount:'0'}}],postTokenBalances:[{accountIndex:0,owner:intent.recipient,mint:intent.mint,uiTokenAmount:{amount:String(raw)}}]}};
}
function supplyTransaction(f,tx,signature='sandbox-fixture-signature'){
 f.rpc.getSignaturesForAddress=async()=>[{signature,err:null}];f.rpc.getParsedTransaction=async()=>tx;
}
test('Solana intent uses merchant wallet/token and authoritative order total, then reuses the pending reference',async()=>{
 const f=fixture();f.req.body={...f.req.body,amount:0.01,usd_amount:0.01,recipient:Keypair.generate().publicKey.toBase58(),token:'SOL',network:'devnet'};
 const first=await createSolanaIntent(f.req,f.deps),again=await createSolanaIntent(f.req,f.deps),intent=f.db.record('SolanaPaymentRequest',first.reference);
 assert.equal(again.reference,first.reference);assert.equal(intent.recipient,f.merchant.settings.solana_pay.wallet_address);assert.equal(intent.token,'USDC');assert.equal(intent.mint,MINT);assert.equal(intent.usd_amount,12.34);assert.equal(intent.raw_amount,'12340000');assert.equal(intent.network,'mainnet');assert.equal(f.db.records().filter(([key])=>key.startsWith('SolanaPaymentRequest:')).length,1);
 assert.equal(f.db.record('Order',f.order.id).payment_status,'unpaid');
});
test('POS intent rejects anonymous and cross-merchant callers',async()=>{
 const f=fixture();await assert.rejects(createSolanaIntent({...f.req,user:undefined},f.deps),error=>error.status===401||error.status===403);
 await assert.rejects(createSolanaIntent({...f.req,user:{...f.req.user,merchant_id:'another-merchant'}},f.deps),{status:403});
 assert.equal(f.db.records().filter(([key])=>key.startsWith('SolanaPaymentRequest:')).length,0);
});
test('invoice and online checkout intent require their own exact capabilities',async()=>{
 const f=fixture(),token='a'.repeat(64),checkoutToken='b'.repeat(64),accessId=crypto.createHash('sha256').update(checkoutToken).digest('hex');
 f.db.set('Invoice',{id:'invoice-1',merchant_id:f.merchant.id,amount:12.34,status:'sent',payment_status:'unpaid',pay_token:token});
 f.db.set('OnlineOrder',{...f.order,id:'online-1'});f.db.set('SolanaOnlineAccess',{id:accessId,order_id:'online-1',merchant_id:f.merchant.id});
 for(const body of [{target_type:'invoice',invoice_id:'invoice-1',invoice_token:'c'.repeat(64)},{target_type:'online_order',order_id:'online-1',checkout_token:'d'.repeat(64)}])await assert.rejects(createSolanaIntent({body},f.deps),{status:404});
 const invoice=await createSolanaIntent({body:{target_type:'invoice',invoice_id:'invoice-1',invoice_token:token}},f.deps);
 assert.equal(f.db.record('SolanaPaymentRequest',invoice.reference).target_type,'invoice');
 const online=await createSolanaIntent({body:{target_type:'online_order',order_id:'online-1',checkout_token:checkoutToken}},f.deps);
 assert.equal(f.db.record('SolanaPaymentRequest',online.reference).target_type,'online_order');
 f.db.set('SolanaOnlineAccess',{id:accessId,order_id:'online-1',merchant_id:'another-merchant'});
 await assert.rejects(createSolanaIntent({body:{target_type:'online_order',order_id:'online-1',checkout_token:checkoutToken}},f.deps),{status:404});
});
test('devnet cannot mark a live production order payable',async()=>{
 const f=fixture();f.db.set('Merchant',{...f.merchant,settings:{solana_pay:{...f.merchant.settings.solana_pay,network:'devnet'}}});
 await assert.rejects(createSolanaIntent(f.req,f.deps),error=>error.status>=400&&error.status<500);
});
test('underpayment and a transfer after quote expiry leave the order unpaid',async()=>{
 const f=fixture(),created=await createSolanaIntent(f.req,f.deps),intent=f.db.record('SolanaPaymentRequest',created.reference),req={body:{reference:created.reference}};
 supplyTransaction(f,tokenTransaction(intent,{raw:BigInt(intent.raw_amount)-1n}));
 assert.equal((await confirmSolanaPayment(req,f.deps)).confirmed,false);assert.equal(f.db.record('Order',f.order.id).payment_status,'unpaid');
 const expired={...intent,expires_at:new Date(Date.now()-60000).toISOString()};f.db.set('SolanaPaymentRequest',expired);supplyTransaction(f,tokenTransaction(expired));
 const result=await confirmSolanaPayment(req,f.deps);assert.equal(result.confirmed,false);assert.equal(result.expired,true);assert.equal(f.db.record('Order',f.order.id).payment_status,'unpaid');
 assert.equal(f.db.records().filter(([key])=>key.startsWith('SolanaPaymentReceipt:')).length,0);
});
test('verified settlement is idempotent and a transaction cannot settle another order',async()=>{
 const f=fixture(),first=await createSolanaIntent(f.req,f.deps);f.db.set('Order',{...f.order,id:'order-2'});
 const second=await createSolanaIntent({...f.req,body:{target_type:'order',order_id:'order-2'}},f.deps),intent=f.db.record('SolanaPaymentRequest',first.reference);
 supplyTransaction(f,tokenTransaction(intent,{references:[first.reference,second.reference]}));
 const req={body:{reference:first.reference}};assert.equal((await confirmSolanaPayment(req,f.deps)).confirmed,true);assert.equal((await confirmSolanaPayment(req,f.deps)).confirmed,true);
 assert.equal(f.db.record('Order',f.order.id).payment_status,'paid');assert.equal(f.db.log.filter(row=>row.sql.startsWith('INSERT INTO audit_logs')).length,1);
 await assert.rejects(confirmSolanaPayment({body:{reference:second.reference}},f.deps),{status:409});
 assert.equal(f.db.record('Order','order-2').payment_status,'unpaid');assert.equal(f.db.records().filter(([key])=>key.startsWith('SolanaPaymentReceipt:')).length,1);
});
test('changed target amount or merchant prevents settlement despite a sufficient transfer',async()=>{
 for(const patch of [{total:13},{merchant_id:'merchant-2'}]){
  const f=fixture(),created=await createSolanaIntent(f.req,f.deps),intent=f.db.record('SolanaPaymentRequest',created.reference);supplyTransaction(f,tokenTransaction(intent));f.db.set('Order',{...f.db.record('Order',f.order.id),...patch});
  await assert.rejects(confirmSolanaPayment({body:{reference:created.reference}},f.deps),{status:409});assert.equal(f.db.record('Order',f.order.id).payment_status,'unpaid');
 }
});

function catalogFixture(){
 const f=fixture();
 f.merchant={...f.merchant,settings:{...f.merchant.settings,tax_rate:0.1,pricing_and_surcharge:{enable_dual_pricing:true,surcharge_percentage:30},online_ordering:{enabled:true,delivery_enabled:true,delivery_fee:3}}};
 f.db.set('Merchant',f.merchant);
 f.db.set('Station',{id:'station-1',station_id:'register-1',merchant_id:f.merchant.id,is_active:true});
 f.db.set('Station',{id:'foreign-station',station_id:'foreign-register',merchant_id:'another-merchant',is_active:true});
 f.db.set('Product',{id:'catalog-1',merchant_id:f.merchant.id,name:'Catalog item',price:10,is_active:true,is_available:true,tippable:false});
 f.db.set('Product',{id:'foreign-product',merchant_id:'another-merchant',name:'Other merchant item',price:1,is_active:true});
 f.items=[{product_id:'catalog-1',quantity:2,unit_price:0.01,item_total:0.02}];
 return f;
}

test('Solana and cash online orders enforce merchant option groups and reprice configured pizza',async()=>{
 for(const method of ['solana_pay','cash']){
  const f=catalogFixture(),group={id:'g1',merchant_id:f.merchant.id,name:'Side',selection_type:'single',min_required:1,max_allowed:1,applies_to_product_ids:['catalog-1'],options:[{id:'side',name:'Side dish',price_adjustment:2}]};
  f.db.set('ModifierGroup',group);
  f.db.set('ModifierGroup',{...group,id:'foreign',merchant_id:'another-merchant',options:[{id:'other',name:'Foreign free item',price_adjustment:0}]});
  const orderData={merchant_id:f.merchant.id,payment_method:method,fulfillment_type:'pickup',customer_name:'Test Customer',customer_phone:'5550100',items:[{product_id:'catalog-1',quantity:2,modifiers:[{group_id:'g1',option_id:'side',price_adjustment:-99}]}],total:26.4};
  const req={body:{checkout_key:'6'.repeat(64),order_data:orderData}};
  for(const modifiers of [[],[{group_id:'foreign',option_id:'other'}],[{group_id:'g1',option_id:'missing'}]]){
   await assert.rejects(createSolanaOnlineOrder({body:{...req.body,order_data:{...orderData,items:[{...orderData.items[0],modifiers}]}}},f.db,method),{status:409});
  }
  assert.equal(f.db.records().filter(([key])=>key.startsWith('OnlineOrder:')).length,0);
  const result=await createSolanaOnlineOrder(req,f.db,method);
  assert.equal(result.order.total,26.4);assert.equal(result.order.payment_status,'unpaid');
  assert.equal(result.order.items[0].modifiers[0].price_adjustment,2);assert.equal(result.order.items[0].item_total,24);

  const pizza={id:'pizza',merchant_id:f.merchant.id,name:'Pizza',price:10,pizza_config:examplePizzaConfig},marker=quotePizza(pizza,{...defaultPizzaSelection(examplePizzaConfig),size:'large'}).modifier;
  f.db.set('Product',pizza);
  const pizzaReq={body:{checkout_key:'7'.repeat(64),order_data:{...orderData,items:[{product_id:'pizza',quantity:2,modifiers:[{...marker,price_adjustment:-999}]}],total:30.8}}};
  const pizzaOrder=await createSolanaOnlineOrder(pizzaReq,f.db,method);
  assert.equal(pizzaOrder.order.total,30.8);assert.equal(pizzaOrder.order.items[0].item_total,28);assert.deepEqual(pizzaOrder.order.items[0].modifiers,[marker]);
 }
});
test('POS order creation checks authenticated merchant and station scope before writing',async()=>{
 const f=catalogFixture(),body={merchant_id:f.merchant.id,station_id:'station-1',checkout_key:'c'.repeat(64),order_data:{items:f.items,total:22}};
 await assert.rejects(createSolanaPOSOrder({body},f.db),{status:401});
 await assert.rejects(createSolanaPOSOrder({body,user:{...f.req.user,merchant_id:'other'}},f.db),{status:403});
 await assert.rejects(createSolanaPOSOrder({...f.req,body:{...body,station_id:'foreign-station'}},f.db),{status:403});
 assert.equal(f.db.records().filter(([key])=>key.startsWith('SolanaPOSAccess:')).length,0);
 assert.equal(f.db.records().filter(([key])=>key.startsWith('Order:')).length,1);
});
test('POS order creation uses server catalog pricing, excludes card surcharges and reuses the checkout key',async()=>{
 const f=catalogFixture(),key='c'.repeat(64),body={merchant_id:f.merchant.id,station_id:'station-1',checkout_key:key,order_data:{items:f.items,total:22,surcharge_amount:100,payment_status:'paid'}};
 const first=await createSolanaPOSOrder({...f.req,body},f.db),second=await createSolanaPOSOrder({...f.req,body},f.db);
 assert.equal(first.order.id,second.order.id);assert.equal(first.order.items[0].unit_price,10);assert.equal(first.order.subtotal,20);assert.equal(first.order.tax_amount,2);assert.equal(first.order.surcharge_amount,0);assert.equal(first.order.total,22);assert.equal(first.order.payment_status,'unpaid');assert.equal(first.order.payment_method,'solana_pay');assert.equal(first.order.station_record_id,'station-1');
 const id=crypto.createHash('sha256').update('pos:'+f.merchant.id+':'+key).digest('hex'),access=f.db.record('SolanaPOSAccess',id);
 assert.equal(access.order_id,first.order.id);assert.equal(access.merchant_id,f.merchant.id);assert.equal(f.db.records().filter(([recordKey])=>recordKey.startsWith('SolanaPOSAccess:')).length,1);assert.equal(f.db.log.filter(row=>row.sql.startsWith('INSERT INTO audit_logs')).length,1);
 await assert.rejects(createSolanaPOSOrder({...f.req,body:{...body,order_data:{...body.order_data,items:[{product_id:'catalog-1',quantity:4}],total:44}}},f.db),{status:409});
 assert.equal(f.db.records().filter(([recordKey])=>recordKey.startsWith('Order:')).length,2);
});
test('online checkout rejects forged totals and stores a capability bound to the unpaid wallet order',async()=>{
 const f=catalogFixture(),key='d'.repeat(64),orderData={merchant_id:f.merchant.id,payment_method:'solana_pay',fulfillment_type:'pickup',customer_name:'Test Customer',customer_phone:'5550100',items:f.items,total:22},req={body:{checkout_key:key,order_data:orderData}};
 await assert.rejects(createSolanaOnlineOrder({body:{...req.body,order_data:{...orderData,total:0.02}}},f.db),{status:409});
 assert.equal(f.db.records().filter(([recordKey])=>recordKey.startsWith('OnlineOrder:')).length,0);
 const first=await createSolanaOnlineOrder(req,f.db),second=await createSolanaOnlineOrder(req,f.db);
 assert.equal(first.order.id,second.order.id);assert.equal(first.order.total,22);assert.equal(first.order.items[0].unit_price,10);assert.equal(first.order.payment_status,'unpaid');assert.equal(first.order.payment_method,'solana_pay');
 const accessId=crypto.createHash('sha256').update(key).digest('hex'),access=f.db.record('SolanaOnlineAccess',accessId);
 assert.equal(access.order_id,first.order.id);assert.equal(access.merchant_id,f.merchant.id);
 const intent=await createSolanaIntent({body:{target_type:'online_order',order_id:first.order.id,checkout_token:key}},f.deps);
 assert.equal(f.db.record('SolanaPaymentRequest',intent.reference).usd_amount,22);
 await assert.rejects(createSolanaOnlineOrder({body:{...req.body,order_data:{...orderData,customer_name:'Changed request'}}},f.db),{status:409});
 assert.equal(f.db.records().filter(([recordKey])=>recordKey.startsWith('OnlineOrder:')).length,1);
});
test('cash online checkout needs no Solana wallet and always remains unpaid until collection',async()=>{
 const f=catalogFixture();f.db.set('Merchant',{...f.merchant,settings:{...f.merchant.settings,solana_pay:{enabled:false}}});
 const key='e'.repeat(64),req={body:{checkout_key:key,order_data:{merchant_id:f.merchant.id,payment_method:'cash',fulfillment_type:'pickup',customer_name:'Test Customer',customer_phone:'5550100',items:f.items,total:22,payment_status:'paid',status:'completed'}}};
 const first=await createSolanaOnlineOrder(req,f.db,'cash'),second=await createSolanaOnlineOrder(req,f.db,'cash');
 assert.equal(first.order.id,second.order.id);assert.equal(first.order.payment_status,'unpaid');assert.equal(first.order.status,'pending');assert.equal(first.order.payment_method,'cash');assert.equal(first.order.total,22);assert.equal(f.db.records().filter(([recordKey])=>recordKey.startsWith('SolanaPaymentRequest:')).length,0);
 await assert.rejects(createSolanaOnlineOrder({body:{...req.body,checkout_key:'f'.repeat(64),order_data:{...req.body.order_data,payment_method:'solana_pay'}}},f.db),{status:409});
});
test('disabled merchant cash acceptance blocks direct API creation and reuse of an earlier cash checkout',async()=>{
 const f=catalogFixture(),merchant={...f.merchant,settings:{...f.merchant.settings,online_ordering:{...f.merchant.settings.online_ordering,allow_cash_payment:false}}};f.db.set('Merchant',merchant);
 const req={body:{checkout_key:'9'.repeat(64),order_data:{merchant_id:f.merchant.id,payment_method:'cash',fulfillment_type:'pickup',customer_name:'Test Customer',customer_phone:'5550100',items:f.items,total:22}}};
 await assert.rejects(createSolanaOnlineOrder(req,f.db,'cash'),{status:409});
 assert.equal(f.db.records().filter(([key])=>key.startsWith('OnlineOrder:')||key.startsWith('SolanaOnlineAccess:')).length,0);
 merchant.settings.online_ordering.allow_cash_payment=true;f.db.set('Merchant',merchant);const allowed=await createSolanaOnlineOrder(req,f.db,'cash');assert.equal(allowed.order.payment_status,'unpaid');
 merchant.settings.online_ordering.allow_cash_payment=false;f.db.set('Merchant',merchant);
 await assert.rejects(createSolanaOnlineOrder(req,f.db,'cash'),{status:409});
 assert.equal(f.db.records().filter(([key])=>key.startsWith('OnlineOrder:')).length,1);assert.equal(f.db.record('OnlineOrder',allowed.order.id).payment_status,'unpaid');
});
test('POS dispatch queues an unseen ticket for the customer display while direct QR stays on the POS',async()=>{
 const f=catalogFixture(),body={merchant_id:f.merchant.id,station_id:'station-1',order_data:{items:f.items,total:22}};
 f.db.set('Product',{...f.db.record('Product','catalog-1'),tippable:true});
 const direct=await createSolanaPOSOrder({...f.req,body:{...body,checkout_key:'1'.repeat(64),for_display:false}},f.db);
 assert.equal(direct.order.sent_to_customer_display,true);assert.equal(direct.order.status,'ready_for_payment');
 const display=await createSolanaPOSOrder({...f.req,body:{...body,checkout_key:'2'.repeat(64),for_display:true}},f.db);
 assert.equal(display.order.sent_to_customer_display,false);assert.equal(display.order.status,'approval');assert.equal(display.order.payment_status,'unpaid');
 f.db.set('Product',{...f.db.record('Product','catalog-1'),tippable:false});
 const noTip=await createSolanaPOSOrder({...f.req,body:{...body,checkout_key:'3'.repeat(64),for_display:true}},f.db);
 assert.equal(noTip.order.sent_to_customer_display,false);assert.equal(noTip.order.status,'ready_for_payment');assert.equal(noTip.order.payment_status,'unpaid');
});

test('display-only POS preparation needs no wallet but cannot start a Solana payment without configuration',async()=>{
 const f=catalogFixture(),merchant={...f.merchant,settings:{...f.merchant.settings,solana_pay:{enabled:false}}};
 f.db.set('Merchant',merchant);
 const body={merchant_id:f.merchant.id,station_id:'station-1',checkout_key:'4'.repeat(64),for_display:true,order_data:{items:f.items,total:22}};
 const {order}=await createSolanaPOSOrder({...f.req,body},f.db);
 assert.equal(order.payment_status,'unpaid');assert.equal(order.payment_method,'pending');
 assert.equal(f.db.records().some(([key])=>key.startsWith('SolanaPaymentRequest:')),false);
 await assert.rejects(createSolanaPOSOrder({...f.req,body:{...body,for_display:false}},f.db),{status:409});
 await assert.rejects(createSolanaIntent({...f.req,body:{target_type:'order',order_id:order.id}},f.deps),{status:409});
 for(const patch of [{status:'disabled'},{is_demo:true}]){
  f.db.set('Merchant',{...merchant,...patch});
  await assert.rejects(createSolanaPOSOrder({...f.req,body},f.db),{status:409});
 }
});


test('DUC checkout freezes a server CoinGecko quote and reuses it without a new price request',async()=>{
 const f=fixture(),duc='HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';f.merchant.settings.solana_pay.accepted_token='DUC';f.db.set('Merchant',f.merchant);
 let reads=0;f.deps.marketFor=async()=>{reads++;return {mint:duc,usd_per_duc:'0.03',price_usd:0.03,source:'coingecko_onchain',observed_at:new Date().toISOString(),expires_at:new Date(Date.now()+90000).toISOString()};};
 f.deps.quote=async()=>{throw Error('DUC must not use a different provider');};
 const first=await createSolanaIntent(f.req,f.deps),intent=f.db.record('SolanaPaymentRequest',first.reference);assert.equal(intent.raw_amount,'411333334');assert.equal(first.usd_amount,12.34);assert.equal(first.rate_source,'coingecko_onchain');assert.equal(first.usd_per_duc,'0.03');const remaining=Date.parse(first.expires_at)-Date.now();assert.ok(remaining>295000&&remaining<=300000,'payment quote is locked for five minutes independently of market-cache freshness');
 f.deps.marketFor=async()=>{throw Object.assign(Error('No fresh CoinGecko price'),{status:503});};const again=await createSolanaIntent(f.req,f.deps);assert.equal(again.reference,first.reference);assert.equal(reads,1);
 f.db.set('Order',{...f.order,id:'order-2'});await assert.rejects(createSolanaIntent({...f.req,body:{target_type:'order',order_id:'order-2'}},f.deps),{status:503});assert.equal(f.db.records().filter(([k])=>k.startsWith('SolanaPaymentRequest:')).length,1);
});

test('disabled Solana Pay rejects new attempts but still verifies an already issued payment',async()=>{
 const f=fixture(),created=await createSolanaIntent(f.req,f.deps),intent=f.db.record('SolanaPaymentRequest',created.reference);
 f.db.setGateway(false);
 assert.equal((await createSolanaIntent(f.req,f.deps)).reference,created.reference);
 f.db.set('Order',{...f.order,id:'different-order'});
 await assert.rejects(createSolanaIntent({...f.req,body:{target_type:'order',order_id:'different-order'}},f.deps),{code:'CARD_GATEWAY_DISABLED'});
 supplyTransaction(f,tokenTransaction(intent));
 const confirmed=await confirmSolanaPayment({body:{reference:created.reference}},f.deps);
 assert.equal(confirmed.confirmed,true);
 assert.equal(f.db.record('Order',f.order.id).payment_status,'paid');
});

test('disabled Solana Pay rejects new POS and online payment orders before any writes',async()=>{
 const f=fixture();f.db.setGateway(false);
 await assert.rejects(createSolanaPOSOrder({...f.req,body:{merchant_id:f.merchant.id,station_id:'s',checkout_key:'a'.repeat(64),order_data:{}}},f.db),{code:'CARD_GATEWAY_DISABLED'});
 await assert.rejects(createSolanaOnlineOrder({body:{checkout_key:'b'.repeat(64),order_data:{merchant_id:f.merchant.id}}},f.db),{code:'CARD_GATEWAY_DISABLED'});
 assert.equal(f.db.log.some(x=>/^(INSERT|UPDATE)/.test(x.sql)),false);
});

import express from 'express';
import {Transaction} from '@solana/web3.js';
import {getAssociatedTokenAddressSync,TOKEN_2022_PROGRAM_ID,TransferFeeConfigLayout,ExtensionType} from '@solana/spl-token';
import {walletRequestRouter} from '../solana-pay-request.js';
const newWallet=()=>Keypair.generate().publicKey.toBase58();
function splitFixture(){
 const f=fixture();
 f.fee={enabled:1,fee_bps:200,version:1,wallet:newWallet()};
 f.db.setFee(f.fee);f.req.body.fee_disclosure_version=1;
 f.rpc.getLatestBlockhash=async()=>({blockhash:newWallet()});
 return f;
}
test('fee quote and wallet callback use server prices and reject stale clients, superseded and expired requests',async()=>{
 const f=splitFixture();
 await assert.rejects(createSolanaIntent({...f.req,body:{order_id:f.order.id}},f.deps),{status:409});
 Object.assign(f.req.body,{fee_bps:0,wallet:newWallet(),amount:0.01});
 const quote=await createSolanaIntent(f.req,f.deps),fee=quote.platform_fee;
 assert.equal(quote.usd_amount,12.34);assert.equal(fee.usd_cents,25);assert.equal(fee.recipient,f.fee.wallet);
 assert.equal(quote.customer_amount,'12.590000');assert.equal(fee.total_cents,1259);
 f.db.setFee({...f.fee,fee_bps:500,version:2});
 assert.deepEqual(await createSolanaIntent(f.req,f.deps),quote);
 const app=express();app.use(walletRequestRouter(f.db,()=>f.rpc));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
  const url='http://127.0.0.1:'+server.address().port+new URL(quote.paymentUrl.slice(7)).pathname;
  const post=account=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,recipient:newWallet(),amount:'0'})});
  const meta=await fetch(url);assert.equal(meta.status,200);assert.equal((await meta.json()).label,'openTILL');
  assert.equal(meta.headers.get('cache-control'),'no-store');
  assert.equal((await post('invalid')).status,400);
  const result=await (await post(newWallet())).json();
  assert.match(result.message,/12\.59.*0\.25/);
  const tx=Transaction.from(Buffer.from(result.transaction,'base64'));
  assert.equal(tx.instructions[1].data.readBigUInt64LE(1),12340000n);assert.equal(tx.instructions[3].data.readBigUInt64LE(1),250000n);
  assert.equal(tx.instructions[3].keys[2].pubkey.toBase58(),getAssociatedTokenAddressSync(new PublicKey(MINT),new PublicKey(f.fee.wallet)).toBase58());
  const order=f.db.record('Order',f.order.id);
  f.db.set('Order',{...order,solana_payment_reference:newWallet()});assert.equal((await post(newWallet())).status,409);
  f.db.set('Order',order);
  const intent=f.db.record('SolanaPaymentRequest',quote.reference);
  f.db.set('SolanaPaymentRequest',{...intent,expires_at:'2020-01-01'});
  assert.equal((await post(newWallet())).status,409);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('a merchant-only transfer cannot settle a fee quote, both verified amounts settle the original sale once',async()=>{
 const f=splitFixture(),quote=await createSolanaIntent(f.req,f.deps),intent=f.db.record('SolanaPaymentRequest',quote.reference);
 const tx=tokenTransaction(intent),confirm=()=>confirmSolanaPayment({body:{reference:quote.reference}},f.deps);
 const legs=[intent,intent.platform_fee];
 tx.transaction.message.accountKeys.push(...legs.map(l=>({pubkey:getAssociatedTokenAddressSync(new PublicKey(MINT),new PublicKey(l.recipient))})));
 tx.meta.preTokenBalances=[];
 tx.meta.postTokenBalances=legs.map((leg,i)=>({accountIndex:i+1,owner:leg.recipient,mint:MINT,programId:TOKEN_PROGRAM,uiTokenAmount:{decimals:6,amount:leg.raw_amount}}));
 const fee=tx.meta.postTokenBalances.pop();
 supplyTransaction(f,tx);assert.equal((await confirm()).confirmed,false);
 tx.meta.postTokenBalances.push({...fee,owner:newWallet()});assert.equal((await confirm()).confirmed,false);
 tx.meta.postTokenBalances[1]={...fee,uiTokenAmount:{...fee.uiTokenAmount,amount:'249999'}};assert.equal((await confirm()).confirmed,false);
 tx.meta.postTokenBalances[1]=fee;
 assert.equal((await confirm()).confirmed,true);assert.equal((await confirm()).confirmed,true);
 const saved=f.db.record('Order',f.order.id);assert.equal(saved.total,12.34);
 assert.equal(saved.payment_details.platform_fee.usd_cents,25);assert.equal(saved.payment_details.customer_token_amount,'12.590000');
 assert.equal(f.db.log.filter(q=>q.sql.startsWith('INSERT INTO audit_logs')).length,1);
});
test('fee applies to invoices and online orders with their own access proofs',async()=>{
 const f=splitFixture(),token='f'.repeat(64),key=crypto.createHash('sha256').update(token).digest('hex');
 f.db.set('Invoice',{id:'inv',merchant_id:f.merchant.id,amount:10,status:'sent',payment_status:'unpaid',pay_token:token});
 f.db.set('OnlineOrder',{...f.order,id:'online'});f.db.set('SolanaOnlineAccess',{id:key,order_id:'online',merchant_id:f.merchant.id});
 for(const [input,cents] of [[{target_type:'invoice',invoice_id:'inv',invoice_token:token},20],[{target_type:'online_order',order_id:'online',checkout_token:token},25]]){
  const result=await createSolanaIntent({body:{...input,fee_disclosure_version:1}},f.deps);
  assert.equal(result.platform_fee.usd_cents,cents);
 }
});
test('SOL, USDT, DUC and custom token quotes cover each Token-2022 transfer cost independently',async()=>{
 for(const token of ['SOL','USDT','DUC','CUSTOM']){
  const f=splitFixture();Object.assign(f.merchant.settings.solana_pay,{accepted_token:token,custom_token_mint:newWallet()});f.db.set('Merchant',f.merchant);
  if(['CUSTOM','DUC'].includes(token)){
    f.deps.marketFor=async()=>({usd_per_duc:'1',price_usd:1,source:'coingecko_onchain',observed_at:new Date().toISOString(),expires_at:new Date(Date.now()+90000).toISOString()});
    const data=Buffer.alloc(170+TransferFeeConfigLayout.span);
    data[44]=6;data[45]=1;data[165]=1;
    data.writeUInt16LE(ExtensionType.TransferFeeConfig,166);data.writeUInt16LE(TransferFeeConfigLayout.span,168);
    const transfer={epoch:0n,maximumFee:9999999n,transferFeeBasisPoints:100};
    TransferFeeConfigLayout.encode({transferFeeConfigAuthority:PublicKey.default,withdrawWithheldAuthority:PublicKey.default,withheldAmount:0n,olderTransferFee:transfer,newerTransferFee:transfer},data,170);
    f.rpc.getAccountInfo=async()=>({data,owner:TOKEN_2022_PROGRAM_ID});f.rpc.getEpochInfo=async()=>({epoch:4});
    f.rpc.getParsedAccountInfo=async()=>({value:{owner:TOKEN_2022_PROGRAM_ID,data:{parsed:{info:{decimals:6}}}}});
  }
  const q=await createSolanaIntent(f.req,f.deps);assert.equal(q.platform_fee.usd_cents,25);
  if(['DUC','CUSTOM'].includes(token)){
    assert.equal(q.platform_fee.checked_fee,true);assert.equal(q.platform_fee.gross_raw,'252526');assert.equal(q.merchant_amount,'12.464647');
    assert.equal(q.customer_amount,'12.717173');
  }else assert.equal(q.amount,12.59);
 }
});
