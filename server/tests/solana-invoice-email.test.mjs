import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import nodemailer from 'nodemailer';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import router from '../north-invoice-routes.js';
after(async()=>{await pool.end();await northStore.end();});

test('one-time invoices expose only configured Solana metadata and send without card approval; recurring stays card-gated',async()=>{
 const old={conn:pool.getConnection,query:pool.query,nquery:northStore.query,transport:nodemailer.createTransport,env:{}};for(const k of ['SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASS','EMAIL_FROM'])old.env[k]=process.env[k];Object.assign(process.env,{SMTP_HOST:'test.invalid',SMTP_PORT:'587',SMTP_USER:'fixture',SMTP_PASS:'fixture',EMAIL_FROM:'fixture@example.invalid'});
 const invoice={id:'i1',merchant_id:'m1',invoice_number:'INV-FIXTURE',customer_email:'customer@example.invalid',amount:10,status:'draft',pay_token:'a'.repeat(64)},merchant={id:'m1',business_name:'Fixture merchant',status:'active',settings:{solana_pay:{enabled:true,wallet_address:'11111111111111111111111111111111',accepted_token:'USDC',network:'mainnet',secret:'must-not-escape'}}};
 let recurring=false,messages=[],updates=0;
 const query=async(sql,v)=>{if(sql.includes('FROM card_gateway_availability'))return [[{provider:'north',enabled:1,version:0},{provider:'paypal',enabled:1,version:0},{provider:'moonpay_commerce',enabled:1,version:0}]];if(sql.includes('FROM moonpay_commerce_configs'))return [[]];if(sql.startsWith('SELECT id,record_json')){const r=v[0]==='Invoice'?invoice:merchant;return [[{id:r.id,record_json:r}]];}if(sql.startsWith('UPDATE entity_records')){updates++;return [{}];}if(sql.includes('audit_logs'))return [{}];throw Error('Unexpected main database query');};
 pool.query=query;pool.getConnection=async()=>({query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}});
 northStore.query=async sql=>{if(sql.includes('north_recurring_agreements'))return [recurring?[{amount_cents:1000,frequency:'monthly',terms_hash:'fixture',state:'awaiting_consent'}]:[]];if(sql.includes('payment_availability_settings'))return [[{card_status:'coming_soon',version:0}]];throw Error('Solana invoice must not load North credentials');};
 nodemailer.createTransport=()=>({sendMail:async m=>{messages.push(m);return {accepted:[invoice.customer_email],messageId:'fixture-message'};},close:()=>{}});
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-owner'])req.user={id:'fixture',role:'merchant_owner',merchant_id:'m1',profile:{merchant_id:'m1'}};next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 async function post(name,body,owner=false){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/functions/${name}`,{method:'POST',headers:{'Content-Type':'application/json',...(owner?{'x-owner':'1'}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
 try{
  assert.equal((await post('getInvoicePublic',{invoice_id:'i1',token:'wrong'})).status,404);
  const pub=await post('getInvoicePublic',{invoice_id:'i1',token:invoice.pay_token});assert.equal(pub.status,200);assert.equal(pub.body.solana_pay.enabled,true);assert.equal(pub.body.invoice.payment_provider,'solana_pay');assert.ok(!JSON.stringify(pub.body).includes('must-not-escape'));assert.ok(!JSON.stringify(pub.body).includes(invoice.pay_token));
  assert.equal((await post('sendNorthInvoice',{invoice_id:'i1'})).status,401);assert.equal((await post('sendNorthInvoice',{invoice_id:'i1'},true)).status,200);assert.equal(messages.length,1);assert.match(messages[0].text,/Pay securely with Solana Pay/);assert.equal(updates,1);
  recurring=true;const rec=await post('getInvoicePublic',{invoice_id:'i1',token:invoice.pay_token});assert.equal(rec.body.solana_pay.enabled,false);assert.equal((await post('sendNorthInvoice',{invoice_id:'i1'},true)).status,409);assert.equal(messages.length,1,'recurring card consent cannot be replaced with one-time Solana payment');assert.equal(updates,1);
 }finally{pool.getConnection=old.conn;pool.query=old.query;northStore.query=old.nquery;nodemailer.createTransport=old.transport;for(const[k,v]of Object.entries(old.env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}server.closeAllConnections();await new Promise(r=>server.close(r));}
});
