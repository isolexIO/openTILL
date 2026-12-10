import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import {Keypair,Transaction,SystemProgram} from '@solana/web3.js';
import * as transactions from '../../src/lib/snsTransaction.js';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const text=n=>Array.isArray(n)?n.map(text).join(' '):n&&typeof n==='object'?text(n.props?.children):String(n??'');
function find(n,p){if(!n||typeof n!=='object')return null;if(Array.isArray(n)){for(const x of n){const hit=find(x,p);if(hit)return hit;}return null;}return p(n)?n:find(n.props?.children,p);}
const button=(h,label)=>find(h.tree,n=>n.type==='Button'&&text(n).includes(label));
function harness(sns,{authority=false,payer=Keypair.generate()}={}){
 let cursor=0,initial=true,tree;const state=[],effects=[],pending=[],timers=new Map(),module={exports:{}};
 const wallet={publicKey:payer.publicKey,signTransaction:async tx=>{tx.partialSign(payer);return tx;}};
 const react={useId:()=> 'wallet-choice',useState(v){const i=cursor++;if(initial)state[i]=v;return[state[i],x=>state[i]=typeof x==='function'?x(state[i]):x];},useRef(v){const i=cursor++;if(initial)state[i]={current:v};return state[i];},useEffect(fn,deps){const i=cursor++,old=effects[i];if(!old||deps.some((v,n)=>v!==old.deps[n])){old?.cleanup?.();effects[i]={deps};pending.push(()=>effects[i].cleanup=fn());}}};
 const context=vm.createContext({module,exports:module.exports,console,setInterval:fn=>{const id=timers.size+1;timers.set(id,fn);return id;},clearInterval:id=>timers.delete(id),createElement:(type,props,...children)=>({type,props:{...props,children}}),Fragment:'Fragment',require:id=>{
  if(id==='react')return react;
  if(id==='@/api/openTILLClient')return{openTILL:{sns}};
  if(id==='@solana/wallet-adapter-react')return{useWallet:()=>wallet};
  if(id==='@/lib/snsTransaction')return transactions;
  return new Proxy({},{get:(_,key)=>key==='__esModule'?true:key==='default'?id.split('/').at(-1):String(key)});
 }});
 const source=fs.readFileSync(new URL('../../src/components/dealer/SNSSubdomainRegistration.jsx',import.meta.url),'utf8')+'\nexport {Panel,AuthorityPanel};';
 vm.runInContext(transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'createElement',jsxFragment:'Fragment'}).code,context);
 const render=()=>{cursor=0;tree=module.exports[authority?'AuthorityPanel':'Panel']({ownerType:'ambassador',ownerId:'a1'});initial=false;while(pending.length)pending.shift()();return tree;};render();
 return{render,wallet,timers,payer,get tree(){return tree;},unmount(){for(const e of effects)e?.cleanup?.();}};
}
function quote(payer){const key=Keypair.generate(),tx=new Transaction({feePayer:payer.publicKey,recentBlockhash:Keypair.generate().publicKey.toBase58()}).add(SystemProgram.transfer({fromPubkey:key.publicKey,toPubkey:payer.publicKey,lamports:0}));tx.partialSign(key);return{transaction:tx.serialize({requireAllSignatures:false}).toString('base64'),quote:{network_fee_lamports:10000,rent_lamports:0,total_lamports:10000,platform_fee_lamports:0}};}
test('initial status renders without losing response to wallet effect; setup blocks registration',async()=>{
 const h=harness(async()=>({automation:{ready:false,reason:'Owner authorization needed'},registration:null}));await flush();h.render();
 assert.match(text(h.tree),/Owner authorization needed/);assert.equal(button(h,'Review registration fees').props.disabled,true);h.unmount();
});
test('existing request uses original wallet and does not require another root approval',async()=>{
 const payer=Keypair.generate(),h=harness(async()=>({automation:{ready:true},registration:{status:'requested',domain:'payments.opentill.sns',wallet:payer.publicKey.toBase58()}}),{payer});await flush();h.render();
 assert.equal(button(h,'Review registration fees').props.disabled,false);assert.doesNotMatch(text(h.tree),/Awaiting parent approval/);
 h.wallet.publicKey=Keypair.generate().publicKey;h.render();assert.equal(button(h,'Review registration fees').props.disabled,true);h.unmount();
});
test('submit signs only reviewed fees and polls confirmation without displaying active early',async()=>{
 const payer=Keypair.generate(),prepared=quote(payer),calls=[];let status='requested';
 const h=harness(async(action,body)=>{calls.push(action);if(action==='status')return{automation:{ready:true},registration:{status,domain:'payments.opentill.sns',wallet:payer.publicKey.toBase58()}};if(action==='prepare'){status='prepared';return prepared;}if(action==='submit'){assert.ok(Transaction.from(Buffer.from(body.signed_transaction,'base64')).verifySignatures());status='submitted';return{status};}throw Error(action);},{payer});
 await flush();h.render();await button(h,'Review registration fees').props.onClick();h.render();assert.ok(button(h,'Pay fees and register'));
 await button(h,'Pay fees and register').props.onClick();h.render();assert.match(text(h.tree),/Confirming on Solana/);assert.doesNotMatch(text(h.tree),/View name on SNS/);assert.equal(h.timers.size,1);assert.equal(calls.filter(x=>x==='submit').length,1);h.unmount();assert.equal(h.timers.size,0);
});
test('late fee response after wallet switch cannot prompt a different payer',async()=>{
 const payer=Keypair.generate();let resolve;const waiting=new Promise(r=>resolve=r);
 const h=harness(async action=>action==='prepare'?waiting:{automation:{ready:true},registration:{status:'requested',wallet:payer.publicKey.toBase58()}},{payer});await flush();h.render();const action=button(h,'Review registration fees').props.onClick();await flush();h.wallet.publicKey=Keypair.generate().publicKey;h.render();resolve(quote(payer));await action;h.render();assert.equal(button(h,'Pay fees and register'),null);h.unmount();
});
test('parent setup requires exact owner wallet and explicit review before wallet prompt',async()=>{
 const payer=Keypair.generate(),prepared=quote(payer),h=harness(async action=>action==='automation-prepare'?{...prepared,setup:{payment_address:payer.publicKey.toBase58()}}:{automation:{configured:true,ready:false,current_owner:payer.publicKey.toBase58(),authority:Keypair.generate().publicKey.toBase58()}},{authority:true,payer});await flush();h.render();
 await button(h,'Review parent authorization').props.onClick();h.render();assert.equal(button(h,'Authorize in parent wallet').props.disabled,true);assert.match(text(h.tree),/Preserved SOL payment address/);
 find(h.tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();assert.equal(button(h,'Authorize in parent wallet').props.disabled,false);h.unmount();
});

test('an open registration panel notices completed setup and stops readiness polling without a page refresh',async()=>{
 const payer=Keypair.generate();let ready=false,signatures=0;
 const h=harness(async()=>({automation:{ready,reason:'Parent authorization needed'},registration:{status:'requested',domain:'payments.opentill.sns',wallet:payer.publicKey.toBase58()}}),{payer});
 h.wallet.signTransaction=async()=>{signatures++;throw Error('Polling must not request a wallet signature');};
 await flush();h.render();assert.equal(h.timers.size,1);assert.equal(button(h,'Review registration fees').props.disabled,true);
 ready=true;await [...h.timers.values()][0]();h.render();
 assert.doesNotMatch(text(h.tree),/Automatic registration setup is not complete/);assert.equal(button(h,'Review registration fees').props.disabled,false);assert.equal(h.timers.size,0);assert.equal(signatures,0);h.unmount();
});

test('parent confirmation replaces the pending notice only after finalized setup and readiness',async()=>{
 const payer=Keypair.generate(),prepared=quote(payer);let status=null,ready=false;
 const h=harness(async action=>{
  if(action==='automation-status')return {automation:{configured:true,ready,current_owner:payer.publicKey.toBase58(),authority:'dedicated-signer'},setup:status?{status}:null};
  if(action==='automation-prepare'){status='prepared';return {...prepared,setup:{payment_address:payer.publicKey.toBase58()}};}
  if(action==='automation-submit'){status='submitted';return {status};}
  throw Error(action);
 },{authority:true,payer});
 await flush();h.render();await button(h,'Review parent authorization').props.onClick();h.render();
 find(h.tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});h.render();await button(h,'Authorize in parent wallet').props.onClick();h.render();
 assert.match(text(h.tree),/Waiting for finalized Solana confirmation/);assert.equal(h.timers.size,1);
 ready=true;await [...h.timers.values()][0]();h.render();assert.match(text(h.tree),/Waiting for finalized Solana confirmation/);assert.doesNotMatch(text(h.tree),/Automatic registration is enabled/);
 status='active';await [...h.timers.values()][0]();h.render();assert.doesNotMatch(text(h.tree),/Waiting for finalized Solana confirmation/);assert.match(text(h.tree),/Automatic registration is enabled/);assert.equal(h.timers.size,0);h.unmount();
});

test('registered names replace submission notices when automatic confirmation completes',async()=>{
 const payer=Keypair.generate(),prepared=quote(payer);let status='requested';
 const h=harness(async action=>{
  if(action==='status')return {automation:{ready:true},registration:{status,domain:'payments.opentill.sns',wallet:payer.publicKey.toBase58()}};
  if(action==='prepare'){status='prepared';return prepared;}
  if(action==='submit'){status='submitted';return {status};}
  throw Error(action);
 },{payer});
 await flush();h.render();await button(h,'Review registration fees').props.onClick();h.render();await button(h,'Pay fees and register').props.onClick();h.render();
 assert.match(text(h.tree),/Transaction submitted/);status='active';await [...h.timers.values()][0]();h.render();
 assert.doesNotMatch(text(h.tree),/Transaction submitted/);assert.match(text(h.tree),/Your SNS name is registered/);assert.equal(h.timers.size,0);h.unmount();
});
