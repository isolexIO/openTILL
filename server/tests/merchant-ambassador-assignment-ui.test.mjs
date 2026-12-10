import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import {assignmentResponse,assignmentRequest,ambassadorNetworkKeys,mergeMerchantNetworks} from '../../src/lib/merchantAmbassadorAssignment.js';

const context={success:true,assignment:{ambassador_id:'amb-current',dealer_id:'legacy-current',version:4},ambassadors:[{id:'amb-current',name:'Current Ambassador'},{id:'amb-next',legacy_dealer_id:'legacy-next',name:'Next Ambassador'}],locked:false,reason:null};

test('assignment submits the canonical Ambassador ID with the reviewed version, never its legacy Dealer ID',()=>{
  assert.deepEqual(assignmentRequest('merchant-1',context,'amb-next'),{merchant_id:'merchant-1',ambassador_id:'amb-next',version:4});
  assert.throws(()=>assignmentRequest('merchant-1',context,'legacy-next'),/active approved ambassador/);
  assert.throws(()=>assignmentRequest('merchant-1',context,'unknown'),/active approved ambassador/);
});

test('locked, incomplete and malformed assignment contexts cannot create a request',()=>{
  assert.throws(()=>assignmentRequest('merchant-1',{...context,locked:true},'amb-next'));
  assert.throws(()=>assignmentRequest('merchant-1',{...context,assignment:{version:-1}},'amb-next'));
  for(const value of [null,{success:false}, {...context,assignment:{version:'4'}},{...context,ambassadors:[null]}])assert.throws(()=>assignmentResponse(value));
  assert.equal(assignmentResponse(context),context);
});

test('admin network lookup keeps both canonical and legacy merchants without double-counting',()=>{
  assert.deepEqual(ambassadorNetworkKeys({id:'amb-next',legacy_dealer_id:'legacy-next'}),['amb-next','legacy-next']);
  assert.deepEqual(ambassadorNetworkKeys({id:'amb-next',legacy_dealer_id:'amb-next'}),['amb-next']);
  const existing={id:'merchant-1'},newMerchant={id:'merchant-2'};
  assert.deepEqual(mergeMerchantNetworks([[existing],[existing,newMerchant]]),[existing,newMerchant]);
});

const compiled=transformSync(readFileSync(new URL('../../src/components/superadmin/MerchantAmbassadorAssignment.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs'}).code;
function render(state=context,invoke=async()=>({data:{success:true,assignment:{ambassador_id:'amb-next',dealer_id:'amb-next',version:5},changed:true}}),resetNorth=false){
  const values=[state,'amb-next',false,false,'','',resetNorth],changes=[],calls=[];
  let cursor=0;
  const component=name=>Object.assign(()=>null,{componentName:name});
  const react={createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),Fragment:'fragment',useEffect:()=>{},useCallback:fn=>fn,useRef:value=>({current:value}),useState:()=>{const index=cursor++;return [values[index],value=>changes.push([index,value])];}};
  const modules={react,'@/lib/merchantAmbassadorAssignment':{assignmentResponse,assignmentRequest},'@/api/openTILLClient':{openTILL:{functions:{invoke:async(name,payload)=>{calls.push([name,payload]);return invoke(name,payload);}}}}};
  const require=name=>modules[name]||new Proxy({__esModule:true,default:component(name.split('/').at(-1))},{get:(object,key)=>key in object?object[key]:component(key)});
  const module={exports:{}};vm.runInNewContext(compiled,{require,module,exports:module.exports,console});
  return {tree:module.exports.default({merchantId:'merchant-1'}),changes,calls};
}
function nodes(tree){return !tree||typeof tree!=='object'?[]:[tree,...(tree.children||[]).flatMap(nodes)];}
function text(tree){return (tree?.children||[]).map(value=>typeof value==='object'?text(value):String(value||'')).join(' ');}

test('North-locked assignment displays its reason and no reassignment selector',()=>{
  const {tree}=render({...context,locked:true,reason:'North MID attribution requires review.'});
  assert.equal(nodes(tree).filter(node=>node.type==='select').length,0);
  assert.match(text(tree),/North MID attribution requires review/);
  assert.match(text(tree),/Current Ambassador/);
});

test('save action calls only the dedicated workflow and includes the reviewed version',async()=>{
  const view=render();
  const save=nodes(view.tree).find(node=>node.type?.componentName==='Button'&&text(node)==='Save ambassador assignment');
  await save.props.onClick();
  assert.deepEqual(view.calls,[['assignMerchantAmbassador',{merchant_id:'merchant-1',ambassador_id:'amb-next',version:4}]]);
  assert.equal(view.changes.some(([key,value])=>key===5&&String(value).includes('assignment saved')),true);
});

test('a stale assignment error is shown exactly and requires refresh before another write',async()=>{
  const view=render(context,async()=>{throw Object.assign(new Error('Assignment changed. Refresh before saving.'),{status:409});});
  const save=nodes(view.tree).find(node=>node.type?.componentName==='Button'&&text(node)==='Save ambassador assignment');
  await save.props.onClick();
  assert.equal(view.calls.length,1);
  assert.equal(view.changes.some(([key,value])=>key===4&&value==='Assignment changed. Refresh before saving.'),true);
  assert.equal(view.changes.some(([key,value])=>key===0&&value===null),true);
});

test('an unsubmitted North reset requires explicit consent and is never added to an ordinary assignment',()=>{
  const pending={...context,can_reset_unsubmitted_north_request:true};
  for(const consent of [false,undefined,'true'])assert.throws(()=>assignmentRequest('merchant-1',pending,'amb-next',consent),/Confirm restarting/);
  assert.deepEqual(assignmentRequest('merchant-1',pending,'amb-next',true),{merchant_id:'merchant-1',ambassador_id:'amb-next',version:4,reset_unsubmitted_north_request:true});
  assert.equal('reset_unsubmitted_north_request' in assignmentRequest('merchant-1',context,'amb-next',true),false);
  assert.throws(()=>assignmentRequest('merchant-1',{...pending,locked:true},'amb-next',true));
  assert.throws(()=>assignmentResponse({...context,can_reset_unsubmitted_north_request:'true'}));
});

test('North restart warning blocks Save and handler until its checkbox is selected',async()=>{
  const view=render({...context,can_reset_unsubmitted_north_request:true,reason:'Internal request has not been submitted.'});
  assert.match(text(view.tree),/Restart the unsubmitted North setup request for this assignment/);
  assert.match(text(view.tree),/merchant must reopen North setup/);
  const checkbox=nodes(view.tree).find(node=>node.type==='input'&&node.props.type==='checkbox');
  assert.equal(checkbox.props.checked,false);
  const save=nodes(view.tree).find(node=>node.type?.componentName==='Button'&&text(node)==='Save ambassador assignment');
  assert.equal(save.props.disabled,true);
  await save.props.onClick();
  assert.equal(view.calls.length,0);
});

test('confirmed internal restart sends the flag and tells the merchant to reopen North setup',async()=>{
  const view=render({...context,can_reset_unsubmitted_north_request:true},async()=>({data:{success:true,changed:true,assignment:{ambassador_id:'amb-next',dealer_id:'amb-next',version:5},north_setup_reset:true}}),true);
  const save=nodes(view.tree).find(node=>node.type?.componentName==='Button'&&text(node)==='Save ambassador assignment');
  assert.equal(save.props.disabled,false);
  await save.props.onClick();
  assert.deepEqual(view.calls,[['assignMerchantAmbassador',{merchant_id:'merchant-1',ambassador_id:'amb-next',version:4,reset_unsubmitted_north_request:true}]]);
  assert.equal(view.changes.some(([key,value])=>key===5&&String(value).includes('Open Payments to begin setup under the assigned ambassador')),true);
  assert.equal(view.changes.some(([key,value])=>key===6&&value===false),true);
});
