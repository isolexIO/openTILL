import test from 'node:test';
import assert from 'node:assert/strict';
import {callPayPalApi,verifyPayPalOrder,paypalAmountCents} from '../paypal-api.js';

const config={environment:'live',clientId:'fixture-client',clientSecret:'fixture-secret'};
const attempt={id:'a1b2c3',paypal_order_id:'ORDER12345',paypal_merchant_id:'MERCHANT123',currency:'USD',amount_cents:1234};
function order(){return {id:'ORDER12345',intent:'CAPTURE',status:'COMPLETED',purchase_units:[{reference_id:attempt.id,custom_id:attempt.id,payee:{merchant_id:attempt.paypal_merchant_id},amount:{currency_code:'USD',value:'12.34'},payments:{captures:[{id:'CAPTURE123',status:'COMPLETED',final_capture:true,amount:{currency_code:'USD',value:'12.34'},supplementary_data:{related_ids:{order_id:'ORDER12345'}}}]}}]};}

test('PayPal transport fixes provider origins, retains request identity and never returns credentials',async()=>{
 const calls=[];
 const fetcher=async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>url.endsWith('/token')?{access_token:'server-only-token',token_type:'Bearer'}:{id:'ORDER12345'}};};
 assert.deepEqual(await callPayPalApi(config,'/v2/checkout/orders',{method:'POST',requestId:'request-1',body:{intent:'CAPTURE'}},fetcher),{id:'ORDER12345'});
 assert.equal(calls[0].url,'https://api-m.paypal.com/v1/oauth2/token');assert.equal(calls[1].url,'https://api-m.paypal.com/v2/checkout/orders');
 assert.equal(calls[1].options.headers['PayPal-Request-Id'],'request-1');assert.equal(calls[1].options.redirect,'error');
 assert.equal(calls[1].options.headers.Authorization,'Bearer server-only-token');
 await assert.rejects(callPayPalApi(config,'https://attacker.invalid',{method:'GET'},fetcher),{status:500});
 await assert.rejects(callPayPalApi(config,'/v2/checkout/orders',{method:'POST'},fetcher),{status:500});
 assert.equal(calls.length,2);
});
test('provider errors and redirect failures contain no upstream body or secret',async()=>{
 await assert.rejects(callPayPalApi(config,'/v2/checkout/orders/ORDER12345',{},async()=>{throw Error('fixture-secret server-only-token');}),error=>error.code==='PAYPAL_RESPONSE_UNCERTAIN'&&!/fixture-secret|server-only-token/.test(error.message));
});
test('only the exact completed capture verifies as payment',()=>{
 assert.equal(verifyPayPalOrder(order(),attempt).captureId,'CAPTURE123');
 const pending=order();pending.status='APPROVED';pending.purchase_units[0].payments.captures[0].status='PENDING';assert.equal(verifyPayPalOrder(pending,attempt).status,'pending');
 const approved=order();approved.status='APPROVED';delete approved.purchase_units[0].payments;assert.equal(verifyPayPalOrder(approved,attempt).status,'open');
 const edits=[o=>o.id='OTHER12345',o=>o.intent='AUTHORIZE',o=>o.purchase_units[0].payee.merchant_id='FOREIGN123',o=>o.purchase_units[0].custom_id='another-order',o=>o.purchase_units[0].reference_id='another-order',o=>o.purchase_units[0].amount.value='1.00',o=>o.purchase_units[0].amount.currency_code='EUR',o=>o.purchase_units[0].payments.captures[0].amount.value='1.00',o=>o.purchase_units[0].payments.captures[0].amount.currency_code='EUR',o=>o.purchase_units[0].payments.captures[0].final_capture=false,o=>o.purchase_units[0].payments.captures[0].status='REFUNDED',o=>o.purchase_units[0].payments.captures[0].supplementary_data.related_ids.order_id='FOREIGN123',o=>o.purchase_units[0].payments.captures.push(o.purchase_units[0].payments.captures[0]),o=>delete o.purchase_units[0].payments];
 for(const edit of edits){const value=order();edit(value);assert.throws(()=>verifyPayPalOrder(value,attempt),{code:'PAYPAL_VERIFICATION_FAILED'});}
});
test('amounts use exact cents and reject scientific notation, fractional cents and zero',()=>{
 assert.equal(paypalAmountCents('0.01'),1);assert.equal(paypalAmountCents(12.34),1234);
 for(const value of ['1e2','1.001','0.00',NaN,Infinity,-1,1.001])assert.throws(()=>paypalAmountCents(value));
});
