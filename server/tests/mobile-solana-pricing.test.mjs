import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {priceMobileOrder} from '../mobile-workflows.js';
after(async()=>{await pool.end();await northStore.end();});

test('mobile Solana uses the cash base with tax while card-only dual-pricing adjustments remain on cards',()=>{
 const products=[{id:'p1',name:'Fixture product',price:10}],settings={tax_rate:0.08,pricing_and_surcharge:{enable_dual_pricing:true,region:'US'}};
 const order={items:[{product_id:'p1',quantity:2,unit_price:0.01}],payment_method:'solana_pay',total:21.60};
 const solana=priceMobileOrder(order,products,settings,{}),cash=priceMobileOrder({...order,payment_method:'cash'},products,settings,{});
 assert.equal(solana.subtotal,20,'catalog prices remain authoritative');assert.equal(solana.tax_amount,1.60);assert.equal(solana.surcharge_amount,0);assert.equal(solana.total,cash.total);
 for(const payment_method of ['paypal','moonpay_commerce'])assert.throws(()=>priceMobileOrder({...order,payment_method},products,settings,{}),/Unsupported mobile payment method/,'Mobile POS cannot start hosted card payments');
 const card=priceMobileOrder({...order,payment_method:'card',total:22.35},products,settings,{});assert.equal(card.surcharge_amount,0.75);assert.equal(card.total,22.35);
 assert.throws(()=>priceMobileOrder({...order,total:22.35},products,settings,{}),e=>e.status===409,'a card-adjusted total cannot silently overcharge a Solana checkout');
 assert.throws(()=>priceMobileOrder({...order,total:0.02},products,settings,{}),e=>e.status===409,'browser-submitted prices cannot override the catalog');
});
