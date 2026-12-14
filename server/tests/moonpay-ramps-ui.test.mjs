import test from 'node:test';
import assert from 'node:assert/strict';
import {MOONPAY_RAMP_RETURN, MOONPAY_RAMP_ASSETS, verifiedRampWallet, rampAvailability, rampWalletState, validateRampResponse, validateCustomerRampChallenge} from '../../src/lib/moonpayRamps.js';
import {customerRampMessage} from '../../shared/moonpay-ramp-proof.js';

const walletAddress = '6ctYd7DDUv8puUNWRHj1i7xt4xMZc5tPaH2CbsoLSMPF';
const otherWallet = '8RWipAdJDVsK68ZExHRcJU77smhrnxayT5omWjLYhhtj';
const hash = 'A'.repeat(43) + '=';

test('SMPF buy and refund panels keep the selected address while awaiting an exact account match', () => {
  for (const verifiedWallet of [undefined, '', otherWallet, walletAddress.toLowerCase(), walletAddress]) {
    assert.deepEqual(rampWalletState({walletAddress, verifiedWallet}), {
      usesSmpf:true, selectedWallet:walletAddress, walletMatches:verifiedWallet === walletAddress
    });
  }
  for (const invalid of ['',null,'wrong']) {
    assert.deepEqual(rampWalletState({walletAddress:invalid,verifiedWallet:otherWallet}), {
      usesSmpf:true,selectedWallet:'',walletMatches:false
    });
  }
});

test('the standalone page and customer ownership challenge retain their separate wallet sources', () => {
  assert.deepEqual(rampWalletState({verifiedWallet:otherWallet}), {
    usesSmpf:false, selectedWallet:otherWallet, walletMatches:true
  });
  assert.deepEqual(rampWalletState({walletAddress,verifiedWallet:otherWallet,customerId:'customer'}), {
    usesSmpf:true, selectedWallet:walletAddress, walletMatches:true
  });
  assert.equal(rampWalletState({customerId:'customer',verifiedWallet:otherWallet}).walletMatches,false);
});

function prepared({asset = 'USDC', direction = 'buy', environment = 'live'} = {}) {
  const sandbox = environment === 'sandbox';
  const url = new URL(`https://${direction}${sandbox ? '-sandbox' : ''}.moonpay.com/`);
  url.searchParams.set('apiKey', `pk_${sandbox ? 'test' : 'live'}_FixtureOnly123`);
  url.searchParams.set('showWalletAddressForm', 'true');
  url.searchParams.set('redirectURL', MOONPAY_RAMP_RETURN);
  url.searchParams.set('externalTransactionId', '54c4d070-74a1-4001-947a-0a6df43964da');
  if (direction === 'buy') {
    url.searchParams.set('currencyCode', MOONPAY_RAMP_ASSETS[asset]);
    url.searchParams.set('walletAddress', walletAddress);
    url.searchParams.set('baseCurrencyCode', 'usd');
    url.searchParams.set('allowedIpAddress', hash);
  } else {
    url.searchParams.set('baseCurrencyCode', MOONPAY_RAMP_ASSETS[asset]);
    url.searchParams.set('refundWalletAddress', walletAddress);
    url.searchParams.set('quoteCurrencyCode', 'usd');
  }
  url.searchParams.set('signature', hash);
  return {success: true, provider: 'moonpay_ramps', environment, network: sandbox ? 'devnet' : 'solana', direction, asset, currency_code: MOONPAY_RAMP_ASSETS[asset], wallet_address: walletAddress, pays_order: false, url: url.href};
}
const expectation = data => ({walletAddress, asset: data.asset, direction: data.direction, environment: data.environment});

test('ramps expose only direction-specific SOL and USDC readiness', () => {
  const status = {success: true, provider: 'moonpay_ramps', environment: 'live', network: 'solana', assets: [
    {asset: 'SOL', currency_code: 'sol', buy: {ready: true}, sell: {ready: false, reason: 'sell_approval_required'}},
    {asset: 'USDC', currency_code: 'usdc_sol', buy: {ready: false}, sell: {ready: true}},
  ]};
  assert.equal(rampAvailability(status, 'SOL', 'buy').ready, true);
  assert.equal(rampAvailability(status, 'SOL', 'sell').ready, false);
  assert.equal(rampAvailability(status, 'USDC', 'sell').ready, true);
  assert.equal(rampAvailability(status, 'DUC', 'buy').ready, false);
  for (const patch of [{environment: 'sandbox'}, {network: 'ethereum'}, {provider: 'moonpay_commerce'}, {success: false}, {assets: [status.assets[0], status.assets[0]]}]) assert.equal(rampAvailability({...status, ...patch}, 'SOL', 'buy').ready, false);
  assert.equal(rampAvailability({...status, assets: [{...status.assets[1], currency_code: 'usdc'}]}, 'USDC', 'sell').ready, false);
});

test('verified wallet requires explicit ownership and the Solana network', () => {
  const response = {success: true, ownership_verified: true, network: 'solana', wallet_address: walletAddress};
  assert.equal(verifiedRampWallet(response), walletAddress);
  for (const patch of [{success: false}, {ownership_verified: false}, {network: 'ethereum'}, {wallet_address: 'not-a-wallet'}]) assert.throws(() => verifiedRampWallet({...response, ...patch}));
});

test('correct signed buy and sell links preserve exact server bytes', () => {
  for (const asset of ['SOL', 'USDC']) for (const direction of ['buy', 'sell']) {
    const data = prepared({asset, direction});
    assert.equal(validateRampResponse(data, expectation(data)), data.url);
  }
  for (const direction of ['buy', 'sell']) {
    const data = prepared({asset: 'SOL', direction, environment: 'sandbox'});
    assert.equal(validateRampResponse(data, expectation(data)), data.url);
    assert.throws(() => validateRampResponse(data, {...expectation(data), environment: 'live'}));
  }
});

test('changed response wallet, currency, direction, network and payment assertions fail closed', () => {
  const data = prepared();
  for (const patch of [{wallet_address: otherWallet}, {currency_code: 'usdc'}, {asset: 'SOL'}, {direction: 'sell'}, {environment: 'sandbox'}, {network: 'ethereum'}, {pays_order: true}, {provider: 'moonpay_commerce'}]) assert.throws(() => validateRampResponse({...data, ...patch}, expectation(data)));
});

test('URLs reject hostile hosts, return destinations, extra fields, duplicate fields and altered wallet bindings', () => {
  for (const direction of ['buy', 'sell']) {
    const data = prepared({direction});
    const mutations = [
      url => { url.hostname = 'moonpay.com.attacker.example'; },
      url => { url.username = 'user'; },
      url => { url.hash = '#paid'; },
      url => { url.pathname = '/untrusted'; },
      url => { url.searchParams.set('redirectURL', 'https://attacker.example'); },
      url => { url.searchParams.set(direction === 'buy' ? 'walletAddress' : 'refundWalletAddress', otherWallet); },
      url => { url.searchParams.set(direction === 'buy' ? 'currencyCode' : 'baseCurrencyCode', 'usdc'); },
      url => { url.searchParams.append('signature', hash); },
      url => { url.searchParams.set('showWalletAddressForm', 'false'); },
      url => { url.searchParams.delete('signature'); },
      url => { url.searchParams.set('apiKey', 'pk_test_WrongEnvironment'); },
      url => { url.searchParams.set('email', 'private@example.test'); },
      url => { url.searchParams.set('baseCurrencyAmount', '500'); },
      url => { url.searchParams.set('signature', 'invalid'); },
    ];
    if (direction === 'buy') mutations.push(url => { url.searchParams.delete('allowedIpAddress'); });
    for (const mutate of mutations) {
      const url = new URL(data.url); mutate(url);
      assert.throws(() => validateRampResponse({...data, url: url.href}, expectation(data)));
    }
  }
});

test('customer proof binds exact account, wallet, intent and a short-lived nonce', () => {
  const now = Date.now(), expiresAt = new Date(now + 300000).toISOString();
  const input = {customerId: 'customer-1', walletAddress, direction: 'sell', asset: 'USDC', now};
  const nonce = 'ab'.repeat(32);
  const data = {success: true, nonce, expires_at: expiresAt, wallet_address: walletAddress, direction: 'sell', asset: 'USDC', message: customerRampMessage({...input, nonce, expiresAt})};
  assert.equal(validateCustomerRampChallenge(data, input), data.message);
  for (const patch of [{wallet_address: otherWallet}, {direction: 'buy'}, {asset: 'SOL'}, {nonce: 'x'}, {expires_at: new Date(now - 1).toISOString()}, {expires_at: new Date(now + 600000).toISOString()}, {message: 'Authorize a transfer'}, {message: customerRampMessage({...input, customerId: 'another-customer', nonce, expiresAt})}]) assert.throws(() => validateCustomerRampChallenge({...data, ...patch}, input));
});
