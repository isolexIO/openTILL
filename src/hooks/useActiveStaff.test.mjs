import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

const compiled=transformSync(fs.readFileSync(new URL('./useActiveStaff.js',import.meta.url),'utf8'),{loader:'js',format:'cjs'}).code;
const store=()=>{const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key),values};};
function runtime(local=store(),session=store()){
 const slots=[],timers=new Map(),requests=[];let cursor=0,pending=[],now=Date.now(),timerId=0;
 const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((value,index)=>Object.is(value,b[index]));
 const react={
  useState:initial=>{const index=cursor++;slots[index]??={value:typeof initial==='function'?initial():initial};return [slots[index].value,value=>{slots[index].value=typeof value==='function'?value(slots[index].value):value;}];},
  useRef:initial=>{const index=cursor++;slots[index]??={ref:{current:initial}};return slots[index].ref;},
  useCallback:(callback,deps)=>{const index=cursor++;if(!equal(slots[index]?.deps,deps))slots[index]={callback,deps};return slots[index].callback;},
  useEffect:(effect,deps)=>{const index=cursor++;if(!equal(slots[index]?.deps,deps))pending.push(()=>{slots[index]?.cleanup?.();slots[index]={deps,cleanup:effect()};});},
 };
 const module={exports:{}},context=vm.createContext({module,exports:module.exports,Date:class extends Date{static now(){return now;}},atob:value=>Buffer.from(value,'base64').toString('binary'),localStorage:local,sessionStorage:session,setTimeout:(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),require:name=>{if(name==='react')return react;if(name==='@/api/openTILLClient')return {openTILL:{functions:{invoke:async(name,body)=>{requests.push({name,body});return {data:{success:true}};}}}};throw Error(name);}});
 vm.runInContext(compiled,context);
 function render(station='front',merchant='merchant'){cursor=0;pending=[];const result=module.exports.useActiveStaff(station,merchant);const effects=pending;pending=[];for(const effect of effects)effect();return result;}
 const token=()=>['header',Buffer.from(JSON.stringify({exp:Math.floor(now/1000)+900})).toString('base64url'),'signature'].join('.');
 return {local,session,requests,timers,render,token,unmount:()=>{for(const slot of slots)slot?.cleanup?.();},expire:()=>{now+=900000;for(const value of [...timers.values()])value.fn();}};
}
test('cashier proof stays tab-scoped and locking clears both client authorization and server nonce',()=>{
 const f=runtime();f.render();let value=f.render();const proof=f.token();value.setStaff({id:'cashier'},proof);value=f.render();
 assert.equal(value.staffProof,proof);assert.ok(!JSON.stringify([...f.local.values]).includes(proof));assert.ok(JSON.stringify([...f.session.values]).includes(proof));
 value.lock();value=f.render();assert.equal(value.isLocked,true);assert.equal(value.staffProof,null);assert.equal(f.session.values.size,0);assert.equal(f.requests.at(-1).name,'revokeStripeStaffProof');assert.equal(f.requests.at(-1).body.staff_proof,proof);
});
test('expiry, station changes and refresh cannot silently restore an old cashier authorization',()=>{
 for(const action of ['expire','context','refresh']){
  const f=runtime();f.render();f.render().setStaff({id:'cashier'},f.token());f.render();assert.ok(f.timers.size);
  if(action==='expire'){f.expire();assert.equal(f.render().isLocked,true);}
  if(action==='context'){f.render('back');assert.equal(f.render('back').isLocked,true);}
  if(action==='refresh'){f.unmount();const next=runtime(f.local,f.session);next.render();assert.equal(next.render().isLocked,true);}
  assert.equal(f.session.values.size,0);assert.ok(f.requests.some(request=>request.name==='revokeStripeStaffProof'));
 }
});
