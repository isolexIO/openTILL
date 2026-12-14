import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import jwt from 'jsonwebtoken';
import {mainAuthentication,merchantBinding,merchantRouting,probeGateway} from '../flock-entry.js';
import {signToken} from '../auth.js';
import {FlockRelay} from '../flock-relay.js';

process.env.JWT_SECRET=randomBytes(40).toString('hex');
process.env.NODE_ENV='production';
const merchant={id:'user',role:'merchant_admin',profile:{merchant_id:'shop',is_impersonating:true},status:'active'};
const central='https://main.opentill.io';
const main='main.opentill.io';
function auth(path,host,origin,method='POST',ip='127.0.0.1') {
  const headers={'X-Forwarded-Host':host,Host:'127.0.0.1:3006',Origin:origin};
  const req={method,path,originalUrl:path+'?dealer_id=abc',get:k=>headers[k],socket:{remoteAddress:ip}};
  const res={status(code){this.code=code;return this;},json(){},set(){},redirect(code,url){this.code=code;this.url=url;}};
  mainAuthentication(req,res,()=>{res.code=200;});
  return res;
}
function setup() {
  const state={node:2,home:2};
  const middleware=merchantRouting({},async(_db,_relay,shop)=>{
    assert.equal(shop,'shop');
    if(state.down) throw Error('failure');
    return {home:state.home,node:state.node};
  });
  const guard=async(req)=>{
    const res={status(code){this.code=code;return this;},json(){},set(k,v){this.host=v;}};
    await middleware(req,res,()=>{res.code=200;});
    return res;
  };
  return {state,guard};
}
test('only main accepts login, signup, activation and customer proofs in production',()=>{
  for (const path of ['/api/wallet/challenge','/api/Wallet/Verify/','/api/functions/customerAuth','/api/public/merchants/register','/api/auth/activate']) {
    assert.equal(auth(path,main,central).code,200);
    assert.equal(auth(path,main,undefined).code,200);
    for (const host of ['node1.opentill.io','node20.opentill.io',main+'.invalid','',main+', node2.opentill.io']) {
      assert.equal(auth(path,host,central).code,403);
    }
    assert.equal(auth(path,main,'https://node1.opentill.io').code,403);
    assert.equal(auth(path,main,central,'POST','203.0.113.12').code,403);
  }
});
test('auth navigation keeps referrals, never follows a caller-supplied host, and leaves payments alone',()=>{
  for(const page of ['/Login','/signup','/MerchantOnboarding','/merchantactivate','/CustomerPortal/','/PinLogin']) {
    assert.equal(auth(page,main,undefined,'GET').code,200);
    assert.equal(auth(page,'node1.opentill.io',undefined,'GET').url,central+page+'?dealer_id=abc');
  }
  assert.equal(auth('/api/webhooks/moonpay-commerce','node1.opentill.io').code,200);
});
test('merchant binding uses the trusted account, independent of current node and preview metadata',()=>{
  for (const role of ['merchant_owner','merchant_manager','staff','employee','merchant_admin']) {
    const user={...merchant,role};
    const token=signToken(user,'proof',merchantBinding(user));
    assert.deepEqual(jwt.verify(token,process.env.JWT_SECRET).flock,{merchant:'shop'});
  }
  for(const role of ['super_admin','customer','builder','ambassador'])assert.equal(merchantBinding({...merchant,role}),null);
  assert.equal(merchantBinding({...merchant,profile:{}}),null);
});
test('signed merchant stays scoped through failures and recovery without replay or elevation',async()=>{
  const {guard,state}=setup();
  const req={user:merchant,flockBinding:{merchant:'shop'},body:{node:9},query:{node:9}};
  assert.equal((await guard(req)).host,'node2.opentill.io');
  state.node=3;
  assert.equal((await guard(req)).host,'node3.opentill.io');
  state.node=null;
  assert.equal((await guard(req)).host,'main.opentill.io');
  assert.equal(req.flockRoute.node,null);
  state.node=2;
  assert.equal((await guard(req)).host,'node2.opentill.io');
  assert.equal((await guard({...req,user:{...merchant,profile:{merchant_id:'elsewhere'}}})).code,401);
  assert.equal((await guard({user:merchant})).code,401);
  const stale={user:merchant,path:'/wallet/verify'};
  assert.equal((await guard(stale)).code,200);
  assert.equal(stale.user,null);
  state.down=true;
  assert.equal((await guard(req)).code,503);
  assert.equal((await guard({user:merchant,merchantPreview:true})).code,200);
});
test('node must respond over its HTTPS origin before earning service coverage',async()=>{
  const request=async(url,init)=>{
    assert.equal(url,'https://node2.opentill.io/api/flock/health');
    assert.equal(init.redirect,'error');
    return {ok:true,json:async()=>({node:2})};
  };
  await probeGateway(2,request);
  await assert.rejects(probeGateway(1,request));
  await assert.rejects(probeGateway(2,async()=>({ok:true,json:async()=>({node:3})})));
  const relay=new FlockRelay(async()=>{throw Error('gateway down');});
  await assert.rejects(relay.challenge({id:2},{}),/gateway down/);
});
