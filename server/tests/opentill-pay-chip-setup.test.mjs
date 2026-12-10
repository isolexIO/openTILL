import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';

const jsx=transformSync(readFileSync(new URL('../../src/components/merchant/OpenTILLPayChipSetup.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs'}).code;
const owner={id:'owner',role:'merchant_owner',merchant_id:'merchant-one'};
const chip={id:'pay-chip',feature_flags:['stripe_payments'],billing_type:'RECURRING'};
const react={createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),Fragment:'fragment'};
function render({user=owner,enabled=true,loading=false,props={}}={}){
 let signInCalls=0;
 const modules={
  '@/hooks/usePaymentGateways':{__esModule:true,default:()=>({enabled:id=>enabled===true&&id==='stripe'})},
  '@/lib/AuthContext':{useAuth:()=>({user,isLoadingAuth:loading,navigateToLogin:()=>{signInCalls++;}})},
 };
 const module={exports:{}};
 vm.runInNewContext(jsx,{module,exports:module.exports,React:react,require:name=>{assert.ok(modules[name],'Unexpected module access: '+name);return modules[name];}});
 return {tree:module.exports.default({chip,...props}),signInCalls:()=>signInCalls};
}
const nodes=tree=>!tree||typeof tree!=='object'?[]:[tree,...(tree.children||[]).flatMap(nodes)];
const text=tree=>(tree?.children||[]).map(child=>typeof child==='object'?text(child):String(child||'')).join(' ');
const links=tree=>nodes(tree).filter(node=>node.type==='a');

test('verified active openTILL PAY Chip offers the existing connected-account setup, never card-ready wording',()=>{
 const {tree,signInCalls}=render({props:{active:true}});
 assert.equal(links(tree).length,1);
 assert.equal(links(tree)[0].props.href,'/OpenTILLPayments?tab=stripe');
 assert.match(text(links(tree)[0]),/Continue openTILL PAY setup/);
 assert.match(text(tree),/finish business verification before accepting card payments/);
 assert.doesNotMatch(text(tree),/payments enabled|ready to accept|Stripe approved/i);
 assert.equal(signInCalls(),0,'Rendering must not start sign-in or provider onboarding');
});

test('pending, expired or not-yet-active Chip may prepare setup without claiming activation',()=>{
 for(const billing_type of ['RECURRING','FREE','INCLUDED']){
  const {tree}=render({props:{chip:{...chip,billing_type},active:false}});
  assert.match(text(links(tree)[0]),/View openTILL PAY setup/);
  assert.match(text(tree),/card payments also require an active Chip and Stripe approval/);
  assert.doesNotMatch(text(tree),/Your openTILL PAY Chip is active/);
 }
});

test('disabled or unchecked gateway and unrelated or builder Chips never expose setup',()=>{
 for(const enabled of [false,null,'true'])assert.equal(render({enabled}).tree,null);
 for(const other of [{name:'openTILL PAY',feature_flags:['chain_link']},{feature_flags:['paypal']},{feature_flags:'stripe_payments'},{...chip,activation_type:'builder_extension'},null])assert.equal(render({props:{chip:other}}).tree,null);
});

test('demo, preview, non-owner and explicitly restricted contexts cannot navigate to live account setup',()=>{
 for(const user of [{...owner,is_impersonating:true},{...owner,demo_session:true},{...owner,status:'inactive'},{...owner,profile:{is_demo:true}},{...owner,profile:JSON.stringify({demo_session_id:'demo'})},{...owner,role:'merchant_admin'},{...owner,role:'staff'}]){
  const {tree}=render({user});assert.equal(links(tree).length,0);assert.match(text(tree),/merchant owner/);
 }
 assert.equal(links(render({props:{canManage:false}}).tree).length,0);
});

test('signed-out visitor signs in only on an explicit click; auth loading does not expose setup',()=>{
 const value=render({user:null});assert.equal(links(value.tree).length,0);assert.equal(value.signInCalls(),0);
 const button=nodes(value.tree).find(node=>node.type==='button');assert.ok(button);button.props.onClick();assert.equal(value.signInCalls(),1);
 const pending=render({user:null,loading:true});assert.equal(links(pending.tree).length,0);assert.equal(nodes(pending.tree).filter(node=>node.type==='button').length,0);
 assert.equal(links(render({user:owner,loading:true}).tree).length,0,'Do not expose setup while stale owner claims are refreshing');
});
