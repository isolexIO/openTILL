import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {Keypair} from '@solana/web3.js';
import {getMoonPayRampStatus, getMoonPayRampConfiguration, getMoonPayRampWallet, prepareMoonPayRamp, prepareMoonPayRampSandbox, prepareRampForVerifiedWallet, MOONPAY_RAMPS_USDC_MINT} from '../moonpay-ramps.js';

const env = {
  MOONPAY_PUBLISHABLE_KEY:'pk_live_TestFixtureOnly123', MOONPAY_SECRET_KEY:'sk_live_TestFixtureSecret123',
  MOONPAY_BUY_APPROVED:'true', MOONPAY_SELL_APPROVED:'true', MOONPAY_BUY_ENABLED:'true', MOONPAY_SELL_ENABLED:'true',
  MOONPAY_IP_ENFORCEMENT_APPROVED:'true', MOONPAY_PROXY_IP_VERIFIED:'true',
};
const sandboxEnv = {...env, MOONPAY_SANDBOX_ENABLED:'true', MOONPAY_SANDBOX_PUBLISHABLE_KEY:'pk_test_SandboxFixture123', MOONPAY_SANDBOX_SECRET_KEY:'sk_test_SandboxSecret123'};
const wallet = Keypair.fromSeed(new Uint8Array(32).fill(7)).publicKey.toBase58();
const secondWallet = Keypair.fromSeed(new Uint8Array(32).fill(8)).publicKey.toBase58();
const admin = {user:{id:'user-test', role:'super_admin'}, socket:{remoteAddress:'203.0.113.42'}, body:{direction:'buy', asset:'SOL'}};
const rows = [
  {code:'sol', type:'crypto', metadata:{networkCode:'solana', contractAddress:null}, isSuspended:false, isSellSupported:true, supportsTestMode:true},
  {code:'usdc_sol', type:'crypto', metadata:{networkCode:'solana', contractAddress:MOONPAY_RAMPS_USDC_MINT}, isSuspended:false, isSellSupported:true, supportsTestMode:false},
];
const json = (value, status = 200) => new Response(JSON.stringify(value), {status, headers:{'content-type':'application/json'}});
function fixture({userPatch = {}, proof = true, links = [{wallet_address:wallet}]} = {}) {
  const user = {id:'user-test', status:'active', profile:{smpf_wallet_address:wallet}, ...userPatch};
  const calls = [];
  return {calls, db:{query:async (sql, params) => {
    calls.push(sql);
    assert.ok(sql.startsWith('SELECT '), 'Ramps must never change balances, payments, orders, wallets or accounts');
    if (sql.startsWith('SELECT id,status,profile FROM users')) { assert.deepEqual(params, ['user-test']); return [[user]]; }
    if (sql.endsWith('LIMIT 101')) { assert.deepEqual(params, ['user-test']); return [links]; }
    if (sql.startsWith('SELECT wallet_address FROM user_wallets')) { assert.deepEqual(params, ['user-test', wallet]); return [proof ? [{wallet_address:wallet}] : []]; }
    throw new Error('Unexpected database access');
  }}};
}
function catalog(value = rows, key = env.MOONPAY_PUBLISHABLE_KEY) {
  return async (url, options) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://api.moonpay.com');
    assert.equal(u.pathname, '/v3/currencies');
    assert.equal(u.searchParams.get('apiKey'), key);
    assert.equal(u.searchParams.get('show'), 'enabled');
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    for (const secret of [env.MOONPAY_SECRET_KEY, sandboxEnv.MOONPAY_SANDBOX_SECRET_KEY]) assert.equal(JSON.stringify({url, options}).includes(secret), false);
    return json(value);
  };
}
const withSelection = (direction, asset = 'SOL') => ({...admin, body:{direction, asset}});

test('live Buy and Sell have independent explicit approval/configuration gates', async () => {
  const noFetch = () => { throw new Error('Disabled configuration must not fetch the catalog'); };
  const unavailable = await getMoonPayRampStatus({env:{}, fetchImpl:noFetch});
  for (const asset of unavailable.assets) for (const direction of ['buy','sell']) assert.deepEqual(asset[direction], {ready:false, reason:'partner_credentials_required'});
  for (const [setting, direction, reason] of [
    ['MOONPAY_BUY_APPROVED','buy','buy_approval_required'], ['MOONPAY_SELL_APPROVED','sell','sell_approval_required'],
    ['MOONPAY_BUY_ENABLED','buy','disabled'], ['MOONPAY_SELL_ENABLED','sell','disabled'],
    ['MOONPAY_IP_ENFORCEMENT_APPROVED','buy','ip_enforcement_approval_required'],
    ['MOONPAY_PROXY_IP_VERIFIED','buy','trusted_client_ip_configuration_required'],
  ]) {
    const result = await getMoonPayRampStatus({env:{...env, [setting]:''}, fetchImpl:catalog()});
    for (const asset of result.assets) {
      assert.deepEqual(asset[direction], {ready:false, reason});
      assert.equal(asset[direction === 'buy' ? 'sell' : 'buy'].ready, true);
    }
  }
  const oldGateway = await getMoonPayRampStatus({env:{...env, MOONPAY_BUY_APPROVED:'', MOONPAY_SELL_APPROVED:'', MOONPAY_GATEWAY_APPROVED:'true', MOONPAY_DUC_TOPUP_ENABLED:'true'}, fetchImpl:noFetch});
  assert.equal(oldGateway.assets[0].buy.ready, false); assert.equal(oldGateway.assets[0].sell.ready, false);
});

test('public readiness and admin diagnostics never expose key material, URLs or customer IP', async () => {
  const status = await getMoonPayRampStatus({env, fetchImpl:catalog()});
  assert.equal(status.provider, 'moonpay_ramps'); assert.equal(status.environment, 'live'); assert.equal(status.network, 'solana');
  assert.deepEqual(status.assets.map(a => a.asset), ['SOL','USDC']);
  assert.equal('configuration' in status, false); assert.equal('url' in status, false); assert.equal(status.pays_order, false);
  const result = await getMoonPayRampConfiguration(admin, {env:sandboxEnv, fetchImpl:catalog()});
  assert.ok(Object.values(result.configuration).every(v => typeof v === 'boolean'));
  assert.equal(result.configuration.client_ip_usable, true);
  for (const value of [...Object.values(env).filter(x => x !== 'true'), sandboxEnv.MOONPAY_SANDBOX_SECRET_KEY, sandboxEnv.MOONPAY_SANDBOX_PUBLISHABLE_KEY, '203.0.113.42']) assert.equal(JSON.stringify(result).includes(value), false);
  for (const role of ['customer','merchant_owner','ambassador','dealer','builder','driver','admin']) await assert.rejects(getMoonPayRampConfiguration({...admin,user:{...admin.user,role}}, {env}), {status:403});
  await assert.rejects(getMoonPayRampConfiguration({}, {env}), {status:401});
});

test('all real signed-in roles can use their own verified wallet and prepare both flows', async () => {
  for (const role of ['customer','merchant_owner','merchant_admin','staff','ambassador','dealer','builder','driver','super_admin','root_admin']) {
    const req = {...admin, user:{...admin.user, role}};
    const f = fixture();
    assert.deepEqual(await getMoonPayRampWallet(req, {db:f.db}), {success:true,wallet_address:wallet,ownership_verified:true,network:'solana'});
    for (const direction of ['buy','sell']) {
      const result = await prepareMoonPayRamp({...req,body:{direction,asset:'SOL'}}, {env,db:f.db,fetchImpl:catalog()});
      assert.equal(result.wallet_address, wallet); assert.equal(result.direction, direction); assert.equal(result.pays_order, false);
    }
    assert.ok(f.calls.every(sql => sql.startsWith('SELECT')));
  }
});

test('platform authentication, account status and current-wallet ownership are required', async () => {
  await assert.rejects(prepareMoonPayRamp({body:{direction:'buy',asset:'SOL'}}, {env}), {status:401});
  await assert.rejects(getMoonPayRampWallet({}, {}), {status:401});
  for (const extra of [{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{is_impersonating:true},{demo_session:true},{user:{...admin.user,is_impersonating:true}},{user:{...admin.user,demo_session:true}},{user:{...admin.user,is_demo:true}}]) {
    await assert.rejects(prepareMoonPayRamp({...admin,...extra},{env}), {status:403});
    await assert.rejects(getMoonPayRampWallet({...admin,...extra},{}), {status:403});
  }
  for (const f of [fixture({proof:false}),fixture({userPatch:{profile:{smpf_wallet_address:'invalid'}}})]) await assert.rejects(prepareMoonPayRamp(admin,{env,db:f.db,fetchImpl:catalog()}), {status:409});
  for (const f of [fixture({userPatch:{status:'disabled'}}),fixture({userPatch:{profile:{smpf_wallet_address:wallet,is_demo:true}}})]) await assert.rejects(prepareMoonPayRamp(admin,{env,db:f.db,fetchImpl:catalog()}), {status:403});
  const ambiguous=fixture({userPatch:{profile:{}},links:[{wallet_address:wallet},{wallet_address:secondWallet}]});
  await assert.rejects(getMoonPayRampWallet(admin,{db:ambiguous.db}), {code:'ONRAMP_WALLET_SELECTION_REQUIRED'});
});

test('strict input rejects injected wallet, URL, IP, amount, key, order and unsupported asset before database access', async () => {
  const f = fixture();
  for (const body of [null,[],{}, {direction:'swap',asset:'SOL'}, {direction:'buy',asset:'DUC'}, {direction:'sell',asset:'usdc'},
    ...['wallet','walletAddress','refundWalletAddress','url','redirectURL','apiKey','allowedIpAddress','ip','amount','baseCurrencyAmount','currencyCode','order_id','paid'].map(k => ({direction:'buy',asset:'SOL',[k]:'attacker-value'}))]) {
    await assert.rejects(prepareMoonPayRamp({...admin,body},{env,db:f.db,fetchImpl:catalog()}), {status:400});
  }
  assert.equal(f.calls.length, 0);
});

test('Buy and Sell handoffs bind exact wallet, asset, return and signed parameters without money movement', async () => {
  for (const direction of ['buy','sell']) for (const asset of ['SOL','USDC']) {
    const f=fixture();
    const result=await prepareMoonPayRamp(withSelection(direction,asset),{env,db:f.db,fetchImpl:catalog()});
    assert.equal(result.provider,'moonpay_ramps'); assert.equal(result.network,'solana'); assert.equal(result.environment,'live'); assert.equal(result.pays_order,false);
    const u=new URL(result.url),code=asset==='SOL'?'sol':'usdc_sol';
    assert.equal(u.origin, direction==='buy'?'https://buy.moonpay.com':'https://sell.moonpay.com'); assert.equal(u.pathname,'/');
    assert.equal(u.searchParams.get('apiKey'),env.MOONPAY_PUBLISHABLE_KEY);
    assert.equal(u.searchParams.get('redirectURL'),'https://main.opentill.io/MoonPay?moonpay_return=1');
    assert.equal(u.searchParams.get('showWalletAddressForm'),'true');
    assert.match(u.searchParams.get('externalTransactionId'),/^[a-f0-9-]{36}$/);
    assert.equal(u.searchParams.has('email'),false); assert.equal(u.searchParams.has('baseCurrencyAmount'),false);
    if(direction==='buy') {
      assert.equal(u.searchParams.get('currencyCode'),code); assert.equal(u.searchParams.get('walletAddress'),wallet); assert.equal(u.searchParams.get('baseCurrencyCode'),'usd');
      assert.equal(u.searchParams.get('allowedIpAddress'),createHmac('sha256',env.MOONPAY_SECRET_KEY).update(admin.socket.remoteAddress).digest('base64'));
      assert.equal(u.searchParams.has('refundWalletAddress'),false);
    } else {
      assert.equal(u.searchParams.get('baseCurrencyCode'),code); assert.equal(u.searchParams.get('refundWalletAddress'),wallet); assert.equal(u.searchParams.get('quoteCurrencyCode'),'usd');
      assert.equal(u.searchParams.has('walletAddress'),false); assert.equal(u.searchParams.has('allowedIpAddress'),false); assert.equal(u.searchParams.has('depositWalletAddress'),false);
    }
    const [unsigned,signature]=result.url.split('&signature=');
    assert.equal(decodeURIComponent(signature),createHmac('sha256',env.MOONPAY_SECRET_KEY).update(new URL(unsigned).search).digest('base64'));
    assert.equal(result.url.includes(env.MOONPAY_SECRET_KEY),false);
    assert.ok(f.calls.every(sql=>sql.startsWith('SELECT')));
  }
});

test('Buy enforces verified real client IP, never caller-selected forwarding addresses', async () => {
  const f=fixture();
  const spoofed={...admin,ip:'198.51.100.99',headers:{'x-forwarded-for':'198.51.100.99','true-client-ip':'198.51.100.99'}};
  const result=await prepareMoonPayRamp(spoofed,{env,db:f.db,fetchImpl:catalog()});
  assert.equal(new URL(result.url).searchParams.get('allowedIpAddress'),createHmac('sha256',env.MOONPAY_SECRET_KEY).update(admin.socket.remoteAddress).digest('base64'));
  await assert.rejects(prepareMoonPayRamp({...admin,socket:{remoteAddress:'127.0.0.1'}},{env,db:f.db,fetchImpl:catalog()}),{status:503});
  const proxied={...admin,socket:{remoteAddress:'127.0.0.1'},headers:{'x-forwarded-for':'198.51.100.99, 203.0.113.42'}};
  const proxyResult=await prepareMoonPayRamp(proxied,{env:{...env,MOONPAY_TRUST_LOOPBACK_PROXY:'true'},db:f.db,fetchImpl:catalog()});
  assert.equal(new URL(proxyResult.url).searchParams.get('allowedIpAddress'),new URL(result.url).searchParams.get('allowedIpAddress'));
  // Off-ramp docs do not define allowedIpAddress; it must not inherit Buy's gate.
  assert.equal((await prepareMoonPayRamp({...withSelection('sell'),socket:{}},{env:{...env,MOONPAY_PROXY_IP_VERIFIED:'',MOONPAY_IP_ENFORCEMENT_APPROVED:''},db:f.db,fetchImpl:catalog()})).direction,'sell');
});

test('catalog rejects wrong chain, substituted mint, duplicates, suspension and unsupported Sell', async () => {
  const variants=[[], [rows[0]], [{...rows[1],metadata:{networkCode:'ethereum',contractAddress:MOONPAY_RAMPS_USDC_MINT}}],
    [{...rows[1],metadata:{networkCode:'solana',contractAddress:'wrong-mint'}}], [{...rows[1],type:'fiat'}], [rows[1],rows[1]],
    [{...rows[1],isSuspended:true}], [{...rows[1],isSuspended:undefined}], [{...rows[1],isSellSupported:false}]];
  for(const value of variants) await assert.rejects(prepareMoonPayRamp(withSelection('sell','USDC'),{env,db:fixture().db,fetchImpl:catalog(value)}),{code:'RAMP_ASSET_UNAVAILABLE'});
  for(const value of [[{...rows[0],metadata:{networkCode:'ethereum',contractAddress:null}}],[{...rows[0],metadata:{networkCode:'solana',contractAddress:MOONPAY_RAMPS_USDC_MINT}}]]) await assert.rejects(prepareMoonPayRamp(admin,{env,db:fixture().db,fetchImpl:catalog(value)}),{code:'RAMP_ASSET_UNAVAILABLE'});
  const buyOnly=await getMoonPayRampStatus({env,fetchImpl:catalog(rows.map(r=>({...r,isSellSupported:false})))});
  assert.equal(buyOnly.assets[0].buy.ready,true); assert.equal(buyOnly.assets[0].sell.ready,false);
});

test('provider errors, malformed and oversized catalogs fail closed without disclosing response bodies', async () => {
  const failedFetches=[async()=>{throw Error(env.MOONPAY_SECRET_KEY);},async()=>json({secret:env.MOONPAY_SECRET_KEY},401),async()=>new Response(env.MOONPAY_SECRET_KEY),async()=>json({rows}),async()=>new Response('x'.repeat(2*1024*1024+1)),async()=>new Response('{}',{headers:{'content-length':'99999999'}})];
  for(const fetchImpl of failedFetches) {
    await assert.rejects(prepareMoonPayRamp(admin,{env,db:fixture().db,fetchImpl}),e=>e.status===502&&!e.message.includes(env.MOONPAY_SECRET_KEY));
    const status=await getMoonPayRampStatus({env,fetchImpl}); assert.equal(status.assets[0].buy.ready,false); assert.equal(status.assets[0].buy.reason,'catalog_unavailable');
  }
});

test('handoffs recheck catalog even after status was ready', async () => {
  let calls=0;
  const fetchImpl=async()=>json(++calls===1?rows:rows.map(r=>({...r,isSuspended:true})));
  assert.equal((await getMoonPayRampStatus({env,fetchImpl})).assets[0].buy.ready,true);
  await assert.rejects(prepareMoonPayRamp(admin,{env,db:fixture().db,fetchImpl}),{code:'RAMP_ASSET_UNAVAILABLE'});
  assert.equal(calls,2);
});

test('sandbox is admin-only, SOL-only, test-key-only, capability-checked and cannot enable live', async () => {
  for(const role of ['customer','merchant_owner','dealer','ambassador','builder','driver','admin']) await assert.rejects(prepareMoonPayRampSandbox({...admin,user:{...admin.user,role}},{env:sandboxEnv}),{status:403});
  await assert.rejects(prepareMoonPayRampSandbox({...admin,merchantPreview:true},{env:sandboxEnv}),{status:403});
  await assert.rejects(prepareMoonPayRampSandbox(withSelection('buy','USDC'),{env:sandboxEnv}),{code:'RAMP_SANDBOX_SOL_ONLY'});
  for(const direction of ['buy','sell']) {
    const result=await prepareMoonPayRampSandbox(withSelection(direction),{env:sandboxEnv,db:fixture().db,fetchImpl:catalog(rows,sandboxEnv.MOONPAY_SANDBOX_PUBLISHABLE_KEY)});
    assert.equal(result.network,'devnet');assert.equal(result.environment,'sandbox');assert.equal(result.asset,'SOL');assert.equal(result.pays_order,false);
    const u=new URL(result.url);assert.equal(u.origin,direction==='buy'?'https://buy-sandbox.moonpay.com':'https://sell-sandbox.moonpay.com');
    assert.equal(u.searchParams.get('apiKey'),sandboxEnv.MOONPAY_SANDBOX_PUBLISHABLE_KEY);assert.equal(result.url.includes(env.MOONPAY_PUBLISHABLE_KEY),false);
    const [unsigned,signature]=result.url.split('&signature=');assert.equal(decodeURIComponent(signature),createHmac('sha256',sandboxEnv.MOONPAY_SANDBOX_SECRET_KEY).update(new URL(unsigned).search).digest('base64'));
    await assert.rejects(prepareMoonPayRampSandbox(withSelection(direction),{env:sandboxEnv,db:fixture().db,fetchImpl:catalog(rows.map(r=>({...r,supportsTestMode:false})),sandboxEnv.MOONPAY_SANDBOX_PUBLISHABLE_KEY)}),{code:'RAMP_SANDBOX_ASSET_UNAVAILABLE'});
  }
  for(const patch of [{MOONPAY_SANDBOX_ENABLED:''},{MOONPAY_SANDBOX_PUBLISHABLE_KEY:env.MOONPAY_PUBLISHABLE_KEY},{MOONPAY_SANDBOX_SECRET_KEY:env.MOONPAY_SECRET_KEY}]) await assert.rejects(prepareMoonPayRampSandbox(admin,{env:{...sandboxEnv,...patch}}),{code:'RAMP_SANDBOX_SETUP_REQUIRED'});
  const noLive=await getMoonPayRampStatus({env:{...env,MOONPAY_PUBLISHABLE_KEY:sandboxEnv.MOONPAY_SANDBOX_PUBLISHABLE_KEY,MOONPAY_SECRET_KEY:sandboxEnv.MOONPAY_SANDBOX_SECRET_KEY},fetchImpl:()=>{throw Error('must not fetch');}});
  assert.equal(noLive.assets[0].buy.ready,false);assert.equal(noLive.assets[0].sell.ready,false);
});

test('internal customer-proof bridge preserves input, demo, wallet and provider safeguards', async () => {
  // Caller is responsible for authenticated customer PIN/wallet ownership proof.
  const req={body:{direction:'sell',asset:'SOL'},customer:{id:'customer-test'}};
  const result=await prepareRampForVerifiedWallet(req,wallet,{env,fetchImpl:catalog()});assert.equal(result.wallet_address,wallet);assert.equal(result.direction,'sell');
  for(const extra of [{merchantPreview:true},{merchantContext:{}},{demoSession:true},{user:{is_impersonating:true}},{customer:{is_demo:true}}]) await assert.rejects(prepareRampForVerifiedWallet({...req,...extra},wallet,{env,fetchImpl:catalog()}),{status:403});
  await assert.rejects(prepareRampForVerifiedWallet(req,'invalid',{env,fetchImpl:catalog()}),{code:'RAMP_WALLET_REQUIRED'});
  await assert.rejects(prepareRampForVerifiedWallet({...req,body:{...req.body,url:'https://attacker.example'}},wallet,{env,fetchImpl:catalog()}),{status:400});
  await assert.rejects(prepareRampForVerifiedWallet(req,wallet,{env:{},fetchImpl:catalog()}),{status:503});
});
