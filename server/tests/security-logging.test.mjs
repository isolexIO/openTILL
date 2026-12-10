import test from 'node:test';
import assert from 'node:assert/strict';
import {safeOperationalError,safeHttpLogLine} from '../security-logging.js';

test('operational errors retain fixed codes and never copy provider, SQL, mail or stack content',()=>{
  const secret='PRIVATE-ERROR-MARKER';
  const error=Object.assign(new Error('https://rpc.invalid/?api-key='+secret),{code:'ER_DUP_ENTRY',status:500,sql:'INSERT secret='+secret,cause:{password:secret},request:{headers:{authorization:'Bearer '+secret}},response:{data:secret}});
  assert.deepEqual(safeOperationalError(error),{event:'operation_failed',name:'Error',code:'ER_DUP_ENTRY',status:500});
  assert.ok(!JSON.stringify(safeOperationalError(error)).includes(secret));
  assert.equal(safeOperationalError({name:secret,code:secret,status:secret}).code,'UNCLASSIFIED_ERROR');
  assert.equal(safeOperationalError({name:secret,code:secret}).name,'Error');
  assert.deepEqual(safeOperationalError(null),{event:'operation_failed',name:'Error',code:'UNCLASSIFIED_ERROR'});
});

test('HTTP access logs exclude query credentials, identifiers, referrers, body and headers',()=>{
  const secret='PRIVATE-REQUEST-MARKER';
  const req={method:'POST',originalUrl:'/api/functions/'+secret+'?token='+secret,headers:{referer:'https://site.invalid/?invite='+secret,authorization:'Bearer '+secret},body:{pin:secret,password:secret},ip:'192.0.2.10'};
  const tokens={url:()=>{throw Error('URL token must not be called');},referrer:()=>{throw Error('referrer token must not be called');},'response-time':()=> '12.345678'};
  const line=safeHttpLogLine(tokens,req,{statusCode:403});
  assert.ok(!line.includes(secret));assert.ok(!line.includes('192.0.2.10'));
  const data=JSON.parse(line);assert.equal(data.route,'/api/functions');assert.equal(data.method,'POST');assert.equal(data.status,403);assert.equal(data.duration_ms,12.346);
});

test('access logger handles malformed paths and rejects unsafe status/method/duration values',()=>{
  const data=JSON.parse(safeHttpLogLine({'response-time':()=>Infinity},{method:'GET\nsecret',originalUrl:'/%broken?token=hidden'},{statusCode:'password'}));
  assert.equal(data.route,'/other');assert.equal(data.method,'OTHER');assert.equal(data.status,null);assert.equal(data.duration_ms,null);
  assert.equal(JSON.parse(safeHttpLogLine({}, {method:'GET',originalUrl:'/.env?secret=hidden'},{statusCode:404})).route,'/sensitive-path');
});
