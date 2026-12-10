import test from 'node:test';
import assert from 'node:assert/strict';
import {assertFreshDUCQuote,assertDUCQuoteSubmission} from '../duc-quote-policy.js';
const now=Date.parse('2026-11-23T12:00:00Z');
test('a quote that expires during RPC preparation cannot be returned or first submitted',()=>{
 const market={expires_at:new Date(now+1000).toISOString()};
 assert.doesNotThrow(()=>assertFreshDUCQuote(market,now));
 assert.throws(()=>assertFreshDUCQuote(market,now+1000),{status:409,code:'DUC_QUOTE_EXPIRED'});
 assert.throws(()=>assertDUCQuoteSubmission({status:'prepared',market},now+2000),{status:409});
 for(const expires_at of [null,'invalid'])assert.throws(()=>assertFreshDUCQuote({expires_at},now),{status:409});
});
test('submitted exact transactions and legacy prepared orders retain reconciliation eligibility',()=>{
 const market={expires_at:new Date(now-1000).toISOString()};
 assert.doesNotThrow(()=>assertDUCQuoteSubmission({status:'submitted',market},now));
 assert.doesNotThrow(()=>assertDUCQuoteSubmission({status:'prepared',price:'5000'},now));
 assert.doesNotThrow(()=>assertDUCQuoteSubmission({status:'prepared',usd_amount:'0',market:null},now));
});

test('new free and paid Chips share an agreed 90-second checkout window',()=>{
 const quote_expires_at=new Date(now+90000).toISOString(),market={expires_at:new Date(now+1000).toISOString()};
 assert.doesNotThrow(()=>assertDUCQuoteSubmission({status:'prepared',usd_amount:'1',market,quote_expires_at},now+2000));
 for(const usd_amount of ['0','1'])assert.throws(()=>assertDUCQuoteSubmission({status:'prepared',usd_amount,market:usd_amount==='0'?null:market,quote_expires_at},now+90000),{status:409});
 assert.doesNotThrow(()=>assertDUCQuoteSubmission({status:'submitted',usd_amount:'1',market,quote_expires_at},now+100000));
});
