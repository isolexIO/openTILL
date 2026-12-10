// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {createNorthBoardingService,boardingActor} from '../north-boarding-service.js';
import {createNorthBoardingRouter} from '../north-boarding-routes.js';
import {createNorthBoardingStore,sameBoardingSnapshot} from '../north-boarding-store.js';
after(()=>pool.end());

const copy=value=>structuredClone(value);
function fixture({environment='sandbox'}={}){
  let data={settings:{enabled:true,environment,plan_id:'101',approval_reference:'North approved test plan',version:1},rows:[],audits:[],configs:[]};
  const merchant={id:'merchant-one',status:'active',business_name:'Fixture Shop',owner_name:'Test Owner',owner_email:'owner@example.com'};
  const users={
    'owner-user':{id:'owner-user',role:'merchant_owner',status:'active',profile:{merchant_id:merchant.id}},
    root:{id:'root',role:'super_admin',status:'active',profile:{}}
  };
  const snapshot={merchant_id:merchant.id,merchant_ambassador_id:null,merchant_dealer_id:null,ambassador_id:null,parent_agent_id:'424242',north_agent_id:'424242',appsubmit_source:null};
  const config={environment,agent:'424242',credentialsReady:true,contractReady:true,approved:true,enabled:true,allowedAgents:['424242'],appsubmitSupported:false,reason:null};
  let lock=Promise.resolve(),count=0,mode='unsigned',errorStage=null,reads=0,failAudit=false;
  const calls=[];
  const store={
    async transact(work){const before=lock;let release;lock=new Promise(r=>{release=r;});await before;const backup=copy(data);try{return await work(store);}catch(e){data=backup;throw e;}finally{release();}},
    async settings(){return copy(data.settings);},
    async saveSettings(value){Object.assign(data.settings,value,{version:data.settings.version+1});},
    async user(id){return copy(users[id]||null);},
    async merchant(id){return id===merchant.id?copy(merchant):null;},
    async assertNoExistingNorthAccount(id){if(data.configs.some(c=>c.merchant_id===id))throw Object.assign(Error('Existing North account'),{status:409});},
    async snapshot(){return copy(snapshot);},
    async application(id,env){return copy(data.rows.find(r=>r.merchant_id===id&&r.environment===env)||null);},
    async applicationById(id){return copy(data.rows.find(r=>r.id===id)||null);},
    async applications({poll=false}={}){return copy(data.rows.filter(r=>!poll||!['creating','sending','validating','submitting','mid_linked','blocked'].includes(r.state)));},
    async insert(row){if(data.rows.some(r=>r.merchant_id===row.merchant_id&&r.environment===row.environment))throw Error('duplicate');data.rows.push({...copy(row),created_at:'2026-12-01',sent_attempted:false,validation_attempted:false,submit_attempted:false});},
    async patch(id,values){Object.assign(data.rows.find(r=>r.id===id),copy(values));},
    async bindMid(row,mid){if(data.rows.some(r=>r.id!==row.id&&r.environment===row.environment&&r.provider_mid===mid))throw Object.assign(Error('conflicting MID'),{code:'NORTH_BOARDING_BINDING'});if(row.environment==='production'){const existing=data.configs.find(c=>c.merchant_id===row.merchant_id);if(existing?.mid&&existing.mid!==mid)throw Object.assign(Error('conflicting MID'),{code:'NORTH_BOARDING_BINDING'});if(!existing)data.configs.push({merchant_id:row.merchant_id,mid,enabled:false,certified:false});}await store.patch(row.id,{provider_mid:mid,local_mid_linked:true,state:'mid_linked'});},
    async audit(req,action,id,details){if(failAudit)throw Error('audit unavailable');data.audits.push({action,id,...copy(details)});}
  };
  const client={
    async createApplication(body){calls.push(['create',copy(body)]);if(errorStage==='create')throw Error('transport lost');return {success:true};},
    async getApplication(key){calls.push(['read',key]);reads++;if(errorStage==='read')throw Error('transport lost');const row=data.rows.find(r=>r.external_key===key);return {externalKey:mode==='wrong-key'?'wrong':key,agent:mode==='wrong-agent'?'999':row.agent_id,applicationStatus:'Open',underwritingStatus:mode==='approved'?'Approved':'Not submitted',mid:mode==='approved'?'000123456789':null,approved:mode==='approved',bindingVerified:mode==='approved',readyForMerchant:mode==='unsigned',merchantSigned:['signed','approved'].includes(mode),readyForUnderwriting:mode==='signed',enrollmentUrl:'https://apply.paymentshub.'+(environment==='production'?'com':'dev')+'/?fixture=1'};},
    async sendApplication(key){calls.push(['send',key]);if(errorStage==='send')throw Error('transport lost');return {success:true};},
    async validateApplication(key){calls.push(['validate',key]);if(errorStage==='validate')throw Error('transport lost');return {success:true,readyForUnderwriting:errorStage!=='validation-not-ready'};},
    async submitApplication(key){calls.push(['submit',key]);if(errorStage==='submit')throw Error('transport lost');mode='approved';return {success:true};}
  };
  const connectionCalls=[];
  const service=createNorthBoardingService({store,loadConfig:async()=>copy(config),clientFactory:()=>client,connectionCheck:async value=>{connectionCalls.push(copy(value));return {environment:value.environment,agent_id:value.agent,checked_at:'2026-12-01T15:00:00.000Z',authenticated:false,auth_status:403,plans_reachable:false,plans_status:null,message:'North rejected authentication.'};},now:()=>Date.parse('2026-12-01T15:00:00Z'),uuid:()=>`00000000-0000-4000-8000-${String(++count).padStart(12,'0')}`});
  const req={user:{id:'owner-user',role:'merchant_owner',profile:{merchant_id:merchant.id}},body:{merchant_id:merchant.id,consent:true,authorize_auto_submit:true,business:{businessSince:'2020-02-29',billingModelDistribution:{oneTimePercentage:75,recurringPercentage:25},hasCreditCardProcessingHistory:false}},ip:'127.0.0.1'};
  return {service,store,merchant,users,snapshot,config,req,calls,connectionCalls,client,get data(){return data},set mode(value){mode=value},set errorStage(value){errorStage=value},set failAudit(value){failAudit=value},get reads(){return reads}};
}

test('connection diagnostics work while automation is disabled and never create, approve or modify onboarding',async()=>{
  const f=fixture(),req={user:{id:'root',role:'super_admin'},body:{}};
  Object.assign(f.config,{enabled:false,approved:false,contractReady:false});f.data.settings.enabled=false;
  const before=copy(f.data),result=await f.service.checkConnection(req);
  assert.equal(result.success,true);assert.equal(result.connection.auth_status,403);
  assert.equal(result.connection.plans_reachable,false);assert.equal(f.connectionCalls.length,1);
  assert.deepEqual(f.data,before);assert.equal(f.calls.length,0);
  await assert.rejects(f.service.checkConnection({...req,body:{environment:'production'}}),e=>e.status===400);
  assert.equal(f.connectionCalls.length,1);
});

test('connection diagnostics require current active administrator authority and reject preview/demo sessions',async()=>{
  const f=fixture(),req={user:{id:'root',role:'super_admin'},body:{}};
  await assert.rejects(f.service.checkConnection({body:{}}),e=>e.status===401);
  await assert.rejects(f.service.checkConnection(f.req),e=>e.status===403);
  for(const flags of [{actor:{id:'real-admin'}},{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{user:{...req.user,is_impersonating:true}},{user:{...req.user,demo_session:true}},{user:{...req.user,profile:{is_demo:true}}},{user:{...req.user,profile:{demo_session_id:'demo'}}}]){
    await assert.rejects(f.service.checkConnection({...req,...flags}),e=>e.status===403);
  }
  const original=copy(f.users.root);
  for(const current of [null,{...original,status:'disabled'},{...original,role:'customer'},{...original,profile:{is_demo:true}},{...original,profile:{demo_session_id:'demo'}}]){
    f.users.root=current;await assert.rejects(f.service.checkConnection(req),e=>e.status===403);
  }
  assert.equal(f.connectionCalls.length,0);assert.equal(f.calls.length,0);assert.equal(f.data.audits.length,0);
  f.users.root={...original,role:'root_admin'};
  await f.service.checkConnection({...req,user:{id:'root',role:'root_admin'}});
  assert.equal(f.connectionCalls.length,1);
});

test('settings changes and new applications recheck authority inside the reservation transaction',async()=>{
  const admin=fixture(),req={user:{id:'root',role:'super_admin'},body:{enabled:false,environment:'sandbox',plan_id:null,approval_reference:null,version:1}};
  admin.users.root.status='disabled';await assert.rejects(admin.service.saveSettings(req),e=>e.status===403);
  assert.equal(admin.data.settings.version,1);assert.equal(admin.data.audits.length,0);
  for(const change of [user=>{user.status='disabled';},user=>{user.role='merchant_manager';},user=>{user.profile.merchant_id='other';}]){
    const f=fixture(),transact=f.store.transact;f.store.transact=work=>{change(f.users['owner-user']);return transact(work);};
    await assert.rejects(f.service.start(f.req),e=>e.status===403);
    assert.equal(f.data.rows.length,0);assert.equal(f.calls.length,0);assert.equal(f.data.audits.length,0);
  }
  const contact=fixture(),transact=contact.store.transact;
  contact.store.transact=work=>{contact.merchant.owner_email='changed@example.com';return transact(work);};
  await assert.rejects(contact.service.start(contact.req),e=>e.status===409);
  assert.equal(contact.data.rows.length,0);assert.equal(contact.calls.length,0);
});

test('boarding roles, merchant scope, preview/demo and consent cannot be bypassed',async()=>{
  const f=fixture();
  for(const change of [{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{user:{...f.req.user,is_impersonating:true}},{user:{...f.req.user,profile:{is_demo:true}}}])await assert.rejects(f.service.status({...f.req,...change}),e=>e.status===403);
  for(const role of ['ambassador','admin','customer','builder'])await assert.rejects(f.service.status({...f.req,user:{...f.req.user,role}}),e=>e.status===403);
  await assert.rejects(f.service.status({...f.req,user:{...f.req.user,profile:{merchant_id:'other'}}}),e=>e.status===403);
  await assert.rejects(f.service.start({...f.req,user:{...f.req.user,role:'super_admin'}}),e=>e.status===403);
  await assert.rejects(f.service.start({...f.req,body:{...f.req.body,consent:false}}),e=>e.status===400);
  await assert.rejects(f.service.start({...f.req,body:{...f.req.body,agent:'999'}}),e=>e.status===400);
  await assert.rejects(f.service.start({...f.req,body:{...f.req.body,contact:{firstName:'Other',lastName:'Person',email:'other@example.com'}}}),e=>e.status===400);
  f.merchant.is_demo=true;await assert.rejects(f.service.status(f.req),e=>e.status===404);
  assert.equal(f.calls.length,0);assert.equal(f.data.rows.length,0);
});

test('settings require separate provider readiness, production approval, plan and fresh version',async()=>{
  const f=fixture(),req={user:{id:'root',role:'super_admin'},body:{enabled:true,environment:'sandbox',plan_id:'102',approval_reference:'North reference',version:1}};
  for(const key of ['credentialsReady','approved','contractReady','enabled']){f.config[key]=false;await assert.rejects(f.service.saveSettings(req));f.config[key]=true;}
  await assert.rejects(f.service.saveSettings({...req,body:{...req.body,environment:'production'}}));
  await assert.rejects(f.service.saveSettings({...req,body:{...req.body,plan_id:'guess'}}));
  await assert.rejects(f.service.saveSettings({...req,body:{...req.body,version:0}}),e=>e.status===409);
  await f.service.saveSettings(req);assert.equal(f.data.settings.plan_id,'102');
  f.config.contractReady=false;await f.service.saveSettings({...req,body:{enabled:false,environment:'sandbox',plan_id:null,approval_reference:null,version:2}});
  assert.equal(f.data.settings.enabled,false);assert.equal(f.data.settings.plan_id,'');assert.equal(f.calls.length,0);
});

test('new business answers are required before reservation and are passed without guessed defaults',async()=>{
  const f=fixture();
  for(const business of [undefined,{}, {...f.req.body.business,businessSince:'2026-12-02'}, {...f.req.body.business,hasCreditCardProcessingHistory:null}, {...f.req.body.business,billingModelDistribution:{oneTimePercentage:60,recurringPercentage:50}}]){
    await assert.rejects(f.service.start({...f.req,body:{...f.req.body,business}}),e=>e.status===400);
  }
  assert.equal(f.data.rows.length,0);assert.equal(f.calls.length,0);
  await f.service.start(f.req);
  assert.deepEqual(f.calls.find(c=>c[0]==='create')[1].business,f.req.body.business);
  assert.equal(f.calls.find(c=>c[0]==='create')[1].business.hasCreditCardProcessingHistory,false);
});

test('requirement failures explain corrections without sending an underwriting submission',async()=>{
  const f=fixture();await f.service.start(f.req);f.mode='signed';
  f.client.validateApplication=async()=>({success:true,readyForUnderwriting:false,issues:['provider echoed secret','NORTH_BOARDING_EDGE_FEE']});
  const result=await f.service.sync(f.req);
  assert.equal(f.calls.filter(c=>c[0]==='submit').length,0);
  assert.equal(f.data.rows[0].last_error_code,'NORTH_BOARDING_EDGE_FEE');
  assert.match(result.application.next_step,/\$9\.95/);
  assert.doesNotMatch(JSON.stringify(result),/provider echoed secret/);
});

test('only a proven unsent final preflight may release the underwriting reservation',async()=>{
  const f=fixture();await f.service.start(f.req);f.mode='signed';const submit=f.client.submitApplication;
  f.client.submitApplication=async()=>{throw Object.assign(Error('safe requirement failure'),{code:'NORTH_BOARDING_EDGE_FEE',submissionNotDispatched:true});};
  await f.service.sync(f.req);
  assert.equal(f.data.rows[0].state,'validation_failed');assert.equal(f.data.rows[0].submit_attempted,false);
  assert.equal(f.calls.filter(c=>c[0]==='submit').length,0);
  f.client.submitApplication=submit;await f.service.sync(f.req);
  assert.equal(f.calls.filter(c=>c[0]==='submit').length,1);
  assert.equal(f.data.rows[0].state,'mid_linked');
  const ambiguous=fixture();await ambiguous.service.start(ambiguous.req);ambiguous.mode='signed';
  ambiguous.client.submitApplication=async()=>{throw Object.assign(Error('response lost'),{code:'NORTH_BOARDING_EDGE_FEE'});};
  await ambiguous.service.sync(ambiguous.req);
  assert.equal(ambiguous.data.rows[0].state,'submit_uncertain');assert.equal(ambiguous.data.rows[0].submit_attempted,true);
});

test('only an unsent North merchant-readiness rejection permits retrying the signing link',async()=>{
  const f=fixture(),send=f.client.sendApplication;
  f.client.sendApplication=async()=>{throw Object.assign(Error('merchant validation failed'),{code:'NORTH_BOARDING_MERCHANT_NOT_READY',sendNotDispatched:true});};
  const result=await f.service.start(f.req);
  assert.equal(f.data.rows[0].state,'validation_failed');assert.equal(f.data.rows[0].sent_attempted,false);
  assert.match(result.application.next_step,/North’s hosted application/);
  assert.equal(f.calls.filter(c=>c[0]==='send').length,0);
  assert.ok(f.data.audits.some(a=>a.action==='north.boarding.send.preflight_failed'&&a.provider_write_dispatched===false));
  f.client.sendApplication=send;await f.service.sync(f.req);
  assert.equal(f.calls.filter(c=>c[0]==='send').length,1);assert.equal(f.data.rows[0].state,'awaiting_merchant');
  for(const error of [
    {code:'NORTH_BOARDING_MERCHANT_NOT_READY'},
    {code:'NORTH_BOARDING_AUTH',sendNotDispatched:true}
  ]){
    const uncertain=fixture();uncertain.client.sendApplication=async()=>{throw Object.assign(Error('unconfirmed request'),error);};
    await uncertain.service.start(uncertain.req);
    assert.equal(uncertain.data.rows[0].state,'send_uncertain');assert.equal(uncertain.data.rows[0].sent_attempted,true);
  }
});

test('AppSubmit source and unapproved sub-agent block provider submission, keeping fallback intact',async()=>{
  const f=fixture();Object.assign(f.snapshot,{ambassador_id:'a1',appsubmit_source:'424242.2',appsubmit_url:'https://apply.paymentshub.com/?source=424242.2'});
  const status=await f.service.status(f.req);assert.equal(status.can_start,false);assert.equal(status.fallback_url,f.snapshot.appsubmit_url);
  await assert.rejects(f.service.start(f.req),e=>e.code==='NORTH_BOARDING_APPSUBMIT_PENDING');assert.equal(f.calls.length,0);
  f.snapshot.appsubmit_source=null;f.snapshot.north_agent_id='123456';await assert.rejects(f.service.start(f.req),/authorized/);
  assert.equal(f.data.rows.length,0);
});

test('one stable application is reserved before transport and duplicate clicks reuse it',async()=>{
  const f=fixture();const result=await f.service.start(f.req);const row=f.data.rows[0];
  assert.equal(result.merchant_id,f.merchant.id);assert.equal(row.state,'awaiting_merchant');assert.equal(row.consent_by,'owner-user');
  assert.equal(row.auto_submit_authorized,true);assert.match(row.external_key,/^[A-Za-z0-9]{1,50}$/);
  assert.equal(f.calls.filter(c=>c[0]==='create').length,1);assert.equal(f.calls.filter(c=>c[0]==='send').length,1);
  const body=f.calls.find(c=>c[0]==='create')[1];assert.equal(body.externalKey,row.external_key);assert.equal(body.agent,'424242');assert.equal(body.contact.email,'owner@example.com');
  await Promise.all([f.service.start(f.req),f.service.start(f.req)]);assert.equal(f.data.rows.length,1);assert.equal(f.calls.filter(c=>c[0]==='create').length,1);
  assert.equal(result.application.provider_referral_verified,false);assert.equal(result.application.residual_attribution,'pending');assert.equal(f.data.configs.length,0);
});

test('North signature, readiness, validation and merchant auto-submit consent are all required',async()=>{
  const f=fixture();await f.service.start({...f.req,body:{...f.req.body,authorize_auto_submit:false}});f.mode='signed';await f.service.sync(f.req);await f.service.poll();assert.equal(f.calls.filter(c=>c[0]==='submit').length,0);
  const unsigned=fixture();await unsigned.service.start(unsigned.req);await unsigned.service.poll();assert.equal(unsigned.calls.filter(c=>c[0]==='submit').length,0);
  const invalid=fixture();await invalid.service.start(invalid.req);invalid.mode='signed';invalid.errorStage='validation-not-ready';await invalid.service.sync(invalid.req);assert.equal(invalid.calls.filter(c=>c[0]==='submit').length,0);assert.equal(invalid.data.rows[0].state,'validation_failed');
  invalid.errorStage=null;await invalid.service.sync(invalid.req);assert.equal(invalid.calls.filter(c=>c[0]==='validate').length,2);assert.equal(invalid.calls.filter(c=>c[0]==='submit').length,1,'corrected North application can pass a fresh read-only validation');
  const good=fixture();await good.service.start(good.req);good.mode='signed';await good.service.poll();assert.equal(good.calls.filter(c=>c[0]==='submit').length,1);assert.equal(good.data.rows[0].state,'mid_linked');assert.equal(good.data.configs.length,0,'sandbox MID must not touch production merchant configuration');
  await good.service.poll();assert.equal(good.calls.filter(c=>c[0]==='submit').length,1);
});

test('uncertain create/send/submit operations never retry writes or open duplicate applications',async()=>{
  for(const stage of ['create','send','submit']){
    const f=fixture();if(stage==='submit'){await f.service.start(f.req);f.mode='signed';f.errorStage='submit';await f.service.sync(f.req);}else{f.errorStage=stage;await f.service.start(f.req);}
    assert.equal(f.data.rows[0].state,stage+'_uncertain');const before=f.calls.filter(c=>c[0]!=='read').length;
    f.errorStage=null;await f.service.start(f.req);await f.service.sync(f.req);await f.service.poll();
    assert.equal(f.calls.filter(c=>c[0]!=='read').length,before);assert.equal(f.data.rows.length,1);
  }
});

test('wrong application/agent, changed local referral, and unverified MID never establish attribution',async()=>{
  for(const mode of ['wrong-key','wrong-agent']){const f=fixture();f.mode=mode;await f.service.start(f.req);assert.equal(f.data.rows[0].state,'blocked');assert.equal(f.data.rows[0].local_mid_linked,undefined);}
  const f=fixture();await f.service.start(f.req);f.snapshot.ambassador_id='different';f.mode='approved';await assert.rejects(f.service.sync(f.req));assert.equal(f.data.rows[0].state,'blocked');assert.equal(f.data.rows[0].local_mid_linked,undefined);
  const incomplete=fixture();await incomplete.service.start(incomplete.req);incomplete.mode='approved';const read=incomplete.client.getApplication;incomplete.client.getApplication=async key=>({...await read(key),bindingVerified:false});await incomplete.service.sync(incomplete.req);assert.equal(incomplete.data.rows[0].state,'approved');assert.equal(incomplete.data.rows[0].local_mid_linked,undefined);
});

test('verified production MID links locally without enabling payments or generating commissions',async()=>{
  const f=fixture({environment:'production'});await f.service.start(f.req);f.mode='approved';const result=await f.service.sync(f.req);
  assert.equal(result.application.mid,'000123456789');assert.equal(result.application.local_mid_linked,true);assert.equal(result.application.provider_referral_verified,false);
  assert.deepEqual(f.data.configs,[{merchant_id:f.merchant.id,mid:'000123456789',enabled:false,certified:false}]);
  assert.ok(f.data.audits.some(a=>a.action==='north.boarding.mid.linked'&&a.payments_activated===false));
});

test('audit failure rolls back the reservation before a provider call',async()=>{
  const f=fixture();f.failAudit=true;await assert.rejects(f.service.start(f.req));assert.equal(f.calls.length,0);assert.equal(f.data.rows.length,0);
});

test('existing North account prevents creating another merchant application',async()=>{
  const f=fixture();f.data.configs.push({merchant_id:f.merchant.id,mid:'000999'});const status=await f.service.status(f.req);assert.equal(status.can_start,false);assert.match(status.reason,/already has a North account/);await assert.rejects(f.service.start(f.req),/Existing North account/);assert.equal(f.data.rows.length,0);assert.equal(f.calls.length,0);
});

test('pausing boarding during a provider status read blocks the next application write',async()=>{
  const f=fixture();await f.service.start(f.req);f.mode='signed';const read=f.client.getApplication;
  f.client.getApplication=async key=>{const app=await read(key);f.data.settings.enabled=false;return app;};
  await f.service.sync(f.req);assert.equal(f.calls.filter(c=>c[0]==='validate'||c[0]==='submit').length,0);
});

test('real store MID binding refuses conflicting accounts, environment and payment history',async()=>{
  const row={id:'app',environment:'production',merchant_id:'m1'};let existing=null,other=false,attempt=false,updated=[];
  const db={query:async(sql,v)=>{
    if(sql.includes('FROM north_boarding_applications'))return [[]];
    if(sql.startsWith('SELECT * FROM north_merchant_configs'))return [existing?[existing]:[]];
    if(sql.startsWith('SELECT scope_key'))return [other?[{scope_key:'other'}]:[]];
    if(sql.includes('FROM north_payment_attempts'))return [attempt?[{id:'old'}]:[]];
    if(sql.startsWith('INSERT INTO north_merchant_configs')||sql.startsWith('UPDATE north_')){updated.push([sql,v]);return [{}];}
    throw Error('Unexpected SQL '+sql);
  }};
  const store=createNorthBoardingStore(db,{transactional:true});
  other=true;await assert.rejects(store.bindMid(row,'123'));other=false;
  existing={merchant_mid:'456',environment:'production'};await assert.rejects(store.bindMid(row,'123'));
  existing={merchant_mid:null,environment:'sandbox'};await assert.rejects(store.bindMid(row,'123'));
  existing=null;attempt=true;await assert.rejects(store.bindMid(row,'123'));attempt=false;
  existing={merchant_mid:null,environment:'production',enabled:1};await assert.rejects(store.bindMid(row,'123'));
  assert.equal(updated.length,0);existing=null;await store.bindMid(row,'123');
  assert.match(updated[0][0],/FALSE,FALSE/);assert.ok(updated.every(([sql])=>!sql.includes('payout')&&!sql.includes('commission')));
  assert.equal(sameBoardingSnapshot({merchant_id:'m1',appsubmit_source:'424242.1'},{merchant_id:'m1',appsubmit_source:'424242.2'}),false);
  existing={merchant_mid:'123',environment:'production'};await assert.rejects(store.assertNoExistingNorthAccount('m1'));
  existing={merchant_mid:null,enabled:1};await assert.rejects(store.assertNoExistingNorthAccount('m1'));
  existing={merchant_mid:null,onboarding_status:'approved'};await assert.rejects(store.assertNoExistingNorthAccount('m1'));
  existing=null;attempt=true;await assert.rejects(store.assertNoExistingNorthAccount('m1'));attempt=false;await store.assertNoExistingNorthAccount('m1');
});

test('all boarding routes require authentication before invoking service',async()=>{
  let called=0;const service=Object.fromEntries(['status','admin','checkConnection','saveSettings','start','sync'].map(name=>[name,async()=>{called++;return {success:true};}]));
  const router=createNorthBoardingRouter(service);
  for(const endpoint of ['getNorthBoardingStatus','getNorthBoardingAdmin','checkNorthBoardingConnection','saveNorthBoardingSettings','startNorthBoarding','syncNorthBoarding']){
    const item=router.stack.find(layer=>layer.route?.path==='/api/functions/'+endpoint);assert.ok(item);let status=null,body=null,advanced=false;
    const res={status(value){status=value;return this;},json(value){body=value;return this;}};
    await item.route.stack[0].handle({body:{},headers:{}},res,()=>{advanced=true;});
    assert.equal(status,401);assert.ok(body);assert.equal(advanced,false);
  }
  assert.equal(called,0);
  assert.throws(()=>boardingActor({}),e=>e.status===401);
});
