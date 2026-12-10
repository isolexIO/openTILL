import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import router from '../display-order-routes.js';
after(async()=>{await pool.end();await northStore.end();});
const handler=router.stack.find(l=>l.route?.path==='/api/functions/updateDisplayOrder').route.stack[0].handle;
test('customer display selects configured Solana without marking paid, rejects cross-merchant and coming-soon cards',async()=>{
 const old={conn:pool.getConnection,query:northStore.query};let written=null,merchant={id:'m1',status:'active',settings:{solana_pay:{enabled:true,wallet_address:'11111111111111111111111111111111'}}};
 const order={id:'o1',merchant_id:'m1',station_id:'s1',status:'ready_for_payment',payment_status:'unpaid',total:1};
 pool.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},query:async(sql,v)=>{if(sql.includes("entity_name='Merchant'"))return [[{record_json:merchant}]];if(sql.includes("entity_name='Order'")&&sql.startsWith('SELECT'))return [[{record_json:order}]];if(sql.startsWith('UPDATE')){written=JSON.parse(v[0]);return [{}];}if(sql.includes('audit_logs'))return [{}];throw Error('Unexpected query');}});
 northStore.query=async sql=>{assert.match(sql,/payment_availability_settings/);return [[{card_status:'coming_soon',ebt_status:'coming_soon',version:0}]];};
 async function act(method,merchantId='m1'){let status=200,body;await handler({body:{action:'set_payment_method',merchant_id:merchantId,order_id:'o1',payment_method:method},user:{id:'u1',role:'merchant_owner',merchant_id:'m1'},get:()=>'',ip:'127.0.0.1'},{status(n){status=n;return this;},json(b){body=b;return this;}},e=>{status=e.status||500;body={error:e.message,code:e.code};});return {status,body};}
 try{assert.equal((await act('solana_pay')).status,200);assert.equal(written.status,'payment_in_progress');assert.equal(written.payment_method,'solana_pay');assert.equal(written.payment_status,'unpaid');written=null;assert.equal((await act('solana_pay','other')).status,401);assert.equal(written,null);assert.equal((await act('card')).status,409);assert.equal((await act('ebt')).status,409);assert.equal(written,null);merchant={...merchant,settings:{solana_pay:{enabled:false}}};assert.equal((await act('solana_pay')).status,409);assert.equal(written,null);}finally{pool.getConnection=old.conn;northStore.query=old.query;}
});
