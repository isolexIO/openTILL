import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {invoiceToken,invoiceDetails,manageInvoices,recipient,authorizeLink,publicInvoice,siteInvoice,verifyInvoice} from '../site-invoices.js';

process.env.JWT_SECRET='site-invoice-test-only-'.repeat(3);
const request=(body,user={id:'admin',role:'super_admin',status:'active'})=>({body,user,ip:'127.0.0.1',
  socket:{remoteAddress:'127.0.0.1'},get:key=>({Origin:'https://main.opentill.io',Host:'main.opentill.io'})[key]});
const recipientRow={id:'r',email:'buyer@example.org',role:'builder',name:'Example',status:'active'};
const create=()=>({action:'create',request_id:randomUUID(),description:'Installation <service>',amount:'18.99',due:'2027-06-01',
  recipient:'r',kind:'user',expected_email:recipientRow.email,send:true});
function fixtures(){
 const rows=new Map(),receipts=new Set(),audit=[],messages=[];
 const db={getConnection:async()=>db,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},
  query:async(sql,v)=>{
   if(sql.startsWith('SELECT id,name,email'))return [[recipientRow]];
   if(sql.startsWith('INSERT INTO site_invoices')){rows.set(v[0],{hash:v[1],record_json:v[3]});return [{}];}
   if(sql.startsWith('UPDATE site_invoices')){rows.get(v[3]).record_json=v[1];return [{}];}
   if(sql.includes('FROM site_invoices WHERE request_hash'))return [[...rows.values()].filter(i=>i.hash===v[0])];
   if(sql.includes('FROM site_invoices WHERE id='))return [[rows.get(v[0])].filter(Boolean)];
   if(sql.startsWith('INSERT INTO audit_logs')){audit.push(v);return [{}];}
   if(sql.startsWith('SELECT id,record_json FROM entity_records'))return [receipts.has(v[1])?[{id:v[1],record_json:'{}'}]:[]];
   if(sql.startsWith('INSERT INTO entity_records')){assert.equal(v[0],'SolanaPaymentReceipt');receipts.add(v[1]);return [{}];}
   throw Error('Unexpected query '+sql);
  }};
 const mail=async m=>{messages.push(m);return {delivery_status:'server_accepted'};};
 const run=(b,send=mail)=>manageInvoices(request(b),db,send);
 const get=id=>JSON.parse(rows.get(id).record_json);
 return {db,rows,audit,messages,run,get,receipts};
}
test('only live Super Admin on main can issue an invoice, even when called directly',async()=>{
 for(const role of ['admin','merchant_owner','dealer_admin','builder','customer','staff']){
   await assert.rejects(manageInvoices(request(create(),{role,status:'active'}),{},null),{status:403});
 }
 for(const extra of [{actor:{}},{merchantPreview:true},{demoSession:true},{get:()=> 'other'}])
   await assert.rejects(manageInvoices({...request(create()),...extra},{},null),{status:403});
});
test('invoice prices reject fractional cents, malformed dates and unsafe descriptions',()=>{
 assert.equal(invoiceDetails(create()).cents,1899);
 for(const changes of [{amount:0},{amount:-1},{amount:0.1},{amount:1.002},{due:'2027-02-31'},{description:'a\nb'},{description:' '},{kind:'external'}])
   assert.throws(()=>invoiceDetails({...create(),...changes}));
 assert.equal(recipient({id:'x',record_json:{full_name:'A',email:'x@wallet.invalid'}},'customer').email,null);
 assert.equal(recipient({id:'x',record_json:{status:'blocked'}},'customer'),null);
});
test('recipient lookup, email deduplication, escaping, private link, redaction and voiding',async()=>{
 const f=fixtures(),b=create();
 await assert.rejects(f.run({...b,expected_email:'wrong@example.org'}));
 const {invoice:i}=await f.run({...b,email:'ignored@example.org'});
 assert.equal(i.delivery,'server_accepted');assert.equal(f.messages[0].to,recipientRow.email);
 assert.match(f.messages[0].html,/&lt;service&gt;/);assert.doesNotMatch(f.messages[0].html,/<service>/);
 assert.equal((await f.run(b)).invoice.id,i.id);assert.equal(f.messages.length,1);
 await assert.rejects(f.run({...b,amount:'2.00'}));
 const link=new URL((await f.run({action:'link',id:i.id})).link);
 assert.equal(link.origin,'https://main.opentill.io');assert.equal(link.pathname,'/PayInvoice');
 assert.equal(link.searchParams.has('access'),false);const token=link.hash.slice(8);
 assert.equal(authorizeLink({invoice_id:i.id,token}),i.id);
 assert.throws(()=>authorizeLink({invoice_id:randomUUID(),token}));
 assert.throws(()=>authorizeLink({invoice_id:i.id,token:invoiceToken(i.id,'b'.repeat(32))}));
 assert.equal(publicInvoice(i).recipient,undefined);assert.ok(!JSON.stringify(f.audit).includes(token));
 await assert.rejects(f.run({action:'paid',id:i.id}));
 await assert.rejects(f.run({action:'resend',id:i.id,expected_email:recipientRow.email}));
 await f.run({action:'void',id:i.id});
 await assert.rejects(siteInvoice.reserve(f.db,{}, {i:f.get(i.id)},{id:'x'}));
});
test('SMTP failure preserves the invoice and does not automatically resend',async()=>{
 const f=fixtures(),b=create();
 const res=await f.run(b,async()=>{throw Error('mail rejected');});
 assert.equal(res.invoice.delivery,'unconfirmed');
 await f.run(b);assert.equal(f.messages.length,0);
 assert.equal((await f.run({...create(),send:false})).invoice.delivery,'link');
});
for(const provider of ['stripe_site','moonpay_site'])test(provider+' total is fixed by invoice, competing checkouts and void are blocked, payment has no entitlement side effects',async()=>{
 const f=fixtures(),{invoice:i}=await f.run(create());
 const t=await siteInvoice.locate(f.db,request({invoice_id:i.id,token:invoiceToken(i.id),amount:1}));
 const a={provider,id:randomUUID(),owner:t.owner,target_id:t.id,amount_cents:1899};
 assert.equal((await siteInvoice.reserve(f.db,{},t,a)).amount,'18.99');
 await assert.rejects(siteInvoice.reserve(f.db,{},t,a));await assert.rejects(f.run({action:'void',id:i.id}));
 const paid={status:'paid',signature:'sig'};
 await assert.rejects(siteInvoice.finish(f.db,{}, {...a,amount_cents:1},paid));
 await assert.rejects(siteInvoice.finish(f.db,{}, {...a,owner:'x'},paid));
 await siteInvoice.finish(f.db,{},a,paid);
 assert.equal(f.get(i.id).status,'paid');assert.equal(f.get(i.id).method,provider);await assert.rejects(siteInvoice.finish(f.db,{},a,paid));
});
test('DUC verification is idempotent and cannot reuse a receipt or race another payment',async()=>{
 const f=fixtures();
 for(const n of [1,2]){
   const {invoice:i}=await f.run(create());
   const q={invoice_id:i.id,reference:'ref',amount:'20',usd_amount:18.99,expires_at:new Date(Date.now()+120000).toISOString()};
   const pending={...f.get(i.id),quote:q};
   f.rows.get(i.id).record_json=JSON.stringify(pending);
   await assert.rejects(siteInvoice.reserve(f.db,{}, {i:pending},{id:'x'}));
   await assert.rejects(f.run({action:'void',id:i.id}));
   const settle=()=>verifyInvoice(pending,f.db,async()=>'signature');
   if(n===1){assert.equal((await settle()).status,'paid');assert.equal((await settle()).status,'paid');}
   else await assert.rejects(settle());
 }
 assert.equal(f.receipts.size,1);
});
