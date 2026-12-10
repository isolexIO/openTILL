import {fail} from './workflow-store.js';
import {cents} from './north-core.js';

// Base totals for already-canonical catalog lines. Gateway adapters must first
// validate modifiers against this merchant's current catalog configuration.
export function priceOnlineBase(items,products,settings,fulfillment){
 if(!Array.isArray(items)||!items.length||items.length>100)throw fail(400,'Cart must contain 1 to 100 items');
 const defaultTaxRate=Number(settings.tax_rate??0.08);
 if(!Number.isFinite(defaultTaxRate)||defaultTaxRate<0||defaultTaxRate>1)throw fail(409,'Invalid merchant tax rate');
 const priced=items.map(i=>{
  const p=products.find(p=>p.id===i.product_id),q=Number(i.quantity);
  if(!p||p.is_active===false||p.is_available===false||p.is_open_item||p.age_restricted||!Number.isInteger(q)||q<1||q>100||(i.modifiers!==undefined&&!Array.isArray(i.modifiers))||(i.modifiers||[]).length)throw fail(409,'An item requires a refreshed price or merchant-assisted checkout');
  const price=Number(p.price);
  if(!Number.isFinite(price)||price<0||Math.abs(price*100-Math.round(price*100))>1e-5)throw fail(409,'Invalid catalog price');
  const taxRate=p.tax_exempt===true?0:Number(p.tax_rate??defaultTaxRate);
  if(!Number.isFinite(taxRate)||taxRate<0||taxRate>1)throw fail(409,'Invalid catalog tax rate');
  return {product_id:p.id,product_name:p.name,quantity:q,unit_price:price,item_total:Math.round(price*100)*q/100,tax_rate:taxRate};
 });
 const subtotal=priced.reduce((n,p)=>n+Math.round(p.item_total*100),0);
 const fee=fulfillment==='delivery'?Math.round(Number(settings.online_ordering?.delivery_fee??0)*100):0;
 if(!Number.isSafeInteger(fee)||fee<0)throw fail(409,'Invalid delivery fee');
 const tax=Math.round(priced.reduce((n,p)=>n+Math.round(p.item_total*100)*p.tax_rate,0));
 return {items:priced,subtotal:subtotal/100,tax_amount:tax/100,delivery_fee:fee/100,total:cents((subtotal+tax+fee)/100)/100};
}
