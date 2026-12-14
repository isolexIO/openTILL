import {test} from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import {operatorAccess} from '../flock-operator.js';
import {mainAuthentication} from '../flock-entry.js';
import {requireFlockUser} from '../flock-store.js';
import {mainAuthTarget} from '../../src/lib/canonicalAuth.js';
import {resolvePublicSeo} from '../../shared/public-seo-catalog.mjs';

const origin='https://main.opentill.io';
const refused=status=>e=>e.status===status;

function setup(){
  const kp=nacl.sign.keyPair(),address=bs58.encode(kp.publicKey);
  const state={linked:true,node:true,role:'merchant_owner',status:'active',time:10000,audits:[]};
  const db={async query(sql,params){
    if(sql.includes('FROM user_wallets'))return [state.linked && params[0]===address ? [{user_id:'assigned'}]:[]];
    if(sql.includes('FROM users'))return [[{id:'assigned',role:state.role,status:state.status,profile:{}}]];
    if(sql.includes('FROM flock_nodes'))return [state.node?[{id:2}]:[]];
    if(sql.startsWith('INSERT INTO audit_logs')){state.audits.push(params);return [{}];}
    throw Error('Unexpected query');
  }};
  const access=operatorAccess(db,()=>state.time);
  const req=(body={},extra={})=>({body,ip:'127.0.0.1',is:type=>type==='application/json',
    get:k=>({Origin:origin,Cookie:state.cookie,...extra})[k]});
  const res={
    cookie(name,value,options){
      assert.equal(name,'__Host-openTILL-Flock');
      assert.deepEqual(options,{path:'/',httpOnly:true,secure:true,sameSite:'strict',maxAge:14400000});
      state.cookie=name+'='+value;
    },
    clearCookie(name){assert.equal(name,'__Host-openTILL-Flock');state.cookie='';}
  };
  function proof(){
    const {nonce,message}=access.challenge(req({address}));
    assert.match(message,/openTILL Flock operator sign-in/);
    const signature=Array.from(nacl.sign.detached(new TextEncoder().encode(message),kp.secretKey));
    return {nonce,address,signature};
  }
  const verify=(payload=proof())=>access.verify(req(payload),res);
  return {state,access,req,res,proof,verify};
}

test('auth pages are private, main only and preserve the selected node without sharing any secrets',()=>{
  const alt={origin:'https://node1.opentill.io'};
  const prev=process.env.NODE_ENV;
  process.env.NODE_ENV='production';
  try {
    for(const page of ['FlockLogin','FlockDashboard']){
      const path='/'+page;
      assert.equal(mainAuthTarget(path,alt),origin+path);
      const seo=resolvePublicSeo({pathname:path});
      assert.equal(seo.known,true);
      assert.equal(seo.indexable,false);
      const req={method:'GET',path,originalUrl:path+'?node=2',get:()=> 'node1.opentill.io',socket:{remoteAddress:'127.0.0.1'}};
      const redirected=mainAuthentication(req,{set(){},redirect:(code,url)=>({code,url})},()=>null);
      assert.deepEqual(redirected,{code:302,url:origin+path+'?node=2'});
    }
    const req={method:'POST',path:'/api/flock/operator/verify',get:()=> 'node2.opentill.io',socket:{remoteAddress:'127.0.0.1'}};
    const status=mainAuthentication(req,{set(){},status:code=>({json:()=>code})},()=>200);
    assert.equal(status,403);
  }finally{if(prev==null)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;}
});
test('an assigned operator signs a separate message and receives no platform credential or merchant data',async()=>{
  const {verify,access,state,req}=setup();
  assert.deepEqual(await verify(),{success:true});
  assert.ok(state.cookie);
  assert.equal(state.audits.length,1);
  assert.doesNotMatch(JSON.stringify(state.audits),/cookie|signature|nonce/);
  const actor=await access.actor(req({role:'root_admin',node_id:9,user:{id:'other'}}));
  assert.equal(actor.user.id,'assigned');
  assert.throws(()=>requireFlockUser(actor,true),refused(403));
  await assert.rejects(access.actor(req({action:'code',session_id:'old'})),refused(401));
  const valid=await access.actor(req({action:'code',session_id:actor.operatorSession}));
  assert.equal(valid.user.id,'assigned');
  await assert.rejects(access.actor(req({}, {Authorization:'Bearer ordinary'})),refused(403));
  await assert.rejects(access.actor(req({}, {Origin:'https://node1.opentill.io'})),refused(403));
});
test('replays, expired signatures, incorrect signatures and swapped messages cannot start a session',async()=>{
  const {state,proof,verify}=setup();
  const p=proof();
  await verify(p);
  await assert.rejects(verify(p),refused(401));
  const stale=proof();
  state.time+=300000;
  await assert.rejects(verify(stale),refused(401));
  const wrong=proof();wrong.signature[0]^=1;
  await assert.rejects(verify(wrong),refused(401));
  await assert.rejects(verify({...proof(),nonce:proof().nonce}),refused(401));
});
test('only an eligible non-admin with a linked wallet and existing node can sign in',async()=>{
  for(const update of [{linked:false},{node:false},{role:'super_admin'},{role:'staff'},{status:'disabled'}]){
    const {verify,state}=setup();
    Object.assign(state,update);
    await assert.rejects(verify(),refused(403));
    assert.ok(!state.cookie);
  }
});
test('customer wallet proof is scoped, access is rechecked on use, logout revokes the old cookie',async()=>{
  const {state,verify,access,req,res}=setup();
  state.role='customer';
  await verify();
  requireFlockUser(await access.actor(req()));
  state.linked=false;
  await assert.rejects(access.actor(req()),refused(403));
  state.linked=true;
  await assert.rejects(access.actor(req()),refused(401));
  await verify();
  const old=state.cookie;
  access.logout(req(),res);
  await assert.rejects(access.actor(req({},{Cookie:old})),refused(401));
  await verify();
  state.time+=14400000;
  await assert.rejects(access.actor(req()),refused(401));
});
