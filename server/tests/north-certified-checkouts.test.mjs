import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {publicConfig} from '../north-config.js';
import {registerCheckout,listCheckouts,merchantCipher,checkoutSecret,persistNorthMerchant,rejectDemoProfile} from '../north-certified-checkouts.js';
const secret='only-for-synthetic-testing-'.repeat(3);
function fixture(){
 const id=randomUUID(),key='synthetic-'+randomUUID(),admin={id:'tester',role:'super_admin',status:'active',profile:{}};
 const req={user:admin,ip:'127.0.0.1',body:{checkoutId:id,privateKey:key,version:0,confirmProduction:true,approvalReference:'certification record'}};
 const c={checkoutId:id,profileId:randomUUID(),mid:'M1',privateKey:'',environment:'production',onboardingStatus:'approved',certified:true,approvalReference:'reference',enabled:true};
 const assignment={useCertifiedCheckout:true,checkoutVersion:1,productionProfileConfirmed:true};
 let row=null;const logs=[];
 const db={async query(sql,args){
   if(sql.includes('FROM users'))return [[admin]];
   if(sql.includes('FROM north_certified_checkouts'))return [row?[row]:[]];
   if(sql.startsWith('INSERT INTO north_certified_checkouts')){row={checkout_id:args[0],credential_cipher:args[1],approval_ref:args[2],version:1};return [{}];}
   if(sql.startsWith('UPDATE north_certified_checkouts')){row={...row,credential_cipher:args[0],version:row.version+1};return [{}];}
   if(sql.startsWith('INSERT INTO audit_logs')){logs.push(args);return [{}];}
   throw Error('Unexpected operation');
 }};
 return {c,req,key,db,logs,assignment};
}
test('production checkout is encrypted and requires active direct admin access and approval',async()=>{
 const {db,req,logs,key}=fixture();
 for(const patch of [{actor:{}},{merchantPreview:true},{demoSession:true},{user:{...req.user,role:'admin'}},{user:{...req.user,status:'disabled'}},{user:{...req.user,id:'other'}},{body:{...req.body,confirmProduction:false}}])
  await assert.rejects(registerCheckout(db,{...req,...patch},secret));
 assert.equal(logs.length,0);await registerCheckout(db,req,secret);
 assert.equal(logs.length,1);const view=await listCheckouts(db);assert.equal(view.length,1);
 assert.ok(!JSON.stringify([view,logs]).includes(key));assert.ok(!Object.hasOwn(view[0],'credential_cipher'));
 await assert.rejects(registerCheckout(db,req,secret),/changed/);
});
test('prefixes and other copy mistakes cannot be stored as production credentials',async()=>{
 const {db,req,c,logs}=fixture();
 for(const key of ['abcd1234...','ab12...cd34','synthetic-long…abbreviated','synthetic***hidden','https://main.opentill.io/SuperAdmin',c.checkoutId,'synthetic secret','synthetic-secret\x00']){
   const redacted=e=>e.status===400&&!e.message.includes(key);
   await assert.rejects(registerCheckout(db,{...req,body:{...req.body,privateKey:key}},secret),redacted);
   await assert.rejects(merchantCipher(db,'a',{...c,privateKey:key},null,{},secret),redacted);
 }
 assert.equal(logs.length,0);
 assert.deepEqual(await listCheckouts(db),[]);
});
test('one production checkout can serve two distinct merchant bindings with isolation',async()=>{
 const {c,req,db,key,assignment}=fixture();await registerCheckout(db,req,secret);
 const other={...c,mid:'M2',profileId:randomUUID()};
 const a={scope_key:'a',private_key_cipher:await merchantCipher(db,'a',c,null,assignment,secret)};
 const b={scope_key:'b',private_key_cipher:await merchantCipher(db,'b',other,null,assignment,secret)};
 assert.notEqual(a.private_key_cipher,b.private_key_cipher);assert.ok(!a.private_key_cipher.includes(key));
 assert.equal(publicConfig(a).useCertifiedCheckout,true);assert.ok(!JSON.stringify(publicConfig(a)).includes(a.private_key_cipher));
 assert.equal(await checkoutSecret(db,a,c,secret),key);assert.equal(await checkoutSecret(db,b,other,secret),key);
 for(const patch of [{mid:'M2'},{checkoutId:randomUUID()},{profileId:other.profileId},{environment:'sandbox'}])
   await assert.rejects(checkoutSecret(db,a,{...c,...patch},secret));
 await assert.rejects(checkoutSecret(db,{...a,scope_key:'b'},c,secret));
 await assert.rejects(checkoutSecret(db,b,c,secret));
});
test('rotation requires explicit approval and an up-to-date version',async()=>{
 const {c,req,db,assignment}=fixture();await registerCheckout(db,req,secret);
 const a={scope_key:'a',private_key_cipher:await merchantCipher(db,'a',c,null,assignment,secret)};
 const next={...req,body:{...req.body,version:1,privateKey:'replacement-synthetic-key'}};
 await assert.rejects(registerCheckout(db,next,secret),/Confirm/);
 next.body.confirmRotation=true;await registerCheckout(db,next,secret);
 assert.equal(await checkoutSecret(db,a,c,secret),next.body.privateKey);
 await assert.rejects(merchantCipher(db,'b',c,null,assignment,secret));
});
test('reject sandbox, incomplete, ambiguous and unconfirmed profile bindings',async()=>{
 const {c,req,db,assignment}=fixture();await registerCheckout(db,req,secret);
 for(const patch of [{environment:'sandbox'},{mid:''},{profileId:''},{privateKey:'other'},{certified:false},{onboardingStatus:'in_review'}])
   await assert.rejects(merchantCipher(db,'a',{...c,...patch},null,assignment,secret));
 await assert.rejects(merchantCipher(db,'a',c,null,{...assignment,productionProfileConfirmed:false},secret));
 const prev={scope_key:'a',private_key_cipher:'old',environment:'sandbox',checkout_id:c.checkoutId};
 await assert.rejects(merchantCipher(db,'a',c,prev,{},secret));
 const previous=process.env.NORTH_DEMO_PROFILE_ID;
 try{process.env.NORTH_DEMO_PROFILE_ID=c.profileId;await assert.rejects(rejectDemoProfile(c),/sandbox/);}
 finally{if(previous===undefined)delete process.env.NORTH_DEMO_PROFILE_ID;else process.env.NORTH_DEMO_PROFILE_ID=previous;}
});
test('a live profile can always be paused without another provider call',async()=>{
 const {c,req,db,assignment}=fixture();await registerCheckout(db,req,secret);
 const cipher=await merchantCipher(db,'a',c,null,assignment,secret);
 const row={scope_key:'a',private_key_cipher:cipher,checkout_id:c.checkoutId,profile_id:c.profileId,merchant_mid:c.mid,environment:'production'};
 assert.equal(await merchantCipher({},'a',{...c,enabled:false},row,{useCertifiedCheckout:true},secret),cipher);
});
test('an existing MID or profile collision can only fail, never upsert another account',async()=>{
 const {c}=fixture(),calls=[];
 const db={async query(sql,values){calls.push({sql,values});if(sql.startsWith('INSERT'))throw Object.assign(Error('Duplicate'),{code:'ER_DUP_ENTRY'});return [{affectedRows:0}];}};
 await assert.rejects(persistNorthMerchant(db,'a',c,'fixture',null,'tester'),{code:'ER_DUP_ENTRY'});
 assert.doesNotMatch(calls[0].sql,/ON DUPLICATE/i);
 await assert.rejects(persistNorthMerchant(db,'b',c,'fixture',{version:4},'tester'),/changed/);
 assert.match(calls[1].sql,/WHERE scope_key=\? AND version=\?/);
 assert.deepEqual(calls[1].values.slice(-2),['b',4]);
});
