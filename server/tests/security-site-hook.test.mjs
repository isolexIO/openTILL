import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHmac,randomUUID} from 'node:crypto';
import {createSiteHook,notifySite,provisionSiteHook,siteEndpoint,linkAttempt} from '../site-commerce-hook.js';
import {classifySecurityResponse,classifySecurityAudit} from '../security-monitor-core.js';
import {unseal} from '../north-core.js';
const sharedToken='test-not-a-real-webhook-credential';
const paylinkId='1234567890abcdef12345678';
const chargeToken=randomUUID();
const event={event:'CREATED',transactionObject:{paylinkId},chargeToken};
const mac=b=>createHmac('sha256',sharedToken).update(b).digest('hex');
const call=async(h,body,sig)=>{
 let status;
 const res={set(){},status(s){status=s;return this;},sendStatus(s){status=s;},json(){}};
 await h({body,get:k=>k==='x-signature'?sig:null},res);
 return status;
};
test('site endpoint authenticates signed raw bytes before parsing or queueing',async()=>{
 let calls=0;const h=createSiteHook({load:async()=>({sharedToken}),notify:async value=>{calls++;assert.deepEqual(value,event);}});
 const b=Buffer.from(JSON.stringify(event));
 for(const [body,sig] of [[b,null],[b,'0'.repeat(64)],[Buffer.from(' '+b),mac(b)],[event,mac(b)],[Buffer.alloc(262145),mac(Buffer.alloc(262145))]])assert.equal(await call(h,body,sig),401);
 assert.equal(await call(h,Buffer.from('{'),mac('{')),400);
 assert.equal(calls,0);assert.equal(await call(h,b,mac(b)),200);assert.equal(calls,1);
 assert.equal(await call(createSiteHook({load:async()=>null}),b,mac(b)),401);
 assert.equal(await call(createSiteHook({load:async()=>{throw Error();}}),b,mac(b)),503);
});
test('only a known open charge can be queued, and replay cannot fulfill or change the amount',async()=>{
 let linked,queued=false;
 const db={query:async (sql,params)=>{
  if(sql.startsWith('INSERT')){linked=params;assert.notEqual(linked[2],chargeToken);return [{}];}
  if(sql.startsWith('UPDATE site_commerce_hook SET'))return [{}];
  assert.match(sql,/t.notified_at IS NULL/);assert.match(sql,/a.checked=0/);assert.doesNotMatch(sql,/paid|UPDATE site_invoices|SET a.state/);
  if(!linked||params[0]!==linked[0]||(params[1]&&params[2]!==linked[2])||queued)return [{affectedRows:0}];
  queued=true;return [{affectedRows:2}];
 }};
 assert.equal(await notifySite(event,db),false);
 await linkAttempt(db,{paylink_id:paylinkId,id:'attempt',charge_token:chargeToken});
 for(const data of [{...event,event:'OTHER'},{...event,chargeToken:'0'.repeat(36)},{...event,transactionObject:{paylinkId:'a'.repeat(24)}}])assert.equal(await notifySite(data,db),false);
 assert.equal(await notifySite({...event,status:'paid',amount:0},db),true);
 assert.equal(await notifySite(event,db),false);
});
test('one registration only, fixed production origin, no token disclosure',async()=>{
 let envelope,sent=0,claimed=false;
 const old=process.env.JWT_SECRET;process.env.JWT_SECRET='test-synthetic-storage-key-not-for-live-use';
 try{
 const db={query:async(sql,args)=>{
  if(sql.startsWith('INSERT')){if(claimed)return [{affectedRows:0}];claimed=true;}
  else{assert.equal(args[0],'registered');envelope=args[1];}
  return [{affectedRows:1}];
 }};
 const opts={db,apiKey:'example-key',secret:'example-secret',send:async(url,params)=>{
  sent++;assert.equal(url.origin,'https://api.hel.io');assert.equal(url.pathname,'/v1/webhook/paylink/api-key');
  assert.equal(params.redirect,'error');assert.equal(params.method,'POST');
  assert.deepEqual(JSON.parse(params.body),{name:'openTILL site purchases',targetUrl:siteEndpoint});
  return {ok:true,json:async()=>({targetUrl:siteEndpoint,company:paylinkId,id:paylinkId,sharedToken})};
 }};
 assert.deepEqual(await provisionSiteHook(opts),{registered:true});
 assert.ok(envelope&&!envelope.includes(sharedToken));
 assert.ok(JSON.parse(unseal(envelope,process.env.JWT_SECRET,'site-commerce-webhook-v1')).sharedToken===sharedToken);
 await assert.rejects(provisionSiteHook(opts),/already exists/);assert.equal(sent,1);
 }finally{if(old===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old;}
});
test('session probes remain monitored and real authentication failures retain their classification',()=>{
 const req={method:'GET',originalUrl:'/api/auth/me'};
 assert.equal(classifySecurityResponse(req,401).kind,'authentication_required');
 assert.equal(classifySecurityResponse({...req,headers:{authorization:'Bearer example'}},401).kind,'authentication_failed');
 assert.equal(classifySecurityResponse({method:'POST',originalUrl:'/api/wallet/verify'},401).kind,'authentication_failed');
 assert.ok(classifySecurityAudit('site.commerce.endpoint'));
});
test('only loopback serves API, dev and preview and signed hook runs before JSON parsing',()=>{
 const read=file=>fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8');
 const src=read('server/index.js');
 assert.match(src,/app.listen\(port, '127\.0\.0\.1'/);
 assert.match(src,/hop===0/);assert.doesNotMatch(src,/allowedOrigins\.length === 0/);
 const pos=src.indexOf("app.post('/api/webhooks/moonpay-site'");
 assert.ok(pos>0&&pos<src.indexOf('app.use(express.json'));
 const pkg=JSON.parse(read('package.json'));for(const command of ['dev','preview'])assert.match(pkg.scripts[command],/--host 127\.0\.0\.1/);
 assert.ok(!read('vite.config.js').includes('0.0.0.0'));
});
