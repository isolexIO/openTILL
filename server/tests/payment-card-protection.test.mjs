import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import express from 'express';
import {hasPaymentCardData,CARD_INPUT_MESSAGE} from '../../shared/payment-card-policy.js';
import {cardDataGuard,safePaymentParseErrors,marketingMetrics} from '../payment-card-protection.js';
import {paymentScriptIntegrity} from '../../scripts/payment-script-integrity.mjs';
import {createPublicSeoMiddleware} from '../public-seo.js';
import {captureSecurityIntegrity} from '../security-scanners.js';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
const read = name => fs.readFileSync(new URL('../../'+name, import.meta.url),'utf8');
const testNumber='4'+'1'.repeat(15); // synthetic provider test pattern only
test('common raw fields and accidental card details are blocked at any depth',()=>{
  for (const sample of [
    {PAN:'invalid'}, {cardNumber:'truncated'}, {card_number:123}, {card:{number:'invalid'}},
    {'payment[card][number]':'invalid'}, {'data.customer.cvc2':123},
    {items:[{details:{cvv2:234}}]}, {payment_details:{card_pin:1234}},
    {track_2:'raw'}, {pin_block:'raw'}, {note:'Test '+testNumber},
    {other_field:testNumber},{notes:'Test '+testNumber.match(/.{4}/g).join('-')},
    {memo:'CVV: 123'}, {content:'Card PIN 0000'}, {message:';'+testNumber+'=2601'},
    {billing:{'ＣＶＶ':'test'}}, {customFields:[{value:testNumber}]},
  ]) assert.equal(hasPaymentCardData(sample),true);
});
test('never confuse staff authentication, reference IDs, SKU, amounts or tokenized results with card entry',()=>{
  for(const sample of [
    {pin:'1234', staff_pin:'1234',session_pin:'1234', pin_hash:'example',personal_pin:'123456'},
    {barcode:testNumber,sku:testNumber,transaction_id:testNumber,phone:testNumber},
    {account_number:testNumber,bank_routing_number:'123456789',amount_raw:testNumber},
    {payment_details:{brand:'visa',last4:'1111',card_last_four:'1111',processor_id:'pay_test',card_token:'tok_test'}},
    {card:'**** 1111',entry_method:'chip',payment_method:'card',card_type:'credit',ebt_card_last_4:'1111'},
    {text:'2026-12-16 12:00 order reference',question:'Do I enter my CVV?',terms:'Never send a card number'},
    {wallet_address:'SolanaBusinessWallet',amount:10,card_number:null},
  ]) assert.equal(hasPaymentCardData(sample),false);
});
test('shared API client rejects raw inputs before network transmission',async t=>{
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old;});
  let calls=0;
  globalThis.fetch=async()=>{calls++;return Response.json({ok:true});};
  const {openTILL}=await import('../../src/api/openTILLClient.js');
  await assert.rejects(openTILL.functions.invoke('testOnly',{notes:testNumber}),{message:CARD_INPUT_MESSAGE});
  assert.equal(calls,0);
  await openTILL.functions.invoke('testOnly',{last4:'1111',pin:'1234'});
  assert.equal(calls,1);
});
test('JSON, form and query inputs are checked before business logic, parser errors stay generic',async t=>{
  const app=express();
  let called=0;
  app.use(express.json(),express.urlencoded({extended:true}),safePaymentParseErrors);
  app.use('/api',cardDataGuard,(_req,res)=>{called++;res.json({ok:true});});
  app.get('/opentill-site-metrics',marketingMetrics);
  app.use(createPublicSeoMiddleware({staticDir:fileURLToPath(new URL('../../',import.meta.url)),readFeatures:async()=>[]}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  for(const [route,body,type='application/json'] of [
    ['/api/entities/Order', JSON.stringify({notes:testNumber})],
    ['/api/functions/checkout','card%5Bnumber%5D='+testNumber,'application/x-www-form-urlencoded'],
    ['/api/merchant/test?cvv=000','{}'],['/api/functions/test','{"private":"synthetic-private-text" bad}'],
  ]){
    const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':type},body});
    assert.equal(r.status,400);assert.equal(r.headers.get('cache-control'),'no-store');
    const out=await r.text();assert.ok(!out.includes(testNumber)&&!out.includes('synthetic-private-text'));
    assert.ok(['INVALID_BODY','CARD_DATA_NOT_ALLOWED'].includes(JSON.parse(out).code));
  }
  assert.equal(called,0);
  const r=await fetch(base+'/api/functions/test',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"last4":"1111","pin":"0000"}'});
  assert.equal(r.status,200);assert.equal(called,1);
  const doc=await fetch(base+'/POS');
  const csp=doc.headers.get('content-security-policy');
  assert.match(csp,/frame-ancestors 'self'/);assert.match(csp,/script-src-attr 'none'/);
  assert.doesNotMatch(csp,/unsafe-inline|unsafe-eval|googletagmanager/);
  assert.doesNotMatch(await doc.text(),/googletagmanager/);
  const frame=await fetch(base+'/opentill-site-metrics?extra=not-forwarded');
  assert.match(frame.headers.get('content-security-policy'),/sandbox allow-scripts/);
  assert.doesNotMatch(await frame.text(),/not-forwarded|parent\.|top\./);
});
test('raw webhooks stay before parsers and ordinary API handlers follow card checks',()=>{
  const source=read('server/index.js');
  const order=["'/api/webhooks/stripe'","'/api/webhooks/moonpay-commerce'",'app.use(express.json(', 'app.use(safePaymentParseErrors)',"app.use('/api', cardDataGuard)","app.use('/api', optionalAuth)"];
  let pos=-1;
  for(const value of order){assert.ok(source.indexOf(value)>pos,value);pos=source.indexOf(value);}
  assert.match(source,/hasPaymentCardData\(file\.originalname/);
  const shell=read('index.html');
  assert.doesNotMatch(shell,/googletagmanager|script-src [^;]*unsafe-inline/);
  assert.match(shell,/object-src 'none'/);
  assert.match(read('src/pages/Home.jsx'),/sandbox="allow-scripts" referrerPolicy="no-referrer"/);
  assert.doesNotMatch(read('src/components/settings/SecurityTab.jsx'),/pci_dss_mode|Enable PCI-DSS Mode|Fix All Issues/);
  assert.doesNotMatch(read('src/components/settings/CustomDomainTab.jsx')+read('src/components/superadmin/DealerLandingEditor.jsx'),/PCI-DSS Level 1/);
});
test('entry module and preload hashes cover the actual bytes, unreviewed tags stop the build',()=>{
  const plug=paymentScriptIntegrity().generateBundle.handler;
  const html={type:'asset',source:'<script type="module" src="/assets/app.js"></script><link rel="modulepreload" href="/assets/app.js">'};
  const code='export default 1';
  plug({}, {'index.html':html,'assets/app.js':{type:'chunk',code}});
  assert.equal(html.source.split('integrity="sha384-'+createHash('sha384').update(code).digest('base64')+'"').length,3);
  for (const source of ['<script>inline</script>','<script src="https://example.org/a.js"></script>']) {
    assert.throws(()=>plug({}, {'index.html':{type:'asset',source}}),/Unreviewed/);
  }
});
test('security monitor includes both source and built entry documents',async t=>{
  const temp=fs.mkdtempSync(path.join(tmpdir(),'opentill-doc-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  fs.mkdirSync(path.join(temp,'dist'));
  for(const p of ['index.html','dist/index.html']) fs.writeFileSync(path.join(temp,p),'<html></html>');
  const files=await captureSecurityIntegrity(temp);
  assert.deepEqual(Object.keys(files),['dist/index.html','index.html']);
});
