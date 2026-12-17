import express from 'express';
import {stripeRetirement} from '../stripe-retirement.js';
import walletRouter from '../moonpay-ramps-routes.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Keypair} from '@solana/web3.js';
import nacl from 'tweetnacl';
import {createStripeFunding} from '../stripe-wallet-funding.js';
import {stripeHostedURL,stripeFundingURL} from '../../shared/wallet-funding.js';
import {createCustomerRampProofs} from '../moonpay-customer-proof.js';
import {validateCustomerRampChallenge} from '../../src/lib/moonpayRamps.js';

function fixture(){
  const address=Keypair.generate().publicKey.toBase58();
  const details={lock_wallet_address:true,destination_currencies:['usdc'],destination_currency:'usdc',destination_network:'solana',destination_networks:['solana'],wallet_addresses:{solana:address}};
  const stripe={object:'crypto.onramp_session',transaction_details:details,livemode:true,status:'initialized',client_secret:'never-expose',redirect_url:'https://crypto.link.com?session_hash='+'q'.repeat(85)};
  const account={id:'approved',charges_enabled:true};
  const calls=[];
  const env={STRIPE_SECRET_KEY:'sk_'+'live_'+'fixture'};
  const api=createStripeFunding({env,accountHash:createHash('sha256').update('approved').digest('hex'),fetchImpl:async(url,options)=>{
    calls.push({url,options});
    assert.equal(options.redirect,'error');
    assert.equal(options.headers['Stripe-Account'],undefined);
    return {ok:true,json:async()=>url.endsWith('/account')?account:url.endsWith('?limit=1')?{object:'list',data:[]}:stripe};
  }});
  const req={user:{id:'owner'},body:{wallet_address:address,asset:'USDC',consent:true}};
  const db={query:async(sql,args)=>{
    assert.equal(args[0],'owner');
    if(sql.includes('FROM users'))return [[{id:'owner',status:'active',profile:{smpf_wallet_address:address}}]];
    assert.match(sql,/FROM user_wallets/);assert.equal(args[1],address);
    return [[{wallet_address:address}]];
  }};
  return {api,req,db,calls,env,address,account,stripe,details};
}

test('funding binds only the verified wallet to an exact Stripe asset and never pays an order',async()=>{
  for(const asset of ['USDC','SOL']){
    const f=fixture();f.req.body.asset=asset;
    f.details.destination_currency=asset.toLowerCase();f.details.destination_currencies=[asset.toLowerCase()];
    const result=await f.api.prepare(f.req,f.db);
    assert.equal(result.pays_order,false);assert.equal(result.client_secret,undefined);
    assert.equal(JSON.stringify(result).includes('never-expose'),false);
    const {options,url}=f.calls.at(-1);
    assert.equal(url,'https://api.stripe.com/v1/crypto/onramp_sessions');
    assert.equal(options.body.get('wallet_addresses[solana]'),f.address);
    assert.equal(options.body.get('lock_wallet_address'),'true');
    assert.equal(options.body.get('destination_networks[]'),'solana');
    assert.equal(options.body.get('destination_currencies[]'),asset.toLowerCase());
    assert.equal(options.body.has('source_amount'),false);
    assert.equal(new URL(stripeFundingURL(result,{walletAddress:f.address,asset,direction:'buy'})).hostname,'crypto.link.com');
    assert.throws(()=>stripeFundingURL(result,{walletAddress:'wrong',asset,direction:'buy'}));
  }
});

test('refuses missing consent, wrong platform, changed wallet, preview, impersonation and extra funding fields',async()=>{
  for(const change of [f=>f.req.body.consent=false,f=>f.account.id='other',f=>f.env.STRIPE_ONRAMP_ENABLED='false',
    f=>f.req.body.asset='DUC',f=>f.req.body.wallet_address='other',f=>f.req.user.is_impersonating=true,
    f=>f.req.actor={},f=>f.req.user.is_demo=true,f=>f.req.merchantPreview={},f=>f.req.body.amount=500,
    f=>f.req.user.demo_session=true,f=>f.req.body.return_url='https://example.com']){
    const f=fixture();change(f);
    await assert.rejects(f.api.prepare(f.req,f.db));
    assert.ok(f.calls.every(c=>c.options.method!=='POST'));
  }
});

test('rejects substituted assets, wrong wallet, unexpected links and unlocked sessions',async()=>{
  for(const change of [f=>f.details.lock_wallet_address=false,f=>f.details.wallet_addresses.solana='other',
    f=>f.details.destination_currencies.push('sol'),f=>f.details.destination_networks=['ethereum'],
    f=>f.stripe.livemode=false,f=>f.stripe.status='fulfilled',f=>f.stripe.redirect_url=null]){
    const f=fixture();change(f);await assert.rejects(f.api.prepare(f.req,f.db),/unavailable/);
  }
  for (const raw of ['http://crypto.link.com','https://crypto.link.com.evil.invalid','https://user@crypto.link.com','https://crypto.link.com/next','https://crypto.link.com?a=2&b=1'])
    assert.throws(()=>stripeHostedURL(raw+'?session_hash='+'x'.repeat(40)));
});

test('customer wallet proof is bound to provider, identity, asset, direction and single use',()=>{
  const proofs=createCustomerRampProofs({provider:'Stripe'}),wallet=Keypair.generate(),address=wallet.publicKey.toBase58();
  const customer={id:'c1'},input={wallet_address:address,asset:'SOL',direction:'buy'};
  assert.throws(()=>proofs.issue(customer,{...input,direction:'sell'}));
  const issued=proofs.issue(customer,input);
  const context={walletAddress:address,asset:'SOL',direction:'buy',customerId:customer.id};
  assert.throws(()=>validateCustomerRampChallenge(issued,context));
  const message=validateCustomerRampChallenge(issued,{...context,provider:'Stripe'});
  const approval={nonce:issued.nonce,signature:[...nacl.sign.detached(new TextEncoder().encode(message),wallet.secretKey)]};
  assert.throws(()=>proofs.consume({id:'c2'},approval));
  assert.deepEqual(proofs.consume(customer,approval),{walletAddress:address,asset:'SOL',direction:'buy'});
  assert.throws(()=>proofs.consume(customer,approval));
});

test('only the precise Stripe funding POSTs reach the wallet router, with session preparation protected',async()=>{
  const app=express();
  app.use(express.json(),stripeRetirement,walletRouter);
  const old=process.env.STRIPE_ONRAMP_ENABLED;
  process.env.STRIPE_ONRAMP_ENABLED='false';
  const server=await new Promise(resolve=>{const http=app.listen(0,'127.0.0.1',()=>resolve(http));});
  const api='http://127.0.0.1:'+server.address().port+'/api/functions/';
  const post=name=>fetch(api+name,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  try{
    const status=await post('getStripeFundingStatus');
    assert.equal(status.status,200);
    assert.match(status.headers.get('cache-control'),/no-store/);
    assert.equal((await status.json()).ready,false);
    assert.equal((await post('prepareStripeWalletFunding')).status,401);
    assert.equal((await fetch(api+'getStripeFundingStatus')).status,410);
    for(const name of ['getStripeFundingStatus/','prepareStripeWalletFundingExtra','createStripePaymentIntent','triggerManualPayout','createBuilderStripeConnect','confirmWalletCheckout']){
      assert.equal((await post(name)).status,410,name);
    }
  }finally{
    if(old===undefined)delete process.env.STRIPE_ONRAMP_ENABLED;else process.env.STRIPE_ONRAMP_ENABLED=old;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
});

test('direct links and existing wallet bookmarks load as private pages',async()=>{
  const {resolvePublicSeo}=await import('../../shared/public-seo-catalog.mjs');
  for(const pathname of ['/FundWallet','/fundwallet/','/MoonPay']){
    const result=resolvePublicSeo({pathname});
    assert.equal(result.status,200);
    assert.equal(result.known,true);
    assert.equal(result.indexable,false);
  }
});
