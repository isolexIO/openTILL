import test from 'node:test';
import assert from 'node:assert/strict';
import {
 createPayPalReaderApi,createPayPalReaderPaymentMessage,createPayPalReaderStatusMessage,
 createPayPalReaderRepeatMessage,createPayPalReaderCancelMessage,parsePayPalReaderMessage,
} from '../paypal-reader-api.js';

const CLIENT='11111111-1111-4111-8111-111111111111',ORG='22222222-2222-4222-8222-222222222222';
const USER='33333333-3333-4333-8333-333333333333',LINK='44444444-4444-4444-8444-444444444444';
const MESSAGE='55555555-5555-4555-8555-555555555555',TRACE='66666666-6666-4666-8666-666666666666';
const PAYMENT='77777777-7777-4777-8777-777777777777',OTHER='88888888-8888-4888-8888-888888888888';
const NOW=1800000000000,ACCESS='fixture-access-token',ASSERTION='fixture.payload.signature';
const config={clientId:CLIENT,assertion:ASSERTION,expectedOrganizationUuid:ORG};
const link={id:LINK,organizationUuid:ORG,readerTags:{model:'PayPal Reader',serialNumber:'TEST123',extraSecret:'not-public'},integratorTags:{deviceName:'Counter 1'}};
const response=(value,status=200)=>new Response(value===null?'':JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
function fixture(values){const calls=[];return {calls,fetchImpl:async(url,options)=>{calls.push({url,options});const value=values.shift();if(value instanceof Error)throw value;if(typeof value==='function')return value(url,options);if(value instanceof Response)return value;return response(value);}};}
const auth=()=>[{access_token:ACCESS,expires_in:7200},{uuid:USER,organizationUuid:ORG}];
const session={access_token:ACCESS,expires_at:NOW+100000,link_id:LINK,channel_id:'counter1',organization_uuid:ORG};
const expected={link_id:LINK,channel_id:'counter1',message_id:MESSAGE,internal_trace_id:TRACE,amount_minor:1250};
const message=payload=>JSON.stringify({origin:'READER_CONNECT',type:'MESSAGE',linkId:LINK,channelId:'counter1',messageId:MESSAGE,payload});

test('assertion auth uses exact form grant, fixed hosts, authoritative organization and bounded private token cache',async()=>{
 const f=fixture([...auth(),[link],[link]]),api=createPayPalReaderApi(config,{...f,now:()=>NOW});
 const identity=await api.identify();assert.deepEqual(identity,{user_uuid:USER,organization_uuid:ORG,expires_at:new Date(NOW+7200000).toISOString(),currency_verified:false});
 const list=await api.listReaders();await api.listReaders();assert.equal(f.calls.length,4);
 const first=f.calls[0];assert.equal(first.url,'https://oauth.zettle.com/token');assert.equal(first.options.method,'POST');
 const body=new URLSearchParams(first.options.body);assert.equal(body.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');assert.equal(body.get('client_id'),CLIENT);assert.equal(body.get('assertion'),ASSERTION);
 assert.equal(f.calls[1].url,'https://oauth.zettle.com/users/self');assert.equal(f.calls[2].url,'https://reader-connect.zettle.com/v1/integrator/links');
 for(const call of f.calls){assert.equal(call.options.redirect,'error');assert.equal(call.options.credentials,'omit');assert.equal(call.options.cache,'no-store');assert.ok(call.options.signal);}
 assert.deepEqual(list,[{id:LINK,organization_uuid:ORG,model:'PayPal Reader',serial_number:'TEST123',name:'Counter 1',pairing_request_id:null,compatible:true}]);
 for(const secret of [ACCESS,ASSERTION,'not-public'])assert.equal(JSON.stringify({identity,list}).includes(secret),false);
});

test('wrong OAuth organization stops before reader access and cross-merchant links never escape',async()=>{
 const f=fixture([{access_token:ACCESS,expires_in:7200},{uuid:USER,organizationUuid:OTHER}]);
 await assert.rejects(()=>createPayPalReaderApi(config,{...f,now:()=>NOW}).listReaders(),{code:'PAYPAL_READER_ORGANIZATION_MISMATCH'});assert.equal(f.calls.length,2);
 const g=fixture([...auth(),[{...link,organizationUuid:OTHER}]]);
 await assert.rejects(()=>createPayPalReaderApi(config,{...g,now:()=>NOW}).listReaders(),{code:'PAYPAL_READER_RESPONSE'});
});

test('pairing requires previous organization binding and accepts only the explicit bounded contract',async()=>{
 const f=fixture([]),unbound=createPayPalReaderApi({clientId:CLIENT,assertion:ASSERTION},{...f,now:()=>NOW});
 await assert.rejects(()=>unbound.claimReader({code:'ERFS2342',name:'Counter 1',request_id:MESSAGE}),{code:'PAYPAL_READER_ORGANIZATION_REQUIRED'});assert.equal(f.calls.length,0);
 const g=fixture([...auth(),{...link,integratorTags:{...link.integratorTags,openTillPairingId:MESSAGE}}]),api=createPayPalReaderApi(config,{...g,now:()=>NOW});
 await assert.rejects(()=>api.claimReader({code:'ABC123',name:'Counter',request_id:MESSAGE}),{code:'PAYPAL_READER_INPUT'});
 await assert.rejects(()=>api.claimReader({code:'ERFS2342',name:'Counter',request_id:MESSAGE,organizationUuid:OTHER}),{code:'PAYPAL_READER_INPUT'});
 const paired=await api.claimReader({code:'ERFS2342',name:'Counter',request_id:MESSAGE});assert.equal(paired.id,LINK);
 assert.equal(paired.pairing_request_id,MESSAGE);
 const call=g.calls[2];assert.equal(call.url,'https://reader-connect.zettle.com/v1/integrator/link-offers/claim');assert.equal(call.options.headers['Request-Id'],MESSAGE);assert.deepEqual(JSON.parse(call.options.body),{code:'ERFS2342',tags:{deviceName:'Counter',openTillPairingId:MESSAGE}});
});

test('pairing correlation is preserved for recovery and absent or mismatched response cannot confirm a claim',async()=>{
 for(const integratorTags of [{},{openTillPairingId:OTHER},{openTillPairingId:'not-an-id'}]){
  const f=fixture([...auth(),{...link,integratorTags}]);
  await assert.rejects(()=>createPayPalReaderApi(config,{...f,now:()=>NOW}).claimReader({code:'ERFS2342',name:'Counter',request_id:MESSAGE}),{code:'PAYPAL_READER_RESPONSE',uncertain:true});assert.equal(f.calls.length,3);
 }
 const f=fixture([...auth(),[{...link,integratorTags:{openTillPairingId:MESSAGE}}]]);
 assert.equal((await createPayPalReaderApi(config,{...f,now:()=>NOW}).listReaders())[0].pairing_request_id,MESSAGE);
});

test('pairing errors are safely redacted, never retried and retain unknown-outcome distinction',async()=>{
 for(const failure of [new Error(ASSERTION),response({developerMessage:ASSERTION,errorType:ACCESS},500),response({error:ASSERTION},408),response({error:ASSERTION},409),response({queued:true},202),response({id:LINK,organizationUuid:OTHER},200)]){
  const f=fixture([...auth(),failure]);
  await assert.rejects(()=>createPayPalReaderApi(config,{...f,now:()=>NOW}).claimReader({code:'ERFS2342',name:'Counter',request_id:MESSAGE}),error=>{assert.equal(error.uncertain,true);assert.equal(error.message.includes(ASSERTION),false);assert.equal(error.message.includes(ACCESS),false);return true;});
  assert.equal(f.calls.length,3);
 }
 const f=fixture([...auth(),response({error:ASSERTION},400)]);
 await assert.rejects(()=>createPayPalReaderApi(config,{...f,now:()=>NOW}).claimReader({code:'ERFS2342',name:'Counter',request_id:MESSAGE}),error=>error.uncertain===false&&error.provider_status===400);
});

test('readers are listed without inventing compatibility for Terminal or old Zettle readers',async()=>{
 for(const model of ['PayPal Terminal','Zettle Reader','unknown']){
  const f=fixture([...auth(),[{...link,readerTags:{model}}]]);const readers=await createPayPalReaderApi(config,{...f,now:()=>NOW}).listReaders();assert.equal(readers[0].compatible,false);
 }
 const f=fixture([...auth(),{...link,readerTags:{model:'Zettle Reader'}}]);
 await assert.rejects(()=>createPayPalReaderApi(config,{...f,now:()=>NOW}).createSession({link_id:LINK,channel_id:'counter1',request_id:MESSAGE}),{code:'PAYPAL_READER_MODEL'});assert.equal(f.calls.length,3);
});

test('session authorizes exactly one bound reader/channel and validates secret WebSocket destination',async()=>{
 const location='wss://reader-connect-ws.zettle.com/integrator?ticketSecret=test-session-secret';
 const valid={location,authorized:{[LINK]:['counter1']},failed:{}};
 const f=fixture([...auth(),link,valid]),api=createPayPalReaderApi(config,{...f,now:()=>NOW});
 const actual=await api.createSession({link_id:LINK,channel_id:'counter1',request_id:MESSAGE});assert.equal(actual.location,location);assert.equal(actual.access_token,ACCESS);assert.equal(actual.currency_verified,false);
 assert.deepEqual(JSON.parse(f.calls[3].options.body),{links:{[LINK]:['counter1']}});
 for(const invalid of [
  {...valid,authorized:{[OTHER]:['counter1']}},{...valid,authorized:{[LINK]:['other']}},{...valid,failed:{[LINK]:'NOT_ASSOCIATED_WITH_ORGANIZATION'}},
  {...valid,location:'wss://evil.invalid/integrator?ticketSecret=private'},{...valid,location:'https://reader-connect-ws.zettle.com/integrator?ticketSecret=private'},
  {...valid,location:'wss://reader-connect-ws.zettle.com/integrator?ticketSecret=private&extra=1'},
 ]){const g=fixture([...auth(),link,invalid]);await assert.rejects(()=>createPayPalReaderApi(config,{...g,now:()=>NOW}).createSession({link_id:LINK,channel_id:'counter1',request_id:MESSAGE}),{code:'PAYPAL_READER_RESPONSE'});}
});

test('response body and connection time are bounded; raw remote failure text never leaks',async()=>{
 const f=fixture([new Response('x'.repeat(262145),{status:200})]);await assert.rejects(()=>createPayPalReaderApi(config,{...f}).identify(),{code:'PAYPAL_READER_RESPONSE'});
 await assert.rejects(()=>createPayPalReaderApi(config,{fetchImpl:()=>new Promise(()=>{}),timeoutMs:5}).identify(),{code:'PAYPAL_READER_TIMEOUT',uncertain:false});
 assert.throws(()=>createPayPalReaderApi({...config,baseUrl:'https://evil.invalid'}),{code:'PAYPAL_READER_INPUT'});
});

test('payment message has no arbitrary fields, no tips or currency assumption and stable trace IDs',()=>{
 const input={message_id:MESSAGE,internal_trace_id:TRACE,amount_minor:1250,partner_attribution_id:'TEST_BN'};
 const payment=createPayPalReaderPaymentMessage(session,input,{now:NOW});assert.equal(payment.payload.amount,1250);assert.equal(payment.payload.tippingType,'NONE');assert.equal(payment.payload.internalTraceId,TRACE);assert.equal(payment.payload.accessToken,ACCESS);assert.equal(payment.payload.partnerAttributionId,'TEST_BN');
 assert.equal(Object.hasOwn(payment.payload,'currency'),false);
 assert.throws(()=>createPayPalReaderPaymentMessage(session,{...input,pan:'4111111111111111'},{now:NOW}),{code:'PAYPAL_READER_INPUT'});
 assert.throws(()=>createPayPalReaderPaymentMessage(session,{...input,amount_minor:12.5},{now:NOW}),{code:'PAYPAL_READER_INPUT'});
 assert.throws(()=>createPayPalReaderPaymentMessage({...session,expires_at:NOW},input,{now:NOW}),{code:'PAYPAL_READER_INPUT'});
 assert.deepEqual(createPayPalReaderStatusMessage(session,{message_id:MESSAGE}).payload,{type:'STATUS_REQUEST'});
 assert.equal(createPayPalReaderRepeatMessage(session,{message_id:MESSAGE}).type,'REPEAT');
 assert.equal(createPayPalReaderCancelMessage(session,{message_id:MESSAGE,internal_trace_id:TRACE}).payload.internalTraceId,TRACE);
});

test('only exact correlated final amount/transaction is returned; no raw response or PAN is exposed',()=>{
 const result={AMOUNT:'1250',CARD_PAYMENT_UUID:PAYMENT,REFERENCE_NUMBER:'ABC123',CARD_TYPE:'VISA',MASKED_PAN:'************1234',CARD_HASH:'sensitive',PAN:'4111111111111111',REFERENCES:{trackingId:TRACE}};
 const done=payload=>message({type:'PAYMENT_RESULT_RESPONSE',resultStatus:'COMPLETED',resultPayload:payload});
 const parsed=parsePayPalReaderMessage(done(result),expected);assert.equal(parsed.status,'completed');assert.equal(parsed.transaction_id,PAYMENT);assert.equal(parsed.amount_minor,1250);assert.equal(parsed.receipt.last4,'1234');assert.equal(parsed.settled,false);assert.equal(parsed.reconciliation_required,true);assert.equal(JSON.stringify(parsed).includes('sensitive'),false);assert.equal(JSON.stringify(parsed).includes('4111111111111111'),false);
 for(const bad of [{...result,AMOUNT:'1251'},{...result,CARD_PAYMENT_UUID:'not-an-id'},{...result,REFERENCES:{trackingId:OTHER}}])assert.throws(()=>parsePayPalReaderMessage(done(bad),expected),{code:'PAYPAL_READER_RESPONSE',uncertain:true});
 const wrong=JSON.parse(done(result));wrong.linkId=OTHER;assert.throws(()=>parsePayPalReaderMessage(JSON.stringify(wrong),expected),{code:'PAYPAL_READER_RESPONSE'});
 wrong.linkId=LINK;wrong.messageId=OTHER;assert.throws(()=>parsePayPalReaderMessage(JSON.stringify(wrong),expected),{code:'PAYPAL_READER_RESPONSE',uncertain:true});
 wrong.messageId=123;assert.throws(()=>parsePayPalReaderMessage(JSON.stringify(wrong),expected),{code:'PAYPAL_READER_RESPONSE',uncertain:true});
});

test('progress, cancellation and reader status cannot settle orders; network failures require reconciliation',()=>{
 const progress=parsePayPalReaderMessage(message({type:'PAYMENT_PROGRESS_RESPONSE',paymentProgress:'COMPLETED'}),expected);assert.equal(progress.settled,false);assert.equal(progress.reconciliation_required,true);
 assert.deepEqual(parsePayPalReaderMessage(message({type:'STATUS_RESPONSE',status:'NOT_CONNECTED'}),expected),{type:'reader_status',status:'disconnected',payment_status_available:false});
 const failed=parsePayPalReaderMessage(message({type:'PAYMENT_RESULT_RESPONSE',resultStatus:'FAILED',resultErrorCode:'NETWORK_TIMEOUT',resultErrorDescription:ASSERTION}),expected);assert.equal(failed.reconciliation_required,true);assert.equal(JSON.stringify(failed).includes(ASSERTION),false);
 assert.equal(parsePayPalReaderMessage(message({type:'PAYMENT_RESULT_RESPONSE',resultStatus:'CANCELED'}),expected).settled,false);
});
