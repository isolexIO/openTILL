import test from 'node:test';
import assert from 'node:assert/strict';
import {cardPointeSetupView,cardPointeAdminView,cardPointeBindingPayload,cardPointeCanCheckGateway,safeCardPointeApplicationUrl} from './cardPointeSetupModel.mjs';

const context={merchantId:'merchant-one',environment:'production'};
const status=()=>({success:true,merchant_id:'merchant-one',environment:'production',can_manage:true,gateway_enabled:true,onboarding:{status:'pending',can_start:true,can_refresh:true,attribution_status:'attached',ambassador:{id:'amb-1',name:'Example ambassador'},merchant_id_last4:'1234'},channels:{online:{ready:false,reason:'Awaiting certification'},terminal:{ready:false},recurring:{ready:false}},terminals:[]});
test('merchant/environment mismatch never yields a usable CardPointe view',()=>{
  for(const change of [{success:false},{merchant_id:'merchant-two'},{environment:'sandbox'},{}]){
    const input=Object.keys(change).length?{...status(),...change}:null;
    assert.throws(()=>cardPointeSetupView(input,context),/different merchant or environment/);
  }
});
test('setup is separate from gateway availability and never grants start or routing permissions',()=>{
  const input=status();input.channels.online.ready=true;input.routing={can_select_online:true,can_select_terminal:true};
  const view=cardPointeSetupView(input,context);
  assert.equal(view.channels[0].label,'Live ready');assert.equal(view.channels[1].ready,false);
  assert.equal(view.onboarding.canStart,false);assert.equal(view.canRouteOnline,false);assert.equal(view.canRouteTerminal,false);
  const paused=cardPointeSetupView({...input,gateway_enabled:false},context);
  assert.ok(paused.channels.every(channel=>channel.ready===false&&channel.label==='Paused'));
});
test('sandbox readiness is explicitly sandbox and refresh needs merchant authority',()=>{
  const input={...status(),environment:'sandbox',can_manage:false};input.channels.online.ready=true;
  const view=cardPointeSetupView(input,{...context,environment:'sandbox'});
  assert.equal(view.channels[0].label,'Sandbox ready');assert.equal(view.onboarding.canRefresh,false);assert.equal(view.canAdminConfigure,false);
});
test('application links require provider verification and an HTTPS provider hostname',()=>{
  const input=status();input.onboarding.url='https://copilot.cardconnect.com/copilot/application/123';
  assert.equal(cardPointeSetupView(input,context).onboarding.url,null);
  input.onboarding.url_verified=true;assert.equal(cardPointeSetupView(input,context).onboarding.url,input.onboarding.url);
  for(const url of ['javascript:alert(1)','http://copilot.cardconnect.com/','https://cardconnect.com.evil.example/','https://user:password@copilot.cardconnect.com/','https://copilot.cardconnect.com:444/','https://elsewhere.example/'])assert.equal(safeCardPointeApplicationUrl(url),null);
});
test('view exposes masked MID only and never copies arbitrary credentials',()=>{
  const input=status();input.password='sensitive';input.api_key='sensitive';input.onboarding.processing_mid='123456789012';input.onboarding.secret='sensitive';
  const view=cardPointeSetupView(input,context),serialized=JSON.stringify(view);
  assert.equal(view.onboarding.midLast4,'1234');assert.ok(!serialized.includes('sensitive'));assert.ok(!serialized.includes('123456789012'));
  input.onboarding.attribution_status='unknown';assert.equal(cardPointeSetupView(input,context).onboarding.attribution,'pending');
});
test('admin environment isolates bindings and configuration presence never implies processing',()=>{
  const input={success:true,environment:'sandbox',can_process:true,configuration:{copilot:{configured:true,secret:'sensitive'},gateway:{configured:true},terminal:{configured:false},sales_code:'AGENCY'},bindings:[{merchant_id:'m1',environment:'sandbox',version:1,processing_mid:'123'}, {merchant_id:'m2',environment:'production',version:2,processing_mid:'456'}]};
  const view=cardPointeAdminView(input,'sandbox');assert.equal(view.canProcess,false);assert.equal(view.bindings.length,1);assert.equal(view.bindings[0].merchant_id,'m1');assert.ok(!JSON.stringify(view).includes('sensitive'));
  assert.equal(view.canSyncBoarding,false);assert.equal(cardPointeAdminView({...input,can_sync_boarding:false},'sandbox').canSyncBoarding,false);
  assert.throws(()=>cardPointeAdminView(input,'production'));
});
test('binding requests preserve optimistic version and omit client attribution or credential fields',()=>{
  const result=cardPointeBindingPayload({merchant_id:'m1',version:7,copilot_merchant_id:' 123456 ',processing_mid:'',sales_code:' AGENT ',terminal_hsn:'',ambassador_id:'evil',api_key:'sensitive'},'sandbox');
  assert.deepEqual(result,{merchant_id:'m1',environment:'sandbox',version:7,copilot_merchant_id:'123456',processing_mid:'',sales_code:'AGENT'});
  assert.throws(()=>cardPointeBindingPayload({...result,version:null},'sandbox'),/Refresh/);
  assert.throws(()=>cardPointeBindingPayload({...result,copilot_merchant_id:''},'sandbox'),/provider-issued/);
  assert.throws(()=>cardPointeBindingPayload({...result,merchant_id:'bad/id'},'sandbox'),/merchant ID/);
  const leading=cardPointeBindingPayload({...result,copilot_merchant_id:'001234',processing_mid:'000001234567890'},'sandbox');
  assert.equal(leading.copilot_merchant_id,'001234');assert.equal(leading.processing_mid,'000001234567890');
  assert.throws(()=>cardPointeBindingPayload({...result,copilot_merchant_id:'1'.repeat(20)},'sandbox'),/numeric account/);
});
test('gateway check uses the merchant-scoped credential flag without a global fallback',()=>{
  const base={success:true,environment:'sandbox',configuration:{gateway:{configured:false}},bindings:[{merchant_id:'m1',environment:'sandbox',version:1,processing_mid:'001234',gateway_configured:true}]};
  const scoped=cardPointeAdminView(base,'sandbox');
  assert.equal(scoped.configuration.find(item=>item.id==='gateway').configured,false);
  assert.equal(scoped.bindings[0].gateway_configured,true);
  assert.equal(cardPointeCanCheckGateway(scoped.bindings[0]),true);
  for(const flag of [false,undefined,'true']){
    const view=cardPointeAdminView({...base,configuration:{gateway:{configured:true}},bindings:[{...base.bindings[0],gateway_configured:flag}]},'sandbox');
    assert.equal(cardPointeCanCheckGateway(view.bindings[0]),false);
  }
  assert.equal(cardPointeCanCheckGateway({...scoped.bindings[0],processing_mid:''}),false);
});
