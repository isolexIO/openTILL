export function assertFreshDUCQuote(market,now=Date.now()){
 const expires=Date.parse(market?.expires_at);
 if(!Number.isFinite(expires)||expires<=now)throw Object.assign(Error('The live DUC quote expired. Check the existing payment before preparing another quote.'),{status:409,code:'DUC_QUOTE_EXPIRED'});
}
export function assertDUCQuoteSubmission(order,now=Date.now()){
 // Historical orders did not contain a market snapshot. Submitted transactions
 // must always keep their original bytes and remain eligible for reconciliation.
 if(order.status==='prepared'){
  if(order.quote_expires_at)assertFreshDUCQuote({expires_at:order.quote_expires_at},now);
  else if(order.market)assertFreshDUCQuote(order.market,now);
 }
}
