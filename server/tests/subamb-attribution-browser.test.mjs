import {test} from 'node:test';
import assert from 'node:assert/strict';
import {signupReferral,captureReferral,removeSignupReferral,isReferralSignupError} from '../../src/lib/referralEntry.js';
import {signupWithSelectedWallet} from '../../src/lib/walletSignupFlow.js';
function browser(start){
 const names=['window','location','history','sessionStorage'],previous=new Map(names.map(n=>[n,Object.getOwnPropertyDescriptor(globalThis,n)])),values=new Map();
 const move=url=>{globalThis.window.location=new URL(url,'https://main.opentill.io');globalThis.location=globalThis.window.location;};
 for(const [name,value] of Object.entries({window:{},location:null,history:{state:null,replaceState:(s,t,u)=>move(String(u))},sessionStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}}))Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 move(start);return {move,restore(){for(const [n,d]of previous){if(d)Object.defineProperty(globalThis,n,d);else delete globalThis[n];}}};
}
test('sub-ambassador referral survives navigation; explicit removal clears all aliases and next signature contains no old referrer',async()=>{
 const b=browser('/DealerLanding?dealer_id=parent-a');
 try{
  captureReferral();b.move('/Signup?role=ambassador');captureReferral();
  const form={...signupReferral(),role:'ambassador',name:'New Ambassador',email:'new@example.invalid',company:'Team'};
  assert.equal(form.dealer_id,'parent-a');
  b.move('/Signup?role=ambassador&dealer_id=parent-a&dealer=parent-a&dealerid=parent-a&ref=CODE&referral=CODE&code=CODE&referral_code=CODE#join');
  const independent=removeSignupReferral(form);
  assert.equal(independent.name,form.name);assert.equal(independent.email,form.email);assert.equal(independent.company,form.company);assert.equal(independent.role,'ambassador');
  assert.equal(window.location.search,'?role=ambassador');assert.equal(window.location.hash,'#join');assert.deepEqual(signupReferral(),{});
  captureReferral();assert.deepEqual(signupReferral(),{});
  let signed=0;await signupWithSelectedWallet({walletName:'Jupiter',address:'wallet',signMessage:()=>{},registration:independent,authenticateWallet:async options=>{signed++;assert.equal(options.registration.dealer_id,'');assert.equal(options.registration.referral_code,'');return {success:true};}});assert.equal(signed,1);
 }finally{b.restore();}
});
test('invalid cached referral shapes cannot contaminate a fresh signup',()=>{
 const b=browser('/Signup?role=ambassador');
 try{
  for(const saved of ['null','[]','{"dealer_id":"undefined","referral_code":"null"}','{"dealer_id":{},"role":"super_admin","allow_sub_ambassadors":true}']){sessionStorage.setItem('opentill.signup.referral.v1',saved);assert.deepEqual(signupReferral(),{});}
 }finally{b.restore();}
});
test('referral errors are distinguishable from existing wallet or email conflicts',()=>{
 assert.equal(isReferralSignupError({status:409,data:{code:'SUB_AMBASSADORS_DISABLED'}}),true);
 assert.equal(isReferralSignupError({status:409,message:'The original signup referrer cannot be changed',code:'REFERRAL_CONFLICT'}),true);
 assert.equal(isReferralSignupError({status:400,message:'Referral is invalid, ambiguous or conflicting.'}),true);
 assert.equal(isReferralSignupError({status:409,message:'This wallet is already linked to an openTILL account.',data:{code:'WALLET_ALREADY_REGISTERED'}}),false);
 assert.equal(isReferralSignupError({status:500,message:'referral service unavailable'}),false);
});
