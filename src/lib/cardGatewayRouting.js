import {merchantCardProvider} from './moonPayCommerce.js';
export function selectCardProvider({routing,commerce,paypalReady=false,inPerson=false}){
  if(routing?.success!==true)return null;
  const enabled=id=>routing.gateways?.find(g=>g.id===id)?.enabled===true;
  // Counter sales must use a provisioned physical terminal. Hosted account
  // readiness and online provider preferences cannot enable a POS card payment.
  if(inPerson){
    if(enabled('stripe')&&routing.merchant_country&&routing.stripe_terminal_ready===true&&(!routing.requested_terminal_provider||routing.requested_terminal_provider==='stripe'))return 'stripe';
    if(routing.requested_terminal_provider&&routing.requested_terminal_provider!=='north')return null;
    return enabled('north')&&routing.terminal_ready===true?'north':null;
  }
  if(commerce?.success===true&&(!commerce.preferred_card_provider||commerce.preferred_card_provider==='stripe')&&enabled('stripe')&&routing.merchant_country&&routing.stripe_ready===true)return 'stripe';
  if(commerce?.preferred_card_provider==='stripe')return null;
  // Preserve the merchant's explicit hosted-provider preference when that gateway is paused.
  // Removing its configuration would also erase the preference and could route to another account.
  const hosted=commerce?{...commerce,ready:enabled('moonpay_commerce')&&commerce.ready===true}:null;
  return merchantCardProvider({commerce:hosted,paypalReady:enabled('paypal')&&paypalReady,northReady:enabled('north')&&routing.north_ready===true});
}
