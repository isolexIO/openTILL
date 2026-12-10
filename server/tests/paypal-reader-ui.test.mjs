import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../src/components/payment/PayPalReaderSetup.jsx',import.meta.url),'utf8');
const fragment=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
const response=(overrides={})=>({success:true,merchant_id:'merchant-one',configuration:{client_id:'reader-client',version:2,verified_at:'2026-12-08T12:00:00Z',has_assertion:true},readers:[],stations:[],pairing:{state:'paired'},...overrides});
function harness(request){
 const calls=[],states={notice:'',error:'',busy:'',form:{client_id:'reader-client',assertion:'sensitive-assertion'},pair:{pairing_code:'12345678',label:'Counter'}};
 const context=vm.createContext({merchantId:'merchant-one',config:response().configuration,data:response(),loading:false,
  form:states.form,pair:states.pair,mounted:{current:true},sequence:{current:1},actionLock:{current:null},
  request:async(name,body)=>{calls.push({name,body});return request(name,body);},
  setData:value=>{states.data=value;},setForm:update=>{states.form=typeof update==='function'?update(states.form):update;},
  setPair:update=>{states.pair=typeof update==='function'?update(states.pair):update;},setStationSelection:value=>{states.stations=value;},
  setBusy:value=>{states.busy=value;},setError:value=>{states.error=value;},setNotice:value=>{states.notice=value;},
 });
 vm.runInContext(fragment(' function accept(value){',' const load=')+fragment(' async function action(kind','\n return <section')+'\nglobalThis.runAction=action;globalThis.acceptResponse=accept;',context);
 return {context,states,calls};
}

test('reader verification cannot report success when backend records failed verification',async()=>{
 const h=harness(async()=>response({configuration:{...response().configuration,verified_at:null,last_error_code:'PAYPAL_READER_AUTH_FAILED'}}));
 await h.context.runAction('verify');
 assert.match(h.states.error,/could not verify/);assert.equal(h.states.notice,'');
 assert.equal(h.states.data.configuration.verified_at,null);assert.equal(h.states.form.assertion,'');
});

for(const state of ['uncertain','pairing','rejected',undefined])test(`pairing ${state} cannot display Reader paired`,async()=>{
 const h=harness(async()=>response({pairing:state?{state}:null}));
 await h.context.runAction('pair');
 assert.ok(h.states.error);assert.equal(h.states.notice,'');assert.equal(h.states.pair.pairing_code,'');
 assert.equal(h.context.actionLock.current,null);
});

test('only confirmed pairing displays success, which still does not claim card acceptance',async()=>{
 const h=harness(async()=>response());await h.context.runAction('pair');
 assert.equal(h.states.error,'');assert.match(h.states.notice,/Reader paired/);assert.match(h.states.notice,/awaiting validation/);
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0])),{name:'pairPayPalReader',body:{merchant_id:'merchant-one',version:2,pairing_code:'12345678',label:'Counter'}});
});

test('a response for another or unspecified merchant is rejected before applying it',async()=>{
 for(const merchant_id of ['merchant-two',undefined]){
  const h=harness(async()=>response({merchant_id}));await h.context.runAction('verify');
  assert.match(h.states.error,/could not be verified for this merchant/);assert.equal(h.states.data,undefined);assert.equal(h.states.notice,'');
 }
});

test('merchant switch ignores old result and old cleanup cannot release a newer request lock',async()=>{
 let first,second;
 const h=harness(async(name,body)=>new Promise(resolve=>{if(body.merchant_id==='merchant-one')first=resolve;else second=resolve;}));
 const old=h.context.runAction('verify');
 h.context.merchantId='merchant-two';h.context.sequence.current++;h.context.actionLock.current=null;
 h.context.config={...response().configuration,version:4};h.context.data=response({merchant_id:'merchant-two'});
 const current=h.context.runAction('verify');const currentLock=h.context.actionLock.current;
 first(response());await old;
 assert.equal(h.states.data,undefined);assert.equal(h.context.actionLock.current,currentLock);
 await h.context.runAction('readers');assert.equal(h.calls.length,2,'An old response must not permit overlapping new requests');
 second(response({merchant_id:'merchant-two'}));await current;
 assert.equal(h.states.data.merchant_id,'merchant-two');assert.equal(h.context.actionLock.current,null);assert.equal(h.states.busy,'');
});

test('network failure clears secrets and does not invent a paired or verified result',async()=>{
 const h=harness(async()=>{throw Error('Connection interrupted');});await h.context.runAction('pair');
 assert.equal(h.states.notice,'');assert.match(h.states.error,/Connection interrupted/);
 assert.equal(h.states.pair.pairing_code,'');assert.equal(h.states.form.assertion,'');
});
