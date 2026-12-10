import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import pool from '../db.js';
import walletRouter from '../wallet-auth.js';
import {tokenHash} from '../wallet-invitations.js';
import {createWalletAccount,signupDetails} from '../wallet-signup.js';
import {signupReferrer,recordAttribution,recruitmentPermission} from '../signup-attribution.js';

after(()=>pool.end());
function fixture({terms={allow_sub_ambassadors:1,enabled:0,commission_bps:0,version:4},parentPatch={},ownerPatch={},ancestors=[]}={}){
 const parent={id:'parent-a',entity_name:'Ambassador',record_json:{id:'untrusted-json-id',user_id:'parent-user',status:'active',slug:'parent-team',referral_code:'JOINPARENT',...parentPatch}};
 const other={id:'parent-b',entity_name:'Ambassador',record_json:{user_id:'other-user',status:'active',referral_code:'JOINOTHER'}};
 const state={terms,parent,owner:{id:'parent-user',role:'ambassador',status:'active',profile:{ambassador_id:parent.id},...ownerPatch},attributions:[],entities:[],users:[],wallets:[],queries:[],ancestors,conversions:0};
 const db={query:async(sql,args=[])=>{
  state.queries.push({sql,args});
  if(sql==='SELECT id,record_json FROM entity_records WHERE entity_name=\'Ambassador\'')return [[state.parent,other]];
  if(sql.startsWith('SELECT entity_name,id,record_json'))return [[state.parent,other].filter(r=>r.record_json.referral_code.toLowerCase()===args[0].toLowerCase())];
  if(sql.includes('FROM ambassador_network_terms'))return [state.terms?[{ambassador_id:state.parent.id,...state.terms}]:[]];
  if(sql.startsWith('SELECT id,record_json')&&sql.includes('FOR UPDATE'))return [args[0]===state.parent.id?[state.parent]:[]];
  if(sql==='SELECT id,role,status,profile FROM users WHERE id=?')return [args[0]===state.owner.id?[state.owner]:[]];
  if(sql.startsWith('SELECT account_id,referrer_type,referrer_id'))return [state.ancestors.filter(r=>r.account_id===args[0])];
  if(sql.startsWith('SELECT user_id,account_type,account_id'))return [state.attributions.filter(r=>r.user_id===args[0]||(r.account_type===args[1]&&r.account_id===args[2]))];
  if(sql.startsWith('SELECT user_id FROM user_wallets')||sql.startsWith('SELECT id FROM users WHERE email'))return [[]];
  if(sql.startsWith('INSERT INTO signup_referrals')){state.attributions.push(Object.fromEntries(['user_id','account_type','account_id','referrer_type','referrer_id'].map((k,i)=>[k,args[i]])));return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO users')){state.users.push({id:args[0],email:args[2],role:args[4],profile:JSON.parse(args[6])});return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO entity_records')){state.entities.push({...JSON.parse(args[2]),entity:args[0]});return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO user_wallets')){state.wallets.push(args);return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE entity_records')){state.conversions++;return [{affectedRows:1}];}
  throw Error('Unexpected fixture query: '+sql);
 }};
 return {db,state};
}
const registration={role:'ambassador',name:'Sub Ambassador',email:'sub@example.invalid',company:'Sub Team',dealer_id:'parent-team',referral_code:'JOINPARENT'};

test('sub-ambassador signup saves one canonical immutable parent and agreed terms version',async()=>{
 const {db,state}=fixture();
 const user=await createWalletAccount(db,{...registration,parent_ambassador_id:'attacker',referral_commission_percent:100,allow_sub_ambassadors:true},'new-wallet');
 const child=state.entities[0];
 assert.equal(child.parent_ambassador_id,'parent-a');assert.equal(child.referred_by_ambassador_id,'parent-a');assert.equal(child.sub_ambassador_terms_version,4);
 assert.equal(child.status,'active');assert.equal(child.allow_sub_ambassadors,undefined);assert.equal(child.referral_commission_percent,undefined);
 assert.deepEqual(state.attributions,[{user_id:user.id,account_type:'ambassador',account_id:child.id,referrer_type:'Ambassador',referrer_id:'parent-a'}]);
 const termsLock=state.queries.findIndex(q=>q.sql.includes('ambassador_network_terms')&&q.sql.includes('FOR UPDATE'));
 const parentLock=state.queries.findIndex(q=>q.sql.includes("entity_name='Ambassador' AND id=? FOR UPDATE"));
 assert.ok(termsLock<parentLock);
});
test('recruiting permission is independent of paid commission terms, and disabled/missing permissions fail closed before writes',async()=>{
 for(const terms of [null,{allow_sub_ambassadors:0,enabled:1,commission_bps:5000}]){
  const {db,state}=fixture({terms});
  await assert.rejects(createWalletAccount(db,registration,'new-wallet'),e=>e.status===409&&e.code==='SUB_AMBASSADORS_DISABLED');
  assert.equal(state.attributions.length+state.entities.length+state.users.length+state.wallets.length,0);
 }
 const {db}=fixture({terms:{allow_sub_ambassadors:1,enabled:0,commission_bps:0}});
 assert.equal((await recruitmentPermission(db,{id:'parent-a',status:'active'})).can_recruit_sub_ambassadors,true);
});
test('parent or owner suspension and demo profiles cannot recruit',async()=>{
 for(const options of [{parentPatch:{status:'suspended'}},{parentPatch:{is_demo:true}},{ownerPatch:{status:'disabled'}},{ownerPatch:{role:'customer'}},{ownerPatch:{profile:{is_demo:true}}}]){
  const {db,state}=fixture(options);
  await assert.rejects(recordAttribution(db,{type:'Ambassador',id:'parent-a'},'new-user','ambassador','new-child','Child'),e=>e.code==='REFERRER_INACTIVE');
  assert.equal(state.attributions.length,0);
 }
});
test('self, cyclic and ambiguous network ancestry cannot be attached',async()=>{
 for(const identity of [{user:'parent-user',account:'new-child'},{user:'new-user',account:'parent-a'}]){
  const {db}=fixture();await assert.rejects(recordAttribution(db,{type:'Ambassador',id:'parent-a'},identity.user,'ambassador',identity.account,'Child'),e=>e.code==='SELF_REFERRAL');
 }
 for(const ancestors of [
  [{account_id:'parent-a',referrer_type:'Ambassador',referrer_id:'parent-b'},{account_id:'parent-b',referrer_type:'Ambassador',referrer_id:'parent-a'}],
  [{account_id:'parent-a',referrer_type:'Ambassador',referrer_id:'new-child'}],
  [{account_id:'parent-a',referrer_type:'Ambassador',referrer_id:'x'},{account_id:'parent-a',referrer_type:'Ambassador',referrer_id:'y'}],
 ]){
  const {db,state}=fixture({ancestors});await assert.rejects(recordAttribution(db,{type:'Ambassador',id:'parent-a'},'new-user','ambassador','new-child','Child'),e=>['REFERRAL_CYCLE','REFERRAL_CONFLICT'].includes(e.code));assert.equal(state.attributions.length,0);
 }
});
test('original attribution is idempotent and cannot be reassigned even after recruiting is disabled',async()=>{
 const {db,state}=fixture();const ref={type:'Ambassador',id:'parent-a'};
 await recordAttribution(db,ref,'new-user','ambassador','new-child','Child');state.terms.allow_sub_ambassadors=0;
 assert.equal((await recordAttribution(db,ref,'new-user','ambassador','new-child','Child')).created,false);
 await assert.rejects(recordAttribution(db,{type:'Ambassador',id:'parent-b'},'new-user','ambassador','new-child','Child'),e=>e.code==='REFERRAL_CONFLICT');
 await assert.rejects(recordAttribution(db,ref,'another-user','ambassador','new-child','Child'),e=>e.code==='REFERRAL_CONFLICT');
 assert.equal(state.attributions.length,1);
});
test('merchant referral signup still works when sub-ambassador recruitment is disabled',async()=>{
 const {db,state}=fixture({terms:{allow_sub_ambassadors:0}});
 await createWalletAccount(db,{...registration,role:'merchant_owner'},'merchant-wallet');
 assert.equal(state.entities[0].ambassador_id,'parent-a');assert.equal(state.entities[0].dealer_id,'parent-a');assert.equal(state.entities[0].parent_ambassador_id,undefined);
 assert.equal(state.queries.some(q=>q.sql.includes('ambassador_network_terms')),false);
});
test('placeholder values are omitted, malformed values rejected, and conflicting canonical sources rejected',async()=>{
 for(const value of ['undefined',' null ','NaN','[object Object]'])assert.equal(signupDetails({...registration,dealer_id:value,referral_code:''}).dealer_id,undefined);
 for(const value of [{},[],42,false,'x'.repeat(101),'a\nb'])assert.throws(()=>signupDetails({...registration,dealer_id:value}),e=>e.status===400);
 const {db}=fixture();assert.equal((await signupReferrer(db,{dealer_id:'parent-team',referral_code:'JOINPARENT'})).id,'parent-a');
 await assert.rejects(signupReferrer(db,{dealer_id:'parent-a',referral_code:'JOINOTHER'}),e=>e.status===400);
 assert.equal(await signupReferrer(db,{dealer_id:'undefined'}),null);
});
test('denied signed referral signup rolls back the challenge and account writes',async()=>{
 const {db,state}=fixture({terms:{allow_sub_ambassadors:0}}),originalGet=pool.getConnection;
 const key=nacl.sign.keyPair(),address=bs58.encode(key.publicKey),nonce='a'.repeat(64),message=JSON.stringify({registration});
 const challenge={nonce_hash:tokenHash(nonce),wallet_address:address,purpose:'signup',used_at:null,expires_at:Date.now()+300000,message};
 let rollbacks=0,commits=0;
 pool.getConnection=async()=>({beginTransaction:async()=>{},release(){},commit:async()=>{commits++;},rollback:async()=>{challenge.used_at=null;rollbacks++;},query:async(sql,args)=>{
  if(sql.startsWith('SELECT * FROM wallet_challenges'))return [[{...challenge}]];
  if(sql.startsWith('UPDATE wallet_challenges')){challenge.used_at='used';return [{affectedRows:1}];}
  return db.query(sql,args);
 }});
 const app=express();app.use(express.json());app.use('/wallet',walletRouter);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message,code:e.code}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
  const r=await fetch(`http://127.0.0.1:${server.address().port}/wallet/verify`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address,nonce,signature:Array.from(nacl.sign.detached(new TextEncoder().encode(message),key.secretKey))})});
  assert.equal(r.status,409);assert.equal((await r.json()).code,'SUB_AMBASSADORS_DISABLED');assert.equal(challenge.used_at,null);assert.equal(rollbacks,1);assert.equal(commits,0);assert.equal(state.users.length,0);
 }finally{pool.getConnection=originalGet;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
