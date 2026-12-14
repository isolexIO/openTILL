import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operatorSession } from '../flock-operator.js';
import { mainAuthentication } from '../flock-entry.js';
import { operatorMembership, requireFlockUser } from '../flock-store.js';
import { mainAuthTarget } from '../../src/lib/canonicalAuth.js';
import { authDestination, loginRedirect } from '../../src/lib/authDestination.js';
import { operatorLoginTarget } from '../../src/lib/flockOperator.js';
import { resolvePublicSeo } from '../../shared/public-seo-catalog.mjs';
import { publicUser } from '../auth.js';

const origin='https://main.opentill.io';
const refused=status=>e=>e.status===status;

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
    const req={method:'POST',path:'/api/functions/getFlockDashboard',get:()=> 'node2.opentill.io',socket:{remoteAddress:'127.0.0.1'}};
    const status=mainAuthentication(req,{set(){},status:code=>({json:()=>code})},()=>200);
    assert.equal(status,403);
  }finally{if(prev==null)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;}
});

function setup(role='merchant_owner') {
  const user={id:'operator',status:'active',role,profile:{}};
  const state={linked:true,assigned:true,bearer:'one'};
  const db={query:async(sql,params)=>{
    if(sql.includes('FROM flock_nodes')) return [state.assigned && params[0]===user.id && params[1]===role ? [{id:2}] : []];
    assert.match(sql,/FROM user_wallets WHERE user_id=\? AND BINARY wallet_address=BINARY \?/);
    return [state.linked && params[0]===user.id && params[1]==='MyWallet' ? [{user_id:user.id}] : []];
  }};
  const req={user,loginWallet:'MyWallet',walletAuth:role==='customer'?'MyWallet':null,body:{},get:()=>state.bearer};
  return {db,state,req};
}

test('the ordinary login and old invitations converge without exposing activation details',()=>{
  const linked={role:'merchant_owner',flock_operator:true};
  const token='a'.repeat(64);
  assert.equal(operatorLoginTarget('#other=/SuperAdmin'),'/Login?flock=1');
  assert.equal(operatorLoginTarget('#invite='+token),'/Login?flock=1#invite='+token);
  assert.equal(mainAuthTarget('/Login?flock=1#invite='+token,{origin:'https://node2.opentill.io'}),origin+'/Login?flock=1#invite='+token);
  assert.equal(loginRedirect(linked,'/Login','?flock=1','#invite='+token),null);
  assert.equal(loginRedirect(linked,'/Login','?flock=1'),'/FlockDashboard');
  assert.equal(loginRedirect({role:'customer'},'/Login','?flock=1'),null);
  assert.equal(authDestination(linked),'/SystemMenu');
  assert.equal(authDestination({role:'customer',flock_operator:true,flock_signup:true}),'/FlockDashboard');
  assert.equal(authDestination({role:'customer',flock_signup:true}),'/CustomerPortal');
  assert.equal(publicUser({profile:{flock_operator:true}}).flock_operator,undefined);
});

test('a signed-in operator needs a current linked wallet and an assigned node for each request',async()=>{
  for(const role of ['customer','merchant_owner','merchant_admin','merchant_manager','ambassador','builder','dealer_admin']){
    const {db,state,req}=setup(role);
    assert.ok(await operatorSession(db,req));
    assert.throws(()=>requireFlockUser(req,true),refused(403));
    for(const loginWallet of ['mywallet',null,undefined]) await assert.rejects(operatorSession(db,{...req,loginWallet}),refused(403));
    state.linked=false;
    await assert.rejects(operatorSession(db,req),refused(403));
    state.linked=true;
    state.assigned=false;
    await assert.rejects(operatorSession(db,req),refused(403));
  }
});

test('profile flags, admins, staff, previews and demo sessions cannot become operators',async()=>{
  for(const role of ['root_admin','super_admin','admin','staff','employee']){
    const {req,db}=setup(role);
    req.user.profile.flock_operator=true;
    assert.equal(await operatorMembership(db,req),false);
    await assert.rejects(operatorSession(db,req),refused(403));
  }
  const {req,db}=setup();
  for(const flag of ['demoSession','merchantPreview','merchantContext','actor']){
    assert.equal(await operatorMembership(db,{...req,[flag]:true}),false);
    await assert.rejects(operatorSession(db,{...req,[flag]:true}),refused(403));
  }
});

test('rotating an enrollment code requires the same wallet session that loaded the dashboard',async()=>{
  const {db,state,req}=setup();
  const marker=await operatorSession(db,req);
  req.body={action:'code'};
  await assert.rejects(operatorSession(db,req),refused(409));
  req.body.session_id=marker;
  assert.equal(await operatorSession(db,req),marker);
  state.bearer='two';
  await assert.rejects(operatorSession(db,req),refused(409));
});
