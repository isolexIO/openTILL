import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {SUPPORTED_MERCHANT_CURRENCIES,merchantCurrency,orderCurrency,normalizeCurrency,formatMoney} from '../../shared/currency.js';
import {receiptHtml} from '../operational-workflows.js';
import {publicOnlineMenu} from '../online-menu-catalog.js';
import {merchantSolanaSettings,assertPayableSolanaTarget,assertSolanaSettlementTarget} from '../solana-pay-policy.js';
import {assertNoPendingSolanaPayment} from '../north-payment-overlap.js';
import {commerceCredentials} from '../moonpay-commerce-api.js';
import {commerceReadiness,requireMoonPayCommerceConfig} from '../moonpay-commerce-config.js';
after(()=>pool.end());

test('merchant currency has an explicit legacy USD default, validates input, and never leaks malformed settings',()=>{
 assert.equal(merchantCurrency({}), 'USD');
 for(const settings of [null,'null','invalid',[], '[]'])assert.equal(merchantCurrency({settings}),'USD');
 assert.equal(merchantCurrency({settings:'{"currency":"eur"}'}),'EUR');
 assert.equal(merchantCurrency({currency:'GBP',settings:{currency:'USD'}}),'GBP');
 for(const value of ['SOL','DUC','<script>','XYZ'])assert.equal(normalizeCurrency(value),null);
 assert.equal(merchantCurrency({currency:'XYZ'}),null);
 for(const currency of SUPPORTED_MERCHANT_CURRENCIES){
  assert.equal(formatMoney(12.34,currency,{showCode:true}).replace(/\s/g,' '),`${currency} 12.34`);
  assert.equal(formatMoney(12,currency,{showCode:true}).replace(/\s/g,' '),`${currency} 12.00`);
 }
 assert.equal(formatMoney(12.34,'EUR',{showCode:true}).replace(/\s/g,' '),'EUR 12.34');
 assert.equal(formatMoney(NaN,'USD'),'\u2014');assert.equal(formatMoney(12,'XYZ'),'Currency unavailable');
});
test('catalog display retains charge decimals when runtime currency defaults change',()=>{
 const original=Intl.NumberFormat;
 try{
  Intl.NumberFormat=function(locale,options){
   return new original(locale,options.currency==='HUF'?{minimumFractionDigits:0,maximumFractionDigits:0,...options}:options);
  };
  assert.equal(formatMoney(12.34,'HUF',{showCode:true}).replace(/\s/g,' '),'HUF 12.34');
  assert.equal(formatMoney(12.34,'HUF',{showCode:true,locale:'invalid_locale'}).replace(/\s/g,' '),'HUF 12.34');
  assert.equal(formatMoney(12.34,'JPY',{showCode:true}).replace(/\s/g,' '),'JPY 12');
 }finally{Intl.NumberFormat=original;}
});
test('historical receipts retain stored currency and missing currency means USD regardless of current merchant',()=>{
 const order={id:'saved',items:[{name:'Coffee',price:12.34,quantity:1}],subtotal:12.34,total:12.34};
 assert.equal(orderCurrency(order),'USD');
 const oldReceipt=receiptHtml(order,{currency:'EUR'});
 assert.match(oldReceipt,/USD\s12\.34/);assert.ok(!oldReceipt.includes('EUR'));
 const eurReceipt=receiptHtml({...order,currency:'EUR'},{currency:'USD'});
 assert.match(eurReceipt,/EUR\s12\.34/);assert.ok(!eurReceipt.includes('$'));
});
test('public menu exposes catalog currency without provider credentials or private merchant settings',()=>{
 const result=publicOnlineMenu({id:'merchant',currency:'CAD',settings:{private_key:'private-fixture',stripe:{secret:'private-fixture'}}},[],[]);
 assert.equal(result.merchant.currency,'CAD');assert.ok(!JSON.stringify(result).includes('private-fixture'));
});
test('USD-only new payment targets cannot reinterpret a foreign-currency order; legacy USD settlement remains valid',async()=>{
 const order={id:'order',merchant_id:'merchant',total:12.34,status:'pending',payment_status:'unpaid'};
 const merchant={status:'active',settings:{solana_pay:{enabled:true,wallet_address:'wallet',accepted_token:'USDC'}}};
 assert.equal(merchantSolanaSettings(merchant).accepted_token,'USDC');
 assert.throws(()=>merchantSolanaSettings({...merchant,currency:'EUR'}),{code:'PAYMENT_CURRENCY_UNSUPPORTED'});
 for(const type of ['order','online_order','invoice'])assert.throws(()=>assertPayableSolanaTarget({...order,amount:12.34,currency:'EUR'},type),{status:409});
 assert.doesNotThrow(()=>assertSolanaSettlementTarget({order_id:order.id,merchant_id:order.merchant_id,usd_amount:12.34},order,'order'));
 for(const kind of ['order','onlineorder','invoice']){
  const db={query:async(sql)=>{assert.ok(sql.startsWith('SELECT id,record_json'),'stop before overlapping attempts or provider writes');return [[{id:'order',record_json:{...order,amount:12.34,currency:'EUR'}}]];}};
  await assert.rejects(assertNoPendingSolanaPayment({kind,id:'order',merchantId:'merchant',amount:12.34},db),e=>e.status===409&&e.message.includes('USD-priced'));
 }
});
test('Commerce blocks new non-USD checkout but keeps exact existing USD payment bindings available',async()=>{
 const env={MOONPAY_COMMERCE_API_KEY:'currency-fixture-key',MOONPAY_COMMERCE_API_SECRET:'currency-fixture-secret',MOONPAY_COMMERCE_PLATFORM_APPROVED:'true',MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED:'true',MOONPAY_COMMERCE_ENABLED:'true'};
 const merchant={id:'merchant',status:'active',currency:'EUR'},credentials=commerceCredentials(env);
 const row={company_id:'a'.repeat(24),settlement_wallet:'1'.repeat(32),wallet_id:'b'.repeat(24),currency_id:'c'.repeat(24),credential_id:credentials.credentialId,enabled:true,verified_at:'2026-12-03',card_payments_approved:true};
 const db={query:async sql=>{if(sql.includes('FROM moonpay_commerce_configs'))return [[row]];if(sql.startsWith('SELECT id,record_json'))return [[{id:merchant.id,record_json:merchant}]];throw Error('unexpected write or provider call');}};
 assert.equal(commerceReadiness(merchant,row,env).reason,'unsupported_catalog_currency');
 await assert.rejects(requireMoonPayCommerceConfig(merchant.id,{db,env}),{status:409});
 const existing=await requireMoonPayCommerceConfig(merchant.id,{db,env,existing:true});
 assert.equal(existing.merchantId,merchant.id);assert.equal(existing.companyId,row.company_id);assert.equal(existing.settlementWallet,row.settlement_wallet);
});
