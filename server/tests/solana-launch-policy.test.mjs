import test from 'node:test';
import assert from 'node:assert/strict';
import {solanaTargetType,assertPayableSolanaTarget,invoiceTokenMatches,merchantSolanaSettings,assertSolanaSettlementTarget,settledSolanaTarget,priceSolanaPOS} from '../solana-pay-policy.js';
const target={id:'order',merchant_id:'merchant',total:12.34,status:'pending',payment_status:'unpaid'};
test('Solana target selection never permits arbitrary entity writes',()=>{
 for(const type of ['order','online_order','invoice'])assert.equal(solanaTargetType(type),type);
 for(const type of ['User','Merchant','constructor','__proto__',''])assert.throws(()=>solanaTargetType(type),{status:400});
});
test('only unpaid, live, valid-value targets can receive Solana payment',()=>{
 assert.equal(assertPayableSolanaTarget(target,'order'),12.34);
 for(const status of ['completed','cancelled','paid','refunded','void'])assert.throws(()=>assertPayableSolanaTarget({...target,status},'order'),{status:409});
 for(const total of [0,-1,NaN,Infinity,0.001,1000000])assert.throws(()=>assertPayableSolanaTarget({...target,total},'order'),{status:409});
 for(const patch of [{is_demo:true},{payment_status:'paid'},{payment_status:'simulated'}])assert.throws(()=>assertPayableSolanaTarget({...target,...patch},'order'),{status:409});
});
test('invoice checkout preserves DUC subscription and recurring billing boundaries',()=>{
 const invoice={...target,amount:10,currency:'USD'};
 assert.equal(assertPayableSolanaTarget(invoice,'invoice'),10);
 for(const patch of [{invoice_type:'subscription_plan_change'},{recurring_agreement_id:'recurring'},{currency:'EUR'},{valid_until:'2020-01-01'},{valid_until:'invalid'}])assert.throws(()=>assertPayableSolanaTarget({...invoice,...patch},'invoice'),{status:409});
});
test('invoice capability must exactly match and have adequate entropy length',()=>{
 const token='a'.repeat(64);assert.equal(invoiceTokenMatches({pay_token:token},token),true);
 for(const candidate of [undefined,'','a'.repeat(63),'b'.repeat(64),'a'.repeat(65)])assert.equal(invoiceTokenMatches({pay_token:token},candidate),false);
 assert.equal(invoiceTokenMatches({pay_token:'short'},'short'),false);
});
test('merchant controls the enabled wallet and accepted token',()=>{
 const merchant={status:'active',settings:{solana_pay:{enabled:true,wallet_address:'wallet',accepted_token:'usdc'}}};
 assert.equal(merchantSolanaSettings(merchant).accepted_token,'USDC');
 for(const patch of [{status:'disabled'},{is_demo:true},{settings:{solana_pay:{enabled:false,wallet_address:'wallet'}}},{settings:{solana_pay:{enabled:true,wallet_address:'wallet',accepted_token:'FAKE'}}}])assert.throws(()=>merchantSolanaSettings({...merchant,...patch}),{status:409});
});
test('settlement rejects cross-merchant, replacement-order and changed-total targets',()=>{
 const intent={order_id:'order',merchant_id:'merchant',usd_amount:12.34};assert.doesNotThrow(()=>assertSolanaSettlementTarget(intent,target,'order'));
 for(const patch of [{merchant_id:'other'},{id:'other'},{total:12.35},{payment_status:'paid'}])assert.throws(()=>assertSolanaSettlementTarget(intent,{...target,...patch},'order'),{status:409});
});
test('confirmed Solana settlement preserves online fulfillment and records receipt',()=>{
 const intent={reference:'ref',mint:'mint',amount:'12.34',token:'USDC',network:'mainnet-beta'};
 const online=settledSolanaTarget(target,'online_order',intent,'signature','timestamp');
 assert.equal(online.status,'confirmed');assert.equal(online.payment_status,'paid');assert.equal(online.transaction_id,'signature');assert.equal(online.payment_details.token,'USDC');assert.equal(online.paid_at,'timestamp');
 assert.equal(settledSolanaTarget(target,'order',intent,'sig').status,'completed');
 assert.equal(settledSolanaTarget({...target,amount:12.34},'invoice',intent,'sig').status,'paid');
});
test('POS wallet checkout re-prices catalog items and never adds a card surcharge',()=>{
 const input={items:[{product_id:'p',quantity:2,unit_price:0.01}],total:21.6};
 const products=[{id:'p',name:'Product',price:10}];
 const priced=priceSolanaPOS(input,products,{tax_rate:0.08,pricing_and_surcharge:{enable_dual_pricing:true}});
 assert.equal(priced.total,21.6);assert.equal(priced.items[0].unit_price,10);assert.equal(priced.surcharge_amount,0);
 assert.throws(()=>priceSolanaPOS({...input,total:0.02},products),{status:409});
 assert.throws(()=>priceSolanaPOS({...input,discount_amount:5,total:16.2},products),{status:403});
 assert.equal(priceSolanaPOS({...input,discount_amount:5,total:16.2},products,{},true).total,16.2);
 for(const patch of [{modifiers:[{price:-10}]},{is_open_item:true},{quantity:-1},{product_id:'other'}])assert.throws(()=>priceSolanaPOS({...input,items:[{...input.items[0],...patch}]},products),{status:409});
});
