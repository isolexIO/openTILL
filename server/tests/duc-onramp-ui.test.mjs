import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DUC_MINT} from '../../src/lib/ducPricing.js';
import {onrampReady,ownTopUpWallet,verifiedOnrampWallet,validateTopUpResponse,suggestedTopUpUSD,validTopUpUSD} from '../../src/lib/ducOnramp.js';
const wallet='8RWipAdJDVsK68ZExHRcJU77smhrnxayT5omWjLYhhtj';
const ready={success:true,ready:true,checkout_enabled:true,provider:'moonpay_gateway',network:'solana',mint:DUC_MINT,top_up_only:true,pays_order:false};
const url=new URL('https://buy.moonpay.com/v2/buy');for(const [k,v] of Object.entries({apiKey:'pk_live_test_only',contractAddress:DUC_MINT,networkCode:'solana',walletAddress:wallet,baseCurrencyCode:'usd',baseCurrencyAmount:'5.00',redirectURL:'https://main.opentill.io/SMPFWallet?moonpay_return=1',signature:'test_signature'}))url.searchParams.set(k,v);
const prepared={...ready,environment:'live',wallet_address:wallet,usd_amount:'5.00',url:url.href};

test('Card top-up only appears when all public live readiness flags agree',()=>{
  assert.equal(onrampReady(ready),true);
  for(const change of [{ready:false},{checkout_enabled:false},{mint:'other'},{provider:'unknown'},{network:'ethereum'},{pays_order:true},{top_up_only:false}])assert.equal(onrampReady({...ready,...change}),false);
  assert.equal(onrampReady({configuration:{live_publishable_key_present:true,live_secret_key_present:true}}),false);
});
test('Top-up UI never uses an impersonated/demo or merchant recipient wallet',()=>{
  assert.equal(ownTopUpWallet({wallet_address:wallet}),wallet);
  assert.equal(ownTopUpWallet({merchant_wallet_address:wallet}), '');
  assert.equal(ownTopUpWallet({wallet_address:wallet,is_impersonating:true}), '');
  assert.equal(ownTopUpWallet({wallet_address:wallet,demo_session:true}), '');
  assert.equal(ownTopUpWallet({wallet_address:'0x0123'}), '');
});
test('Provider link must match live DUC, the displayed own wallet and requested USD budget',()=>{
  const expected={walletAddress:wallet,usdAmount:'5.00'};
  assert.equal(validateTopUpResponse(prepared,expected),prepared.url);
  for(const change of [{wallet_address:'someone-else'},{usd_amount:'50.00'},{mint:'other'},{environment:'sandbox'},{pays_order:true}])assert.throws(()=>validateTopUpResponse({...prepared,...change},expected),/changed/);
  for(const url of ['javascript:alert(1)','https://buy.moonpay.com.evil.example/','http://buy.moonpay.com/','https://buy.moonpay.com/unexpected','https://name:secret@buy.moonpay.com/','https://buy.moonpay.com/#fake','https://buy.moonpay.com:444/'])assert.throws(()=>validateTopUpResponse({...prepared,url},expected),/verified/);
  for(const [key,value] of [['walletAddress','wrong'],['contractAddress','wrong'],['networkCode','ethereum'],['baseCurrencyCode','eur'],['baseCurrencyAmount','50'],['apiKey','pk_test_not_live'],['redirectURL','https://example.com/']]){const changed=new URL(prepared.url);changed.searchParams.set(key,value);assert.throws(()=>validateTopUpResponse({...prepared,url:changed.href},expected),/match/);}
  const duplicate=new URL(prepared.url);duplicate.searchParams.append('walletAddress',wallet);assert.throws(()=>validateTopUpResponse({...prepared,url:duplicate.href},expected),/match/);
  assert.equal(suggestedTopUpUSD(5.001),'5.01');assert.equal(suggestedTopUpUSD(0.001),'1.00');assert.equal(suggestedTopUpUSD(100001),'10000.00');
  for(const value of ['0.99','10000.01','1.001','1e2','NaN',''])assert.equal(validTopUpUSD(value),false);for(const value of ['1','1.00','10000.00'])assert.equal(validTopUpUSD(value),true);
});
test('Returning from a top-up refreshes balances without marking any order paid',async()=>{
  const source=fs.readFileSync(new URL('../../src/components/payments/DUCTopUp.jsx',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('  async function refreshBalance()'),source.indexOf('\n  useEffect(()=>{if(!session)'));
  const notices=[],balances=[];let calls=0;
  const context=vm.createContext({setBusy(){},setError(){},refreshCallback:{current:async()=>{calls++;return {ducBalance:500};}},setOwnBalance:v=>balances.push(v),setNotice:v=>notices.push(v)});
  vm.runInContext(code,context);await context.refreshBalance();
  assert.equal(calls,1);assert.deepEqual(balances,[500]);assert.match(notices[0],/does not confirm delivery or pay your order/);
});
import {validateSandboxTopUpResponse} from '../../src/lib/ducOnramp.js';
test('Sandbox SOL link can never be mistaken for the live DUC route',()=>{
  const url=new URL('https://buy-sandbox.moonpay.com/');for(const[k,v]of Object.entries({apiKey:'pk_test_test_only',currencyCode:'sol',walletAddress:wallet,baseCurrencyCode:'usd',baseCurrencyAmount:'25.00',redirectURL:'https://main.opentill.io/SMPFWallet?moonpay_return=1',signature:'test'}))url.searchParams.set(k,v);
  const data={success:true,provider:'moonpay_sandbox',environment:'sandbox',token:'SOL',mint:null,network:'devnet',wallet_address:wallet,usd_amount:'25.00',top_up_only:true,pays_order:false,url:url.href};
  assert.equal(validateSandboxTopUpResponse(data,{walletAddress:wallet,usdAmount:'25.00'}),url.href);
  assert.throws(()=>validateTopUpResponse(data,{walletAddress:wallet,usdAmount:'25.00'}),/changed/);
  assert.throws(()=>validateSandboxTopUpResponse({...data,url:prepared.url},{walletAddress:wallet,usdAmount:'25.00'}),/match/);
});
test('Preparing a hosted top-up only displays a reviewed link and discards responses after wallet changes',async()=>{
  const source=fs.readFileSync(new URL('../../src/components/payments/DUCTopUp.jsx',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('  async function prepare()'),source.indexOf('\n  if(!ready'));
  async function prepare(stale,mismatch=false){const sessions=[],inputRef={current:{walletAddress:wallet,usdAmount:'5.00',verifiedWallet:mismatch?'wrong':wallet}};
    const context=vm.createContext({inputRef,ready:true,walletAddress:wallet,verifiedWallet:mismatch?'wrong':wallet,usdAmount:'5.00',setBusy(){},setError(){},setSession:s=>sessions.push(s),validateTopUpResponse,validTopUpUSD,openTILL:{functions:{invoke:async(name,args)=>{assert.equal(name,'prepareDUCOnramp');assert.deepEqual(JSON.parse(JSON.stringify(args)),{usd_amount:'5.00'});if(stale)inputRef.current.walletAddress='changed';return {data:prepared};}}}});
    vm.runInContext(code,context);await context.prepare();return sessions;
  }
  const ready=await prepare(false);assert.equal(ready.at(-1).url,prepared.url);assert.equal(ready.at(-1).walletAddress,wallet);
  assert.deepEqual(await prepare(true),[null]);assert.deepEqual(await prepare(false,true),[null]);
});

test('Top-up destination requires explicit server ownership proof for Solana DUC',()=>{
  const verified={success:true,ownership_verified:true,network:'solana',mint:DUC_MINT,wallet_address:wallet};
  assert.equal(verifiedOnrampWallet(verified),wallet);
  for(const change of [{success:false},{ownership_verified:false},{ownership_verified:undefined},{network:'devnet'},{mint:'other'},{wallet_address:'0x123'}])assert.throws(()=>verifiedOnrampWallet({...verified,...change}),/verify/);
});
