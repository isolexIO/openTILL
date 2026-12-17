import {assertUSDMerchant,orderCurrency} from '../shared/currency.js';
import crypto from 'node:crypto';
import {fail} from './workflow-store.js';

export const SOLANA_TARGETS=Object.freeze({order:'Order',online_order:'OnlineOrder',invoice:'Invoice'});
export function solanaTargetType(value='order'){
  if(!Object.hasOwn(SOLANA_TARGETS,value))throw fail(400,'Unsupported payment target');
  return value;
}
export function assertPayableSolanaTarget(record,type,now=Date.now()){
  if(!record||record.is_demo===true)throw fail(409,'A live payable order or invoice is required');
  if(orderCurrency(record)!=='USD')throw fail(409,'This payment method requires a USD-priced order or invoice');
  if(['paid','completed','cancelled','canceled','void','refunded'].includes(record.status)||!['unpaid','pending',''].includes(String(record.payment_status||'')))throw fail(409,'This order or invoice is no longer awaiting payment');
  if(record.transaction_id||record.paid_at||record.wallet_checkout_session_id||record.mobile_stripe_session_id||record.stripe_payment_intent_id||record.stripe_checkout_session_id||record.stripe_payment?.id||record.stripe_merchant_payment_id)throw fail(409,'Reconcile the existing payment before starting another checkout');
  if(type==='invoice'){
    if(record.invoice_type==='subscription_plan_change')throw fail(409,'Platform subscriptions are payable only through their DUC checkout');
    if(record.recurring_agreement_id)throw fail(409,'Automatic card billing cannot be paid through this checkout');
    if(String(record.currency||'USD').toUpperCase()!=='USD')throw fail(409,'Only USD-priced invoices are supported');
    if(record.valid_until&&(!Number.isFinite(Date.parse(record.valid_until))||Date.parse(record.valid_until)<now))throw fail(409,'Invoice payment link has expired');
  }
  const amount=Number(type==='invoice'?record.amount:record.total);
  if(!Number.isFinite(amount)||amount<=0||amount>999999.99||Math.abs(amount*100-Math.round(amount*100))>1e-5)throw fail(409,'Payment amount is invalid');
  return amount;
}
export function invoiceTokenMatches(invoice,value){
  const expected=invoice?.pay_token;
  return typeof expected==='string'&&typeof value==='string'&&Buffer.byteLength(value)>=32&&Buffer.byteLength(value)===Buffer.byteLength(expected)&&crypto.timingSafeEqual(Buffer.from(value),Buffer.from(expected));
}
export function merchantSolanaSettings(merchant){
  assertUSDMerchant(merchant,'Solana Pay');
  if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
  const pay=merchant.settings?.solana_pay||{};
  if(pay.enabled!==true||!pay.wallet_address)throw fail(409,'Merchant has not enabled Solana Pay');
  const network=pay.network||process.env.SOLANA_NETWORK||'mainnet-beta';
  if(!['mainnet','mainnet-beta'].includes(network))throw fail(409,'Live merchant payments require Solana mainnet');
  const token=String(pay.accepted_token||'USDC').toUpperCase();
  if(!['SOL','USDC','USDT','DUC','CUSTOM'].includes(token))throw fail(409,'Merchant payment token is not supported');
  return {...pay,network,accepted_token:token};
}
export function assertSolanaSettlementTarget(intent,target,type){
  const amount=assertPayableSolanaTarget(target,type);
  if(target.id!==intent.order_id||target.merchant_id!==intent.merchant_id||amount!==Number(intent.usd_amount))throw fail(409,'Payment target changed; merchant reconciliation is required');
}
export function settledSolanaTarget(target,type,intent,signature,now=new Date().toISOString()){
  return {...target,status:type==='invoice'?'paid':type==='online_order'?'confirmed':'completed',payment_status:'paid',payment_method:'solana_pay',payment_provider:'solana_pay',transaction_id:signature,paid_at:now,payment_details:{...(intent.platform_fee?{platform_fee:intent.platform_fee,customer_token_amount:intent.customer_amount}:{}),signature,reference:intent.reference,mint:intent.mint,amount:intent.amount,token:intent.token,network:intent.network}};
}
export function priceSolanaPOS(input,products,settings={},allowDiscount=false){
  if(!Array.isArray(input.items)||!input.items.length||input.items.length>100)throw fail(400,'Order must contain 1 to 100 catalog items');
  const cents=value=>{const n=Number(value);if(!Number.isFinite(n)||n<0||n>999999.99||Math.abs(n*100-Math.round(n*100))>1e-5)throw fail(400,'Invalid monetary amount');return Math.round(n*100);};
  const items=input.items.map(item=>{
    const product=products.find(p=>p.id===item.product_id),quantity=Number(item.quantity);
    if(!product||product.is_active===false||product.is_available===false||item.is_open_item||product.is_open_item||!Number.isFinite(quantity)||quantity<=0||quantity>1000||!Number.isInteger(quantity)&&product.pricing_type!=='weight'||(item.modifiers!==undefined&&!Array.isArray(item.modifiers))||(item.modifiers||[]).length)throw fail(409,'This item needs merchant-assisted pricing before wallet checkout');
    const unit=cents(product.price),rate=product.tax_exempt===true?0:Number(product.tax_rate??settings.tax_rate??0.08);
    if(!Number.isFinite(rate)||rate<0||rate>1)throw fail(409,'Invalid catalog tax rate');
    if(product.age_restricted===true&&input.age_verification?.verified!==true)throw fail(409,'Complete age verification before checkout');
    return {product_id:product.id,product_name:product.name,quantity,unit_price:unit/100,item_total:Math.round(unit*quantity)/100,tax_rate:rate,tippable:product.tippable!==false,age_restricted:product.age_restricted===true};
  });
  const subtotal=Math.round(items.reduce((sum,item)=>sum+item.item_total,0)*100),discount=cents(input.discount_amount||0),tip=cents(input.tip_amount||0);
  if(discount>subtotal||discount>0&&!allowDiscount)throw fail(403,'This discount requires merchant owner or administrator approval');
  const tax=Math.round(items.reduce((sum,item)=>sum+item.item_total*100*(subtotal?(subtotal-discount)/subtotal:0)*item.tax_rate,0));
  const total=(subtotal-discount+tax+tip)/100;
  if(total<=0||total>999999.99||!Number.isFinite(Number(input.total))||Math.abs(Number(input.total)-total)>0.01)throw fail(409,'Catalog pricing changed. Refresh the cart before paying');
  return {items,subtotal:subtotal/100,discount_amount:discount/100,tax_amount:tax/100,tip_amount:tip/100,surcharge_amount:0,total};
}
