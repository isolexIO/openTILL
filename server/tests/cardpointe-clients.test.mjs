import test from 'node:test';
import assert from 'node:assert/strict';
import {createCardPointeGatewayClient,CardPointeError,cardPointeAmount,cardPointeRequest,sanitizeCardPointeTransaction} from '../cardpointe-gateway-client.js';
import {createCardPointeTerminalClient} from '../cardpointe-terminal-client.js';

const gatewayConfig={environment:'sandbox',site:'fts',merchantId:'123456789012',username:'test-user',password:'private-password'};
const terminalConfig={environment:'sandbox',site:'bolt',merchantId:'123456789012',apiKey:'private-terminal-key'};
const transaction={merchid:gatewayConfig.merchantId,retref:'123456789123',orderid:'order-1',amount:'12.34',respstat:'A',respcode:'000',respproc:'RPCT',authcode:'ABC123',setlstat:'Queued for Capture'};
const authorization={token:'9449635287419507',amount_minor:1234,order_id:'order-1',capture:true};
const terminalInput={hsn:'TESTHSN12345',session_key:'session-key-12345678901234567890'};
const terminalAuth={...terminalInput,amount_minor:1234,order_id:'order-1',capture:true,payment_type:'credit'};
const response=(data,status=200,headers={})=>new Response(data===undefined?null:JSON.stringify(data),{status,headers:{'content-type':'application/json',...headers}});
function mocked(responses=[response(transaction)],options={}) {
  const calls=[];
  const fetchImpl=async(url,request)=>{calls.push({url,request,body:request.body?JSON.parse(request.body):undefined}); const next=responses.shift(); if(next instanceof Error)throw next; if(typeof next==='function')return next(url,request);return next;};
  return {calls,fetchImpl,gateway:createCardPointeGatewayClient(gatewayConfig,{fetchImpl,...options}),terminal:createCardPointeTerminalClient(terminalConfig,{fetchImpl,...options})};
}

test('Gateway inquireMerchant uses merchant-scoped GET and Basic credentials without a payment',async()=>{
  const f=mocked([response({merchid:gatewayConfig.merchantId,enabled:'Y',avs:'Y',cvv:'Y',secret:'private'})]);
  const result=await f.gateway.inquireMerchant();assert.deepEqual(result,{merchid:gatewayConfig.merchantId,enabled:true,avs:'Y',cvv:'Y'});
  assert.equal(f.calls[0].url,'https://fts-uat.cardconnect.com/cardconnect/rest/inquireMerchant/123456789012');
  assert.equal(f.calls[0].request.method,'GET');assert.equal(f.calls[0].body,undefined);
  assert.equal(f.calls[0].request.headers.authorization,'Basic '+Buffer.from('test-user:private-password').toString('base64'));
});

test('token authorization converts integer cents exactly and makes a single documented request',async()=>{
  const f=mocked();const result=await f.gateway.authorize(authorization);
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].request.method,'PUT');assert.ok(f.calls[0].url.endsWith('/auth'));
  assert.deepEqual(f.calls[0].body,{merchid:gatewayConfig.merchantId,account:authorization.token,amount:'12.34',currency:'USD',orderid:'order-1',capture:'Y',ecomind:'E',receipt:'Y'});
  assert.equal(result.outcome,'approved');assert.equal(result.reconciliation_required,false);
  assert.equal(f.calls[0].request.redirect,'error');assert.equal(f.calls[0].request.credentials,'omit');
  assert.equal(cardPointeAmount(1),'0.01');assert.equal(cardPointeAmount(100),'1.00');
});

test('authorization rejects PAN, CVV, track, arbitrary fields, zero/negative/noninteger and non-USD values before transport',async()=>{
  const f=mocked([]);
  for(const input of [{...authorization,token:'4111111111111111'},{...authorization,account:'4111111111111111'},{...authorization,cvv:'123'},{...authorization,track:'sensitive'}, {...authorization,merchantId:'9999'}, {...authorization,currency:'EUR'},...[-1,0,1.5,NaN,Infinity,'1234',Number.MAX_SAFE_INTEGER].map(amount_minor=>({...authorization,amount_minor})),{...authorization,capture:'true'},{...authorization,expiry:'1329'}])await assert.rejects(f.gateway.authorize(input),{code:'CARDPOINTE_INVALID_INPUT'});
  assert.equal(f.calls.length,0);
});

test('capture, full void and referenced refund use only explicit financial fields',async()=>{
  const f=mocked([response(transaction),response(transaction),response({...transaction,orderid:'refund-1',retref:'123456789124',amount:'1.00'})]);
  await f.gateway.capture({retref:transaction.retref,amount_minor:1234,order_id:'order-1'});
  await f.gateway.void({retref:transaction.retref});
  const refund=await f.gateway.refund({retref:transaction.retref,amount_minor:100,order_id:'refund-1'});
  assert.deepEqual(f.calls.map(call=>call.url.split('/').at(-1)),['capture','void','refund']);
  assert.equal(f.calls[1].body.amount,undefined);assert.equal(f.calls[2].body.orderid,'refund-1');assert.equal(refund.retref,'123456789124');
  await assert.rejects(f.gateway.void({retref:transaction.retref,amount_minor:1}),{code:'CARDPOINTE_INVALID_INPUT'});
  await assert.rejects(f.gateway.refund({token:authorization.token,amount_minor:100,order_id:'refund-2'}),{code:'CARDPOINTE_INVALID_INPUT'});
});

test('inquire and order inquiry scope to configured MID, safely encode identifiers and preserve reporting fields',async()=>{
  const f=mocked([response({...transaction,voidable:'Y',refundable:'N'}),response({...transaction,orderid:'invoice:123'})]);
  const result=await f.gateway.inquire({retref:transaction.retref});assert.equal(result.voidable,'Y');assert.equal(result.refundable,'N');
  await f.gateway.inquireByOrderId({order_id:'invoice:123'});
  assert.equal(f.calls[0].url,'https://fts-uat.cardconnect.com/cardconnect/rest/inquire/123456789123/123456789012');
  assert.equal(f.calls[1].url,'https://fts-uat.cardconnect.com/cardconnect/rest/inquireByOrderid/invoice%3A123/123456789012');
  for(const order_id of ['../auth','https://evil.test','foo?bar','a/b','a\nb'])await assert.rejects(f.gateway.inquireByOrderId({order_id}),{code:'CARDPOINTE_INVALID_INPUT'});
});

test('client configuration rejects arbitrary URLs, ports, credentials in hosts and crossed environments',()=>{
  for(const site of ['https://127.0.0.1','127.0.0.1','fts.cardconnect.com','fts@evil.test','fts:443','fts/evil','fts-uat','uat','fts--evil','../fts'])assert.throws(()=>createCardPointeGatewayClient({...gatewayConfig,site}),{code:'CARDPOINTE_INVALID_INPUT'});
  for(const change of [{base_url:'https://evil.test'},{environment:'live'},{merchantId:'../other'},{username:'a:b'},{password:'secret\r\nHeader: stolen'}])assert.throws(()=>createCardPointeGatewayClient({...gatewayConfig,...change}),{code:'CARDPOINTE_INVALID_INPUT'});
  assert.throws(()=>createCardPointeTerminalClient({...terminalConfig,apiKey:'key\nattack'}),{code:'CARDPOINTE_INVALID_INPUT'});
});

test('production is explicit and resolves only to the fixed provider suffix',async()=>{
  const f=mocked([response(transaction)]);
  const client=createCardPointeGatewayClient({...gatewayConfig,environment:'production'},{fetchImpl:f.fetchImpl});
  await client.inquire({retref:transaction.retref});assert.equal(new URL(f.calls[0].url).hostname,'fts.cardconnect.com');
});

test('provider responses and errors cannot leak raw card data, tokens, credential echoes or provider stack traces',async()=>{
  const f=mocked([response({...transaction,token:authorization.token,account:'4111111111111111',cvv:'123',expiry:'1229',name:'Test Person',resptext:'private-password',receiptData:{secret:'private-terminal-key'},extra:'private-password'}),response({error:'private-password',stack:'private-terminal-key'},500)]);
  const data=await f.gateway.authorize(authorization);const serialized=JSON.stringify(data);
  for(const secret of ['4111111111111111',authorization.token,'private-password','private-terminal-key','Test Person'])assert.equal(serialized.includes(secret),false);
  await assert.rejects(f.gateway.authorize(authorization),error=>error instanceof CardPointeError&&error.uncertain&&!JSON.stringify(error).includes('private-password')&&!error.message.includes('private-terminal-key'));
  assert.equal(f.calls.length,2);
});

test('mismatched merchant, order or original reference never becomes an approved result',async()=>{
  for(const data of [{...transaction,merchid:'999999999999'},{...transaction,orderid:'other-order'},{...transaction,retref:'999999999999'}]) {
    const f=mocked([response(data)]);
    const operation=data.retref!==transaction.retref?()=>f.gateway.capture({retref:transaction.retref,amount_minor:1234,order_id:'order-1'}):()=>f.gateway.authorize(authorization);
    await assert.rejects(operation(),{code:'CARDPOINTE_RESPONSE_MISMATCH',uncertain:true});
  }
  assert.equal(sanitizeCardPointeTransaction({respstat:'A'},{merchantId:gatewayConfig.merchantId}).outcome,'unknown');
});

test('retry status, timeouts, network errors and malformed replies never automatically repeat a payment',async()=>{
  const retry=mocked([response({...transaction,respstat:'B'})]);assert.equal((await retry.gateway.authorize(authorization)).outcome,'unknown');assert.equal(retry.calls.length,1);
  for(const failure of [Error('private-password'),new Response('not-json'),response({error:'bad'},503)]){
    const f=mocked([failure]);await assert.rejects(f.gateway.authorize(authorization),error=>error.uncertain===true);assert.equal(f.calls.length,1);
  }
  const hanging=mocked([()=>new Promise(()=>{})],{timeoutMs:5});await assert.rejects(hanging.gateway.authorize(authorization),{code:'CARDPOINTE_TIMEOUT',uncertain:true});assert.equal(hanging.calls.length,1);assert.equal(hanging.calls[0].request.signal.aborted,true);
});

test('response size and redirect restrictions apply without forwarding credentials',async()=>{
  const f=mocked([response({large:'x'.repeat(262145)}),new Response(null,{status:302,headers:{location:'https://evil.test'}})]);
  await assert.rejects(f.gateway.authorize(authorization),{code:'CARDPOINTE_RESPONSE',uncertain:true});
  await assert.rejects(f.gateway.authorize(authorization),{code:'CARDPOINTE_RESPONSE',uncertain:true});assert.equal(f.calls.length,2);
  await assert.rejects(cardPointeRequest({origin:'http://127.0.0.1',path:'/cardconnect/rest/auth',method:'PUT',fetchImpl:f.fetchImpl}),{code:'CARDPOINTE_INVALID_INPUT'});
});

test('terminal connect uses raw issued key and extracts session from response header, never force reconnects',async()=>{
  const now=Date.parse('2026-12-08T12:00:00Z');
  const f=mocked([response(undefined,200,{'x-cardconnect-sessionkey':terminalInput.session_key+';expires=2026-12-08 T12:10:00.000 Z'})]);
  const client=createCardPointeTerminalClient(terminalConfig,{fetchImpl:f.fetchImpl,now:()=>now});
  const session=await client.connect({hsn:terminalInput.hsn});
  assert.equal(session.session_key,terminalInput.session_key);assert.equal(session.expires_at,'2026-12-08T12:09:00.000Z');
  assert.equal(f.calls[0].url,'https://bolt-uat.cardpointe.com/api/v2/connect');assert.equal(f.calls[0].request.headers.authorization,terminalConfig.apiKey);
  assert.deepEqual(f.calls[0].body,{merchantId:terminalConfig.merchantId,hsn:terminalInput.hsn,force:'false'});
  await assert.rejects(client.connect({hsn:terminalInput.hsn,force:true}),{code:'CARDPOINTE_INVALID_INPUT'});
});

test('terminal authorization delegates card/PIN capture to v4 authCard with explicit flags',async()=>{
  const f=mocked();await f.terminal.authCard({...terminalAuth,payment_type:'debit',print_receipt:true});
  assert.equal(f.calls[0].url,'https://bolt-uat.cardpointe.com/api/v4/authCard');assert.equal(f.calls[0].request.headers['x-cardconnect-sessionkey'],terminalInput.session_key);
  assert.deepEqual(f.calls[0].body,{merchantId:terminalConfig.merchantId,hsn:terminalInput.hsn,amount:'12.34',orderId:'order-1',capture:'true',aid:'debit',includePIN:'true',includeSignature:'false',includeAmountDisplay:'false',confirmAmount:'true',includeAVS:'false',printReceipt:'true'});
  for(const extra of [{card_number:'4111111111111111'},{pin:'1234'},{cvv:'123'},{authManual:true}])await assert.rejects(f.terminal.authCard({...terminalAuth,...extra}),{code:'CARDPOINTE_INVALID_INPUT'});
  assert.equal(f.calls.length,1);
});

test('terminal status uses documented ping connectivity and never claims payment approval',async()=>{
  const f=mocked([response(true),response(false)]);
  assert.deepEqual(await f.terminal.status(terminalInput),{connected:true,payment_status_available:false});
  assert.deepEqual(await f.terminal.status(terminalInput),{connected:false,payment_status_available:false});
  assert.ok(f.calls.every(call=>call.url.endsWith('/api/v2/ping')));
});

test('terminal cancellation always requires transaction reconciliation',async()=>{
  const f=mocked([response(true)]);assert.deepEqual(await f.terminal.cancel(terminalInput),{cancel_requested:true,reconciliation_required:true});
  assert.ok(f.calls[0].url.endsWith('/api/v2/cancel'));assert.equal(f.calls.length,1);
});

test('terminal HTTP500 timeout or cancellation after authorization preserves reference and requires inquiry',async()=>{
  for(const errorCode of [1,8]){
    const f=mocked([response({errorCode,errorMessage:'private-terminal-key',authResponse:{...transaction,token:authorization.token}},500),response({errorCode,authResponse:transaction},500)]);
    const auth=await f.terminal.authCard(terminalAuth);assert.equal(auth.retref,transaction.retref);assert.equal(auth.outcome,'approved');assert.equal(auth.reconciliation_required,true);assert.equal(auth.terminal_error_code,errorCode);
    const cancel=await f.terminal.cancel(terminalInput);assert.equal(cancel.authorization.retref,transaction.retref);assert.equal(cancel.reconciliation_required,true);assert.equal(JSON.stringify(cancel).includes(authorization.token),false);
  }
});

test('terminal errors use fixed safe descriptions and never replay authCard',async()=>{
  for(const errorCode of [1,3,4,6,7,8,9]){
    const f=mocked([response({errorCode,errorMessage:'private-terminal-key'},500)]);
    await assert.rejects(f.terminal.authCard(terminalAuth),error=>error.code==='CARDPOINTE_TERMINAL'&&error.terminal_error_code===errorCode&&error.uncertain&&!error.message.includes('private-terminal-key'));assert.equal(f.calls.length,1);
  }
});

test('missing or expired sessions and arbitrary terminals cannot be accepted silently',async()=>{
  const f=mocked([response({session_key:terminalInput.session_key}),response(undefined,200,{'x-cardconnect-sessionkey':terminalInput.session_key+';expires=2000-01-01T00:00:00Z'})]);
  await assert.rejects(f.terminal.connect({hsn:terminalInput.hsn}),{code:'CARDPOINTE_SESSION'});
  await assert.rejects(f.terminal.connect({hsn:terminalInput.hsn}),{code:'CARDPOINTE_SESSION'});
  await assert.rejects(f.terminal.status({...terminalInput,session_key:'bad\nsecret'}),{code:'CARDPOINTE_INVALID_INPUT'});
  await assert.rejects(f.terminal.authCard({...terminalAuth,hsn:'../terminal'}),{code:'CARDPOINTE_INVALID_INPUT'});
  assert.equal(f.calls.length,2);
});
