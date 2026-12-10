import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {Keypair} from '@solana/web3.js';
import {authorizeDucOnrampAdmin,checkDucOnrampCatalog,DUC_ONRAMP_MINT,getDucOnrampStatus,prepareDucOnramp,prepareMoonPaySandbox,canonicalOnrampIp,moonPayHmac,signMoonPayUrl,getDucOnrampWallet,resolveOnrampClientIp} from '../duc-onramp.js';
const env={MOONPAY_PUBLISHABLE_KEY:'pk_live_TestFixtureOnly123',MOONPAY_SECRET_KEY:'sk_live_TestFixtureSecret123',MOONPAY_GATEWAY_APPROVED:'true',MOONPAY_IP_ENFORCEMENT_APPROVED:'true',MOONPAY_PROXY_IP_VERIFIED:'true',MOONPAY_DUC_TOPUP_ENABLED:'true'};
const admin={user:{id:'user-test',role:'super_admin'},ip:'203.0.113.42',socket:{remoteAddress:'203.0.113.42'},body:{}};
const token={address:DUC_ONRAMP_MINT,networkCode:'solana',decimals:9,symbol:'DUC'};
const wallet=Keypair.fromSeed(new Uint8Array(32).fill(7)).publicKey.toBase58();
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
function fixture(patch={},proof=true,links=[{wallet_address:wallet}]){
 const user={id:'user-test',status:'active',profile:{smpf_wallet_address:wallet},...patch};const calls=[];const order={id:'order-test',status:'pending',payment_status:'unpaid'};
 const db={query:async(sql,args)=>{calls.push(sql);assert.ok(sql.startsWith('SELECT '),'onramp must never write or settle any order');if(sql.startsWith('SELECT id,status,profile FROM users')){assert.deepEqual(args,['user-test']);return [[user]];}if(sql.endsWith('LIMIT 101')){assert.deepEqual(args,['user-test']);return [links];}if(sql.startsWith('SELECT wallet_address FROM user_wallets')){assert.deepEqual(args,['user-test',wallet]);return [proof?[{wallet_address:wallet}]:[]];}throw Error('Unexpected database access');}};
 return {db,user,calls,order};
}
const catalog=async(value,options)=>{const u=new URL(value);assert.equal(u.origin,'https://api.moonpay.com');assert.equal(u.pathname,'/v1/defi/token');assert.equal(u.searchParams.get('contractAddress'),DUC_ONRAMP_MINT);assert.equal(u.searchParams.get('networkCode'),'solana');assert.equal(options.redirect,'error');assert.ok(!JSON.stringify({value,options}).includes(env.MOONPAY_SECRET_KEY));return json(token);};

test('live readiness requires every explicit gate and never exposes keys',async()=>{
 for(const [key,reason] of [['MOONPAY_PUBLISHABLE_KEY','partner_credentials_required'],['MOONPAY_SECRET_KEY','partner_credentials_required'],['MOONPAY_GATEWAY_APPROVED','gateway_approval_required'],['MOONPAY_IP_ENFORCEMENT_APPROVED','ip_enforcement_approval_required'],['MOONPAY_PROXY_IP_VERIFIED','trusted_client_ip_configuration_required'],['MOONPAY_DUC_TOPUP_ENABLED','disabled']]){
  const result=await getDucOnrampStatus({env:{...env,[key]:''},administrative:true,fetchImpl:()=>{throw Error('must not contact provider');}});assert.equal(result.ready,false);assert.equal(result.checkout_enabled,false);assert.equal(result.reason,reason);assert.equal(result.pays_order,false);assert.ok(!JSON.stringify(result).includes(env.MOONPAY_SECRET_KEY));assert.ok(!JSON.stringify(result).includes(env.MOONPAY_PUBLISHABLE_KEY));
 }
 assert.equal((await getDucOnrampStatus({env:{...env,DUC_MINT_ADDRESS:'other'}})).reason,'mint_configuration_mismatch');
 const ready=await getDucOnrampStatus({env,fetchImpl:catalog});assert.equal(ready.ready,true);assert.equal(ready.checkout_enabled,true);assert.equal(ready.catalog.found,true);assert.equal('configuration' in ready,false);assert.equal('url' in ready,false);
});

test('sandbox keys cannot enable live Gateway and sandbox is explicit admin-only SOL devnet',async()=>{
 const sandboxEnv={...env,MOONPAY_PUBLISHABLE_KEY:'pk_test_FixtureOnly123',MOONPAY_SECRET_KEY:'sk_test_FixtureSecret123',MOONPAY_SANDBOX_PUBLISHABLE_KEY:'pk_test_SandboxFixture123',MOONPAY_SANDBOX_SECRET_KEY:'sk_test_SandboxSecret123',MOONPAY_SANDBOX_ENABLED:'true'};
 assert.equal((await getDucOnrampStatus({env:sandboxEnv})).ready,false);
 const f=fixture(),result=await prepareMoonPaySandbox(admin,{env:sandboxEnv,db:f.db}),url=new URL(result.url);assert.equal(result.environment,'sandbox');assert.equal(result.token,'SOL');assert.equal(result.network,'devnet');assert.equal(result.mint,null);assert.equal(result.pays_order,false);assert.equal(url.origin,'https://buy-sandbox.moonpay.com');assert.equal(url.searchParams.get('currencyCode'),'sol');assert.equal(url.searchParams.has('contractAddress'),false);assert.equal(url.searchParams.get('walletAddress'),wallet);assert.equal(url.searchParams.get('apiKey'),sandboxEnv.MOONPAY_SANDBOX_PUBLISHABLE_KEY);assert.ok(!result.url.includes(env.MOONPAY_PUBLISHABLE_KEY));
 for(const role of ['customer','merchant_owner','admin'])await assert.rejects(prepareMoonPaySandbox({...admin,user:{...admin.user,role}},{env:sandboxEnv,db:f.db}),{status:403});
 await assert.rejects(prepareMoonPaySandbox(admin,{env:{...sandboxEnv,MOONPAY_SANDBOX_ENABLED:''},db:f.db}),{status:503});
});

test('authentication, active account and exact current wallet ownership precede URL creation',async()=>{
 await assert.rejects(prepareDucOnramp({body:{}},{env}),{status:401});
 for(const extra of [{merchantPreview:true},{merchantContext:{}},{demoSession:{}},{user:{...admin.user,is_impersonating:true}},{user:{...admin.user,demo_session:true}}])await assert.rejects(prepareDucOnramp({...admin,...extra},{env}),{status:403});
 for(const f of [fixture({},false),fixture({profile:{smpf_wallet_address:'invalid'}})])await assert.rejects(prepareDucOnramp(admin,{env,db:f.db,fetchImpl:()=>{throw Error('must not contact provider');}}),{status:409});
 for(const f of [fixture({status:'disabled'}),fixture({profile:{smpf_wallet_address:wallet,is_demo:true}})])await assert.rejects(prepareDucOnramp(admin,{env,db:f.db}),{status:403});
 const fallback=fixture({profile:{wallet_address:wallet}});assert.equal((await prepareDucOnramp(admin,{env,db:fallback.db,fetchImpl:catalog})).wallet_address,wallet);
});

test('signed Gateway handoff binds exact DUC, owned wallet, fixed return and current server IP without paying an order',async()=>{
 const f=fixture(),result=await prepareDucOnramp({...admin,body:{usd_amount:'27.50'},headers:{'x-forwarded-for':'198.51.100.9','true-client-ip':'198.51.100.9'}},{env,db:f.db,fetchImpl:catalog});
 assert.equal(result.top_up_only,true);assert.equal(result.pays_order,false);assert.equal(result.usd_amount,'27.50');assert.equal(result.wallet_address,wallet);assert.equal(result.network,'solana');assert.equal(result.mint,DUC_ONRAMP_MINT);assert.ok(!result.url.includes(env.MOONPAY_SECRET_KEY));
 const u=new URL(result.url);assert.equal(u.origin,'https://buy.moonpay.com');assert.equal(u.pathname,'/v2/buy');assert.equal(u.searchParams.get('contractAddress'),DUC_ONRAMP_MINT);assert.equal(u.searchParams.get('networkCode'),'solana');assert.equal(u.searchParams.get('walletAddress'),wallet);assert.equal(u.searchParams.get('baseCurrencyAmount'),'27.50');assert.equal(u.searchParams.get('baseCurrencyCode'),'usd');assert.equal(u.searchParams.get('redirectURL'),'https://main.opentill.io/SMPFWallet?moonpay_return=1');assert.equal(u.searchParams.has('email'),false);assert.equal(u.searchParams.get('allowedIpAddress'),createHmac('sha256',env.MOONPAY_SECRET_KEY).update(admin.ip).digest('base64'));assert.match(u.searchParams.get('externalTransactionId'),/^[a-f0-9-]{36}$/);
 const [unsigned,encodedSignature]=result.url.split('&signature=');assert.equal(decodeURIComponent(encodedSignature),createHmac('sha256',env.MOONPAY_SECRET_KEY).update(new URL(unsigned).search).digest('base64'));assert.equal(f.order.payment_status,'unpaid');assert.equal(f.order.status,'pending');assert.ok(f.calls.every(sql=>sql.startsWith('SELECT')));
});

test('invalid client fields never sign a foreign wallet, URL, token, IP or fabricated paid order',async()=>{
 const f=fixture();for(const body of [{wallet_address:wallet},{redirectURL:'https://attacker.example'},{contractAddress:'other'},{ip:'198.51.100.9'},{paid:true,order_id:'foreign'},[],{usd_amount:'1e3'},{usd_amount:'NaN'},{usd_amount:0},{usd_amount:'10000.01'},{usd_amount:'1.001'}])await assert.rejects(prepareDucOnramp({...admin,body},{env,db:f.db,fetchImpl:()=>{throw Error('must not fetch');}}),{status:400});
});

test('MoonPay signature matches the official documentation test vector',()=>{
 const unsigned='https://buy-sandbox.moonpay.com/?apiKey=pk_test_DocsVector00&currencyCode=eth&walletAddress=0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe';
 assert.equal(moonPayHmac(new URL(unsigned).search,'sk_test_DocsVector00'),'oIJxSghyzll/BLhUFdQZhkxf7DAS8REFaWr/ibO+K8Q=');
 assert.equal(signMoonPayUrl(unsigned,'sk_test_DocsVector00'),unsigned+'&signature=oIJxSghyzll%2FBLhUFdQZhkxf7DAS8REFaWr%2FibO%2BK8Q%3D');
});

test('IP canonicalization handles mapped IPv4 and RFC5952 IPv6 and rejects non-public or ambiguous input',()=>{
 assert.equal(canonicalOnrampIp('::ffff:203.0.113.42'),'203.0.113.42');assert.equal(canonicalOnrampIp('::ffff:cb00:712a'),'203.0.113.42');assert.equal(canonicalOnrampIp('2001:0DB8:0000:0000:0000:0000:0000:0001'),'2001:db8::1');assert.equal(canonicalOnrampIp('[2001:db8::1]:443'),'2001:db8::1');assert.equal(canonicalOnrampIp('203.0.113.42:443'),'203.0.113.42');
 for(const ip of [undefined,'','bad','1.2.3.4, 8.8.8.8','127.0.0.1','10.2.3.4','192.168.1.1','::1','fd00::1','ff02::1','fe80::1%eth0','240.1.1.1'])assert.throws(()=>canonicalOnrampIp(ip),{status:503});
});

test('admin catalog diagnostics are fixed-host exact-token and respect authorization',async()=>{
 assert.throws(()=>authorizeDucOnrampAdmin({}),{status:401});for(const role of ['admin','customer','merchant_owner'])assert.throws(()=>authorizeDucOnrampAdmin({user:{role}}),{status:403});
 for(const value of [{}, {...env,MOONPAY_GATEWAY_APPROVED:''},{...env,DUC_MINT_ADDRESS:'other'}])await assert.rejects(checkDucOnrampCatalog(admin,{env:value,fetchImpl:()=>{throw Error('must not fetch');}}),{status:409});
 const result=await checkDucOnrampCatalog(admin,{env,fetchImpl:catalog});assert.equal(result.catalog.found,true);assert.equal(result.ready,true);assert.equal('url' in result,false);
});

test('missing, malformed, oversized or unauthorized catalog responses fail closed and redact provider text',async()=>{
 const f=fixture();const missing=await checkDucOnrampCatalog(admin,{env,fetchImpl:async()=>json({},404)});assert.equal(missing.ready,false);assert.equal(missing.catalog.found,false);await assert.rejects(prepareDucOnramp(admin,{env,db:f.db,fetchImpl:async()=>json({},404)}),{code:'ONRAMP_TOKEN_UNAVAILABLE'});
 for(const value of [null,{...token,address:'another-token'},{...token,networkCode:'ethereum'},{...token,decimals:'9'}])await assert.rejects(checkDucOnrampCatalog(admin,{env,fetchImpl:async()=>json(value)}),{code:'ONRAMP_TOKEN_MISMATCH'});
 for(const fetchImpl of [async()=>{throw Error(env.MOONPAY_SECRET_KEY);},async()=>json({secret:env.MOONPAY_SECRET_KEY},401),async()=>new Response(env.MOONPAY_SECRET_KEY),async()=>new Response('x'.repeat(33000)),async()=>new Response('{}',{headers:{'content-length':'99999999'}})])await assert.rejects(checkDucOnrampCatalog(admin,{env,fetchImpl}),error=>error.status===502&&!error.message.includes(env.MOONPAY_SECRET_KEY));
});

test('wallet-only signup can use exactly one proven Solana link without a legacy profile field',async()=>{
 const f=fixture({profile:{}}),result=await getDucOnrampWallet(admin,{db:f.db});assert.equal(result.wallet_address,wallet);assert.equal(result.ownership_verified,true);assert.equal(result.mint,DUC_ONRAMP_MINT);assert.equal(result.network,'solana');
 const handoff=await prepareDucOnramp(admin,{env,db:f.db,fetchImpl:catalog});assert.equal(handoff.wallet_address,result.wallet_address);
 const oneSolanaAndOtherChain=fixture({profile:{}},true,[{wallet_address:wallet},{wallet_address:'0x0000000000000000000000000000000000000001'}]);assert.equal((await getDucOnrampWallet(admin,{db:oneSolanaAndOtherChain.db})).wallet_address,wallet);
});

test('wallet resolution rejects ambiguity and never replaces an unproved preferred wallet',async()=>{
 const second=Keypair.fromSeed(new Uint8Array(32).fill(8)).publicKey.toBase58();
 const ambiguous=fixture({profile:{}},true,[{wallet_address:wallet},{wallet_address:second}]);await assert.rejects(getDucOnrampWallet(admin,{db:ambiguous.db}),{status:409,code:'ONRAMP_WALLET_SELECTION_REQUIRED'});
 const none=fixture({profile:{}},true,[]);await assert.rejects(getDucOnrampWallet(admin,{db:none.db}),{status:409,code:'ONRAMP_WALLET_REQUIRED'});
 const unproven=fixture({},false,[{wallet_address:second}]);await assert.rejects(getDucOnrampWallet(admin,{db:unproven.db}),{code:'ONRAMP_WALLET_REQUIRED'});assert.equal(unproven.calls.some(sql=>sql.endsWith('LIMIT 101')),false);
 await assert.rejects(getDucOnrampWallet({...admin,merchantPreview:true},{db:fixture().db}),{status:403});await assert.rejects(getDucOnrampWallet({},{}),{status:401});
});

test('admin client-IP diagnostic is a boolean and does not disclose or trust forwarding headers',async()=>{
 for(const [ip,usable] of [['203.0.113.42',true],['127.0.0.1',false],[undefined,false]]){
  const result=await getDucOnrampStatus({env:{},administrative:true,clientIp:ip});assert.equal(result.configuration.client_ip_usable,usable);assert.equal(result.configuration.client_ip_source,'socket_or_verified_loopback_proxy');if(ip)assert.equal(JSON.stringify(result).includes(ip),false);
 }
});

test('MoonPay uses the actual public socket and ignores every spoofed forwarding header on direct requests',()=>{
 const req={socket:{remoteAddress:'203.0.113.42'},ip:'198.51.100.9',headers:{'x-forwarded-for':'198.51.100.9','x-real-ip':'198.51.100.9','true-client-ip':'198.51.100.9'}};
 assert.equal(resolveOnrampClientIp(req,{env:{}}),'203.0.113.42');assert.equal(resolveOnrampClientIp(req,{env:{MOONPAY_TRUST_LOOPBACK_PROXY:'true'}}),'203.0.113.42');
 assert.throws(()=>resolveOnrampClientIp({ip:'203.0.113.42',headers:req.headers},{env:{}}),{status:503});
});

test('only an explicitly trusted loopback socket can use the rightmost appended forwarding address',()=>{
 const enabled={MOONPAY_TRUST_LOOPBACK_PROXY:'true'};
 for(const remoteAddress of ['127.0.0.1','::1','::ffff:127.0.0.1','::ffff:7f00:1']){
  const req={socket:{remoteAddress},ip:'198.51.100.9',headers:{'x-forwarded-for':'198.51.100.9, 203.0.113.42','true-client-ip':'192.0.2.1'}};
  assert.equal(resolveOnrampClientIp(req,{env:enabled}),'203.0.113.42');
  assert.throws(()=>resolveOnrampClientIp(req,{env:{}}),{status:503});
 }
 for(const forwarded of [undefined,'','203.0.113.42,','203.0.113.42,127.0.0.1','203.0.113.42,not-an-ip',['203.0.113.42'],'x'.repeat(4097)]){
  assert.throws(()=>resolveOnrampClientIp({socket:{remoteAddress:'127.0.0.1'},headers:{'x-forwarded-for':forwarded}},{env:enabled}),{status:503});
 }
 assert.throws(()=>resolveOnrampClientIp({socket:{remoteAddress:'10.0.0.1'},headers:{'x-forwarded-for':'203.0.113.42'}},{env:enabled}),{status:503});
});
