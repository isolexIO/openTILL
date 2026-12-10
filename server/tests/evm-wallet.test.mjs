import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { normalizeWalletAddress, validWalletAddress, verifyWalletSignature } from '../wallet-signature.js';
import { walletProof } from '../../src/lib/walletProof.js';
import { evmWalletOptions, evmProvider, mobileWalletUrl } from '../../src/lib/evmWallet.js';

test('EVM proofs are rejected; Solana proofs remain valid', async () => {
  const wallet = Wallet.createRandom(), other = Wallet.createRandom();
  const message = 'openTILL challenge with nonce and expiry';
  const signature = await wallet.signMessage(message);
  assert.equal(validWalletAddress(wallet.address), false);
  assert.equal(normalizeWalletAddress(wallet.address), wallet.address.toLowerCase());
  assert.equal(verifyWalletSignature(wallet.address, message, signature), false);
  assert.equal(verifyWalletSignature(other.address, message, signature), false);
  assert.equal(verifyWalletSignature(wallet.address, message + 'changed', signature), false);
  assert.equal(verifyWalletSignature(wallet.address, message, '0x00'), false);
  const key = nacl.sign.keyPair(), address = bs58.encode(key.publicKey);
  assert.equal(verifyWalletSignature(address, message, Array.from(nacl.sign.detached(new TextEncoder().encode(message), key.secretKey))), true);
  assert.equal(verifyWalletSignature(address, message, signature), false);
});

test('mobile EVM signs the exact server message with personal_sign and submits a hex signature', async () => {
  const wallet = Wallet.createRandom(), calls = [], listeners = new Map();
  const provider = {
    on: (e, fn) => listeners.set(e, fn), removeListener: e => listeners.delete(e),
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [wallet.address];
      assert.equal(method, 'personal_sign');
      assert.equal(params[1], wallet.address.toLowerCase());
      return wallet.signMessage(Buffer.from(params[0].slice(2), 'hex'));
    },
  };
  const options = await evmWalletOptions(provider);
  const result = await walletProof(async (path, req) => {
    const body = JSON.parse(req.body); calls.push(path);
    if (path.endsWith('/challenge')) return { nonce: 'nonce', message: 'exact server message' };
    assert.equal(typeof body.signature, 'string');
    assert.equal(verifyWalletSignature(body.address, 'exact server message', body.signature), false);
    return { success: true, token: 'session', user: { id: 'account' } };
  }, options);
  assert.equal(result.token, 'session');
  assert.equal(calls.length, 2);
  listeners.get('accountsChanged')([]);
  assert.equal(options.isCurrent(), false);
  await assert.rejects(options.signMessage(new Uint8Array()), /changed/);
  options.cleanup(); assert.equal(listeners.size, 0);
});

test('explicit wallet selection avoids Phantom providers masquerading as MetaMask', () => {
  const phantom = { isPhantom: true, isMetaMask: true }, metamask = { isMetaMask: true };
  const browser = { phantom: { ethereum: phantom }, ethereum: { providers: [phantom, metamask] } };
  assert.equal(evmProvider('phantom', browser), phantom);
  assert.equal(evmProvider('metamask', browser), metamask);
  assert.equal(evmProvider('metamask', { ethereum: phantom }), null);
  const href = 'https://main.opentill.io/Login?returnTo=%2FSettings#invite=secret';
  const target = new URL(mobileWalletUrl('phantom', href));
  const page = new URL(decodeURIComponent(target.pathname.slice('/ul/browse/'.length)));
  assert.equal(page.hash, '#invite=secret');
  assert.equal(page.searchParams.get('wallet'), 'phantom');
  assert.ok(decodeURIComponent(mobileWalletUrl('metamask', href)).includes('#invite=secret'));
});
