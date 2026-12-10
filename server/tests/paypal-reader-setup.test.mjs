import test from 'node:test';
import assert from 'node:assert/strict';
import {createPayPalReaderSetupService,payPalReaderActor} from '../paypal-reader-setup.js';

const mid='merchant-a',org='11111111-1111-4111-8111-111111111111',otherOrg='22222222-2222-4222-8222-222222222222',link='33333333-3333-4333-8333-333333333333';
const owner={id:'owner',role:'merchant_owner',status:'active',profile:{merchant_id:mid}};
const remote={id:link,organization_uuid:org,model:'PayPal Reader',serial_number:'TEST-READER',name:'Front counter',compatible:true};
const assertion='private-assertion.reader-testing.only';
function fixture({configured=false}={}){
  const state={user:structuredClone(owner),merchant:{id:mid,status:'active'},row:configured?{merchant_id:mid,client_id:'44444444-4444-4444-8444-444444444444',assertion_cipher:'cipher:'+assertion,organization_id:org,verified_at:new Date(),version:1}:null,
    readers:[],stations:[{id:'station-a',merchant_id:mid,is_active:true,name:'Front POS'}],pairs:[],gateway:true,chip:true,audits:[],calls:[],apiReaders:[remote],onIdentify:null,onClaim:null};
  const repo={
    user:async()=>state.user,merchant:async id=>id===state.merchant?.id?state.merchant:null,config:async()=>state.row,
    stations:async()=>state.stations,readers:async()=>state.readers,reader:async id=>state.readers.find(r=>r.link_id===id)||null,
    latestPair:async()=>state.pairs.at(-1)||null,pair:async hash=>state.pairs.find(p=>p.request_hash===hash)||null,pendingPair:async()=>state.pairs.some(p=>['pairing','uncertain'].includes(p.state)),
    pairById:async id=>state.pairs.find(p=>p.id===id)||null,
    gateway:async()=>state.gateway,chip:async()=>state.chip,
    save:async row=>{state.row={...row,version:Number(state.row?.version||0)+1};},
    markReadersUnavailable:async()=>{state.readers.forEach(r=>r.available=false);},
    saveReader:async r=>{const old=state.readers.find(x=>x.link_id===r.id);if(old&&(old.merchant_id!==r.merchant_id||old.organization_id!==r.organization_uuid))throw Error('reader ownership conflict');const value={...old,link_id:r.id,merchant_id:r.merchant_id,organization_id:r.organization_uuid,label:r.name,model:r.model,serial_number:r.serial_number,compatible:r.compatible,available:true};state.readers=state.readers.filter(x=>x.link_id!==r.id).concat(value);},
    station:async(id,station)=>{state.readers.find(r=>r.link_id===id).station_id=station;},
    reservePair:async row=>{state.pairs.push({...row,state:'pairing'});},
    finishPair:async(id,status,reader,error)=>Object.assign(state.pairs.find(p=>p.id===id),{state:status,reader_id:reader,last_error_code:error}),
    audit:async(req,action,id,details)=>state.audits.push({user_id:req.user?.id,action,id,details}),
    transact:async work=>{const before=structuredClone({row:state.row,readers:state.readers,pairs:state.pairs,audits:state.audits});try{return await work(repo);}catch(e){Object.assign(state,before);throw e;}},
  };
  const apiFactory=config=>({
    identify:async()=>{state.calls.push(['identify',config]);await state.onIdentify?.();return {organization_uuid:org,user_uuid:link,currency_verified:false};},
    listReaders:async()=>{state.calls.push(['list',config]);return state.apiReaders;},
    claimReader:async value=>{state.calls.push(['claim',value,config]);if(state.onClaim)return state.onClaim(value);return {...remote,pairing_request_id:value.request_id};},
    getReader:async value=>{state.calls.push(['get',value,config]);return state.apiReaders.find(r=>r.id===value.link_id);},
  });
  const service=createPayPalReaderSetupService({store:repo,apiFactory,encrypt:v=>'cipher:'+v,decrypt:v=>v.slice(7)});
  const req=(body={},user=owner)=>({user,body:{merchant_id:mid,...body}});
  const save=()=>service.save(req({version:0,client_id:'44444444-4444-4444-8444-444444444444',assertion}));
  return {state,repo,service,req,save};
}

test('separate reader credentials are write-only and never activate payment readiness',async()=>{
  const f=fixture();const result=await f.save();
  assert.equal(f.state.row.assertion_cipher,'cipher:'+assertion);assert.equal(result.configuration.has_assertion,true);assert.equal(result.configuration.version,1);
  assert.equal(result.readiness.payment_ready,false);assert.equal(result.readiness.currency_verified,false);assert.equal(f.state.calls.length,0);
  assert(!JSON.stringify(result).includes(assertion));assert(!JSON.stringify(f.state.audits).includes(assertion));
});

test('only owner or Super Admin with current active membership may access reader credentials',async()=>{
  const f=fixture();await f.save();
  for(const role of ['merchant_admin','merchant_manager','ambassador','customer'])await assert.rejects(f.service.status(f.req({}, {...owner,role})),/owner|permission/i);
  f.state.user={...owner,profile:{merchant_id:'merchant-b'}};await assert.rejects(f.service.status(f.req()),/permission/i);
  f.state.user={...owner,status:'disabled'};await assert.rejects(f.service.status(f.req()),/permissions/i);
  f.state.user={id:'root',role:'super_admin',status:'active',profile:{}};const result=await f.service.status(f.req({},f.state.user));assert.equal(result.merchant_id,mid);
});

test('preview, demo, actor and inactive merchant modes cannot manage readers',async()=>{
  for(const extra of [{actor:{}},{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{user:{...owner,is_impersonating:true}},{user:{...owner,demo_session:true}},{user:{...owner,profile:{merchant_id:mid,is_demo:true}}}])assert.throws(()=>payPalReaderActor({user:owner,...extra}),/demo|preview/i);
  const f=fixture();f.state.merchant.is_demo=true;await assert.rejects(f.service.status(f.req()),/live merchant/i);
});

test('unknown fields, activation flags, wrong credentials and stale versions fail closed',async()=>{
  const f=fixture();await assert.rejects(f.service.save(f.req({version:0,client_id:'44444444-4444-4444-8444-444444444444',assertion,payment_ready:true})),/Unsupported/);
  await assert.rejects(f.service.save(f.req({version:0,client_id:'https://untrusted.example',assertion})),/Client ID/);
  await f.save();await assert.rejects(f.save(),/changed/);assert.equal(f.state.calls.length,0);
});

test('read-only verification binds authoritative organization and lists owned readers',async()=>{
  const f=fixture();await f.save();const result=await f.service.verify(f.req({version:1}));
  assert.equal(result.configuration.organization_id,org);assert(result.configuration.verified_at);assert.equal(result.configuration.version,2);
  assert.equal(result.readers[0].id,link);assert.equal(result.readiness.payment_ready,false);assert.equal(result.readiness.currency_verified,false);
  assert.deepEqual(f.state.calls.map(c=>c[0]),['identify','list']);assert(!JSON.stringify(result).includes(assertion));
});

test('reader operations require gateway and Chip entitlement before provider calls',async()=>{
  for(const flag of ['gateway','chip']){const f=fixture({configured:true});f.state[flag]=false;
    for(const method of ['verify','readers'])await assert.rejects(f.service[method](f.req({version:1})),/disabled|Chip/);
    await assert.rejects(f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Front counter'})),/disabled|Chip/);assert.equal(f.state.calls.length,0);
  }
});

test('failed or foreign-organization verification exposes no provider payload and clears verification',async()=>{
  const f=fixture({configured:true});f.state.apiReaders=[{...remote,organization_uuid:otherOrg}];
  const result=await f.service.verify(f.req({version:1}));assert.equal(result.configuration.verified_at,null);assert.equal(result.configuration.organization_id,org);assert.equal(result.readers.length,0);assert.equal(result.configuration.last_error_code,'PAYPAL_READER_IDENTITY_MISMATCH');
});

test('credential verification cannot overwrite a concurrent config edit',async()=>{
  const f=fixture({configured:true});f.state.onIdentify=async()=>{f.state.row.version++;f.state.row.verified_at=null;};
  await assert.rejects(f.service.verify(f.req({version:1})),/changed/);assert.equal(f.state.row.version,2);assert.equal(f.state.row.verified_at,null);
});

test('assertion rotation retains organization lock and requires reverification',async()=>{
  const f=fixture({configured:true});await assert.rejects(f.service.save(f.req({version:1,client_id:'55555555-5555-4555-8555-555555555555',assertion})),/cannot be reassigned/);
  const result=await f.service.save(f.req({version:1,client_id:'44444444-4444-4444-8444-444444444444',assertion:'new-private.assertion-for.test'}));assert.equal(result.configuration.organization_id,org);assert.equal(result.configuration.verified_at,null);
  await assert.rejects(f.service.pair(f.req({version:2,pairing_code:'ABCD1234',label:'Desk'})),/Verify/);assert.equal(f.state.calls.length,0);
});

test('pairing reserves once before provider mutation and stores only code hash',async()=>{
  const f=fixture({configured:true});f.state.onClaim=async value=>{assert.equal(f.state.pairs[0].state,'pairing');assert.equal(f.state.row.version,2);return {...remote,pairing_request_id:value.request_id};};
  const result=await f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Front counter'}));
  assert.equal(result.pairing.state,'paired');assert.equal(result.configuration.version,3);assert.equal(result.readers[0].id,link);assert.equal(result.readiness.payment_ready,false);
  assert(!JSON.stringify(f.state.pairs).includes('ABCD1234'));assert(!JSON.stringify(f.state.audits).includes('ABCD1234'));
  await f.service.pair(f.req({version:3,pairing_code:'ABCD1234',label:'Front counter'}));assert.equal(f.state.calls.filter(c=>c[0]==='claim').length,1);
});

test('pair timeout is durable uncertain, never automatically retried or reset by credential changes',async()=>{
  const f=fixture({configured:true});f.state.onClaim=async()=>{throw Object.assign(Error('private upstream detail'),{code:'PAYPAL_READER_NETWORK_ERROR',uncertain:true});};
  const result=await f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Desk'}));assert.equal(result.pairing.state,'uncertain');assert(!JSON.stringify(result).includes('private upstream detail'));
  await f.service.pair(f.req({version:3,pairing_code:'ABCD1234',label:'Desk'}));assert.equal(f.state.calls.length,1);
  await assert.rejects(f.service.pair(f.req({version:3,pairing_code:'WXYZ1234',label:'Desk'})),/unconfirmed/);
  await assert.rejects(f.service.save(f.req({version:3,client_id:'44444444-4444-4444-8444-444444444444',assertion})),/outstanding/);
});

test('definitively rejected pairing cannot be replayed with same code but allows a fresh code',async()=>{
  const f=fixture({configured:true});f.state.onClaim=async()=>{throw Object.assign(Error('invalid'),{code:'PAYPAL_READER_REJECTED',uncertain:false});};
  const result=await f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Desk'}));assert.equal(result.pairing.state,'rejected');
  await f.service.pair(f.req({version:3,pairing_code:'ABCD1234',label:'Desk'}));assert.equal(f.state.calls.length,1);
  f.state.onClaim=null;await f.service.pair(f.req({version:3,pairing_code:'WXYZ1234',label:'Desk'}));assert.equal(f.state.calls.length,2);
});

test('station binding rechecks provider ownership and active merchant station without enabling payments',async()=>{
  const f=fixture({configured:true});await f.service.readers(f.req({version:1}));
  f.state.stations.push({id:'foreign-station',merchant_id:'merchant-b',is_active:true});
  await assert.rejects(f.service.linkStation(f.req({version:2,link_id:link,station_id:'foreign-station'})),/belonging/);
  const result=await f.service.linkStation(f.req({version:2,link_id:link,station_id:'station-a'}));assert.equal(result.readers[0].station_id,'station-a');assert.equal(result.readiness.payment_ready,false);
  assert.deepEqual(result.stations,[{id:'station-a',name:'Front POS'}]);
});

test('foreign readers and moved reader identities cannot be assigned to a merchant station',async()=>{
  const f=fixture({configured:true});await f.service.readers(f.req({version:1}));f.state.apiReaders=[{...remote,organization_uuid:otherOrg}];
  await assert.rejects(f.service.linkStation(f.req({version:2,link_id:link,station_id:'station-a'})),/ownership/);assert.equal(f.state.readers[0].station_id,undefined);
});

test('reader identity without optional model metadata stays visible without claiming compatibility',async()=>{
  const f=fixture({configured:true});f.state.apiReaders=[{...remote,name:'R'.repeat(100),model:null,serial_number:null,compatible:false}];
  const result=await f.service.readers(f.req({version:1}));assert.equal(result.readers.length,1);assert.equal(result.readers[0].compatible,false);assert.equal(result.readers[0].payment_ready,false);
});

test('refresh reconciles an uncertain pairing only using the exact provider organization and request tag',async()=>{
  const f=fixture({configured:true});f.state.onClaim=async()=>{throw Object.assign(Error('timeout'),{uncertain:true});};
  await f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Desk'}));
  f.state.apiReaders=[{...remote,pairing_request_id:f.state.pairs[0].id}];
  const result=await f.service.readers(f.req({version:3}));assert.equal(result.pairing.state,'paired');assert.equal(result.pairing.reader_id,link);assert.equal(result.readiness.payment_ready,false);assert.equal(f.state.calls.filter(c=>c[0]==='claim').length,1);
  const rotated=await f.service.save(f.req({version:4,client_id:'44444444-4444-4444-8444-444444444444',assertion:'replacement.assertion.test'}));assert.equal(rotated.configuration.version,5);
});

test('unrelated or ambiguously tagged readers never unlock an uncertain pairing',async()=>{
  const f=fixture({configured:true});f.state.onClaim=async()=>{throw Object.assign(Error('timeout'),{uncertain:true});};
  await f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Desk'}));
  await f.service.readers(f.req({version:3}));assert.equal(f.state.pairs[0].state,'uncertain');
  const pairing=f.state.pairs[0].id;f.state.apiReaders=[{...remote,pairing_request_id:pairing},{...remote,id:'77777777-7777-4777-8777-777777777777',pairing_request_id:pairing}];
  await assert.rejects(f.service.readers(f.req({version:4})),/references require review/);assert.equal(f.state.pairs[0].state,'uncertain');assert.equal(f.state.row.version,4);
});

test('successful claim response without its exact correlation tag remains uncertain',async()=>{
  const f=fixture({configured:true});f.state.onClaim=async()=>remote;
  const result=await f.service.pair(f.req({version:1,pairing_code:'ABCD1234',label:'Desk'}));assert.equal(result.pairing.state,'uncertain');assert.equal(result.readers.length,0);
});
