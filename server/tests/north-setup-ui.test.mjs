// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import {checkoutKeyIssue} from '../../shared/north-checkout-key.mjs';

const read=name=>fs.readFileSync(new URL('../../src/'+name,import.meta.url),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function moduleFor(name,react,invoke,{northEnabled=true}={}){
 const module={exports:{}};
 const createElement=(type,props,...children)=>({type,props:{...props,children}});
 const context=vm.createContext({module,exports:module.exports,createElement,Fragment:'Fragment',Intl,Date,console,require:id=>{
  if(id==='react')return react;
  if(id==='../../../shared/north-checkout-key.mjs')return {checkoutKeyIssue};
  if(id==='@/hooks/usePaymentGateways')return {__esModule:true,default:()=>({enabled:id=>id==='north'&&northEnabled,ready:true,isLoading:false,isError:false})};
  if(id==='@/api/openTILLClient')return {openTILL:{functions:{invoke},auth:{me:async()=>({id:'report-owner',role:'merchant_owner',merchant_id:'merchant-a'}),isMerchantPreview:()=>false}}};
  if(id==='@/components/payment/NorthAttributionConfirmation')return {__esModule:true,default:'NorthAttributionConfirmation',attributionMatches:()=>false};
  return new Proxy({},{get:(_target,key)=>key==='__esModule'?true:String(key)});
 }});
 vm.runInContext(transformSync(read(name),{loader:'jsx',format:'cjs',jsxFactory:'createElement',jsxFragment:'Fragment'}).code,context);
 return module.exports;
}
function harness(name,props,invoke,{inner=false,northEnabled=true}={}){
 let cursor=0,tree,fn,initial=true;const values=[],effects=[],pending=[];
 const react={
  useState(value){const i=cursor++;if(initial)values[i]=value;return [values[i],next=>{values[i]=typeof next==='function'?next(values[i]):next;}];},
  useRef(value){const i=cursor++;if(initial)values[i]={current:value};return values[i];},
  useEffect(effect,deps){const i=cursor++,old=effects[i];if(!old||deps.some((d,n)=>d!==old.deps[n])){old?.cleanup?.();effects[i]={deps};pending.push(()=>{effects[i].cleanup=effect();});}}
 };
 const exports=moduleFor(name,react,invoke,{northEnabled});fn=exports.default;
 const render=()=>{cursor=0;const wrapped=inner?fn(props):null;tree=inner?wrapped.type(wrapped.props):fn(props);initial=false;while(pending.length)pending.shift()();return tree;};
 render();
 return {values,exports,render,get tree(){return tree;},setProps(next){props=next;return render();},unmount(){for(const e of effects)e?.cleanup?.();}};
}
function find(node,predicate){
 if(!node||typeof node!=='object')return null;
 if(Array.isArray(node)){for(const child of node){const match=find(child,predicate);if(match)return match;}return null;}
 if(predicate(node))return node;
 return find(node.props?.children,predicate);
}
const channel='components/payment/NorthChannelSettings.jsx',report='components/payment/NorthPaymentReport.jsx',attribution='components/payment/NorthAttributionConfirmation.jsx';

test('North settings and report component identity changes with merchant scope',()=>{
 for(const name of [channel,report]){
  const exports=moduleFor(name,{},()=>{});
  assert.notEqual(exports.default({merchantId:'merchant-a'}).props.key,exports.default({merchantId:'merchant-b'}).props.key);
 }
});

test('a delayed prior merchant channel response is discarded after switching merchant',async()=>{
 const a=deferred(),calls=[];
 const h=harness(channel,{merchantId:'merchant-a',admin:false},async(name,args)=>{calls.push({name,args});return a.promise;},{inner:true});
 h.unmount();a.resolve({data:{success:true,terminal_device_id:'device-a'}});await flush();
 assert.equal(h.values[0],null);assert.equal(calls.length,1,'No follow-up recurring read is issued for the abandoned merchant');
});

test('the channel wrapper preserves recurring history without loading disabled gateway settings',async()=>{
 const calls=[];
 const h=harness(channel,{merchantId:'merchant-a',admin:false},async(name,args)=>{calls.push({name,args});return {data:{success:true,agreements:[]}};},{inner:true,northEnabled:false});
 await flush();h.render();
 assert.deepEqual(calls.map(c=>c.name),['manageNorthRecurring']);
 assert.equal(calls[0].args.merchant_id,'merchant-a');
 assert.equal(calls[0].args.action,'list');
 assert.equal(find(h.tree,n=>n.type==='fieldset'),null);
 h.unmount();
});

test('North channel save sends only explicit settings for the mounted merchant and suppresses duplicate submissions',async()=>{
 const calls=[],save=deferred();
 const h=harness(channel,{merchantId:'merchant-b',admin:true},async(name,args)=>{
  calls.push({name,args});return name==='saveNorthChannels'?save.promise:{data:{success:true,recurring_approved:true,terminal_approved:true,terminal_device_id:'device-b',approval_reference:'North-confirmation',merchant_id:'untrusted-response-merchant',email_invoices:true}};
 },{inner:true});
 await flush();h.render();
 const button=find(h.tree,n=>n.type==='Button');
 const first=button.props.onClick(),second=button.props.onClick();
 assert.equal(calls.filter(c=>c.name==='saveNorthChannels').length,1);
 assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).args)),{merchant_id:'merchant-b',recurring_approved:true,storage_approved:false,terminal_approved:false,terminal_device_id:'device-b',approval_reference:'North-confirmation'});
 h.unmount();save.resolve({data:{success:true}});await Promise.all([first,second]);
 assert.equal(calls.length,2,'A completed old save must not reload or announce success on the next merchant');
 assert.equal(h.values[2],'');
});

test('channel save reports persisted settings separately from a failed refresh',async()=>{
 let reads=0;
 const h=harness(channel,{merchantId:'merchant-b',admin:true},async name=>{
  if(name==='saveNorthChannels')return {data:{success:true}};
  if(++reads>1)throw new Error('Reload failed');
  return {data:{success:true}};
 },{inner:true});
 await flush();h.render();await find(h.tree,n=>n.type==='Button').props.onClick();
 assert.match(h.values[2],/were saved.*could not be reloaded/);assert.match(h.values[1],/Reload failed/);
});

test('STORAGE approval is separate, revoking recurring clears it, and no terminal activation control is offered',async()=>{
 const h=harness(channel,{merchantId:'merchant-b',admin:true},async()=>({data:{success:true,recurring_approved:true,storage_approved:true,terminal_approved:true,terminal_device_id:'legacy-device',approval_reference:'recorded'}}),{inner:true});
 await flush();h.render();
 const checkboxes=[];function collect(node){if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(collect);return;}if(node.type==='input'&&node.props.type==='checkbox')checkboxes.push(node);collect(node.props?.children);}
 collect(h.tree);assert.equal(checkboxes.length,2,'Only recurring and separately certified STORAGE have activation controls');
 assert.equal(checkboxes[0].props.checked,true);assert.equal(checkboxes[1].props.checked,true);
 checkboxes[0].props.onChange({target:{checked:false}});h.render();
 assert.equal(h.values[0].recurring_approved,false);assert.equal(h.values[0].storage_approved,false);
 const disabledStorage=find(h.tree,n=>n.type==='input'&&n.props.type==='checkbox'&&n.props.disabled===true);assert.ok(disabledStorage);
 h.unmount();
});

test('STORAGE approval cannot be newly selected before the separate Fields checkout is ready',async()=>{
 for(const ready of [undefined,false,true]){
  const h=harness(channel,{merchantId:'merchant-b',admin:true},async()=>({data:{success:true,recurring_approved:true,storage_approved:false,storage_configuration_ready:ready}}),{inner:true});
  await flush();h.render();
  const checkboxes=[];function collect(node){if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(collect);return;}if(node.type==='input'&&node.props.type==='checkbox')checkboxes.push(node);collect(node.props?.children);}
  collect(h.tree);assert.equal(checkboxes[1].props.disabled,ready!==true);
  h.unmount();
 }
});

test('manual report refresh cannot replace a different period with an old response',async()=>{
 const calls=[],initial=deferred(),fresh=deferred();
 const h=harness(report,{merchantId:'merchant-a'},async(name,args)=>{calls.push(args);return calls.length===1?initial.promise:fresh.promise;},{inner:true});
 const period=find(h.tree,n=>n.type==='select');period.props.onChange({target:{value:'90'}});h.render();
 fresh.resolve({data:{success:true,summary:{attempts:0},items:[],label:'current'}});await flush();
 initial.resolve({data:{success:true,summary:{attempts:1},items:[{id:'old'}],label:'stale'}});await flush();
 assert.equal(h.values[2].label,'current');assert.deepEqual(calls.map(c=>c.days),[30,90]);
 h.unmount();
});

const merchant=()=>({id:'merchant-1',status:'active',ambassador_id:'amb-1',config:{version:4,mid:'mid-1',checkoutId:'checkout-1',profileId:'profile-1',has_private_key:true,environment:'production',certified:true,approvalReference:'North-production-approval',onboardingStatus:'approved',enabled:false},north_referral_assignment:{ambassador_id:'amb-1',parent_agent_id:'424242',north_agent_id:'424242',appsubmit_source:'424242.2'}});
test('attribution confirmation submits saved MID and exact assigned referral only after explicit confirmation',async()=>{
 const calls=[];let refreshed=0;
 const h=harness(attribution,{merchant:merchant(),onConfirmed:async()=>{refreshed++;}},async(name,args)=>{calls.push({name,args});return {data:{success:true}};});
 await find(h.tree,n=>n.type==='Button').props.onClick();assert.equal(calls.length,0);
 find(h.tree,n=>n.type==='Input').props.onChange({target:{value:' North ticket 42 '}});
 find(h.tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();
 await find(h.tree,n=>n.type==='Button').props.onClick();
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),{name:'recordNorthMerchantAttribution',args:{merchant_id:'merchant-1',version:4,mid:'mid-1',parent_agent_id:'424242',north_agent_id:'424242',ambassador_id:'amb-1',appsubmit_source:'424242.2',provider_reference:'North ticket 42',confirmed:true}});
 assert.equal(refreshed,1);
});

test('attribution display follows authoritative server binding validation rather than merely finding a saved proof',()=>{
 const exports=moduleFor(attribution,{},()=>{}),m=merchant();
 m.north_referral_assignment.manual_confirmation={merchant_mid:'mid-1',provider_reference:'Old proof'};
 assert.equal(exports.attributionMatches(m),false);
 m.attribution_status={required:true,verified:true,verification_source:'administrator_recorded_north_confirmation',api_verified:false};
 assert.equal(exports.attributionMatches(m),true);
 m.attribution_status.verified=false;assert.equal(exports.attributionMatches(m),false);
 m.attribution_status.verified=true;m.attribution_status.api_verified=true;assert.equal(exports.attributionMatches(m),false);
 m.attribution_status={required:false,verified:true,verification_source:null,api_verified:false};assert.equal(exports.attributionMatches(m),false);
});

test('pending approval or enabled checkout cannot expose the manual attribution recording action',()=>{
 for(const change of [{environment:'sandbox'},{certified:false},{onboardingStatus:'in_review'},{enabled:true},{has_private_key:false},{approvalReference:''}]){
  const m=merchant();Object.assign(m.config,change);
  const h=harness(attribution,{merchant:m,onConfirmed:async()=>{}},async()=>{throw new Error('Must not submit');});
  assert.equal(find(h.tree,n=>n.type==='Button'),null);
 }
});

const manager='components/superadmin/NorthMerchantManager.jsx';
test('production registration stops a copied Key Prefix locally and clears the key after a confirmed save',async()=>{
 const calls=[];
 const h=harness('components/superadmin/NorthCertifiedCheckouts.jsx',{data:{checkouts:[]},reload:async()=>{}},async name=>{calls.push(name);return {data:{success:true}};});
 const field=label=>find(h.tree,n=>n.type==='label'&&n.props.children.includes(label)).props.children[1].props;
 const enter=(label,value)=>{field(label).onChange({target:{value}});h.render();};
 const confirm=()=>{find(h.tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();};
 const save=()=>find(h.tree,n=>n.type==='Button').props;
 enter('Certified checkout ID','00000000-0000-4000-8000-000000000001');
 enter('Certification reference','synthetic approval');
 enter('Production private API key','abcd1234...');confirm();
 assert.equal(save().disabled,true);
 assert.equal(field('Production private API key')['aria-invalid'],true);
 assert.match(find(h.tree,n=>n.props?.id==='north-production-key-help').props.children[0],/Key Prefix/);
 await save().onClick();
 assert.deepEqual(calls,[]);
 enter('Production private API key','synthetic-credential-for-tests');
 assert.equal(save().disabled,true);
 confirm();assert.equal(save().disabled,false);
 await save().onClick();h.render();
 assert.deepEqual(calls,['registerNorthCertifiedCheckout']);
 assert.equal(field('Production private API key').value,'');
});
test('failed initial merchant overview provides a retry action',async()=>{
 let calls=0;
 const h=harness(manager,{},async()=>{calls++;if(calls===1)throw new Error('Temporarily offline');return {data:{success:true,merchants:[]}};});
 await flush();h.render();
 const retry=find(h.tree,n=>n.type==='Button'&&n.props.children.includes('Try again'));
 assert.ok(retry);await retry.props.onClick();h.render();
 assert.equal(calls,2);assert.equal(h.values[4],'');assert.ok(h.values[0]);
});

for(const refreshFails of [false,true])test(`merchant save keeps an accurate result after overview refresh ${refreshFails?'fails':'succeeds'}`,async()=>{
 let reads=0;const calls=[],m=merchant();
 const h=harness(manager,{},async(name,args)=>{
  calls.push({name,args});
  if(name==='saveNorthMerchantConfig')return {data:{success:true}};
  if(++reads>1&&refreshFails)throw new Error('Refresh unavailable');
  return {data:{success:true,merchants:[m]}};
 });
 await flush();h.render();
 find(h.tree,n=>n.type==='select'&&n.props.value==='').props.onChange({target:{value:m.id}});h.render();h.render();
 const keyInput=find(h.tree,n=>n.type==='Input'&&n.props.type==='password');keyInput.props.onChange({target:{value:'test-private-key'}});h.render();
 await find(h.tree,n=>n.type==='Button'&&n.props.children.includes('Save North settings')).props.onClick();
 h.render();h.render();
 assert.equal(calls.find(c=>c.name==='saveNorthMerchantConfig').args.merchant_id,m.id);
 assert.equal(h.values[2].privateKey,'','A successfully saved private key must not linger in the input');
 assert.match(h.values[5],refreshFails?/were saved.*could not be reloaded/:/settings saved/);
 assert.equal(h.values[6],false);
});
