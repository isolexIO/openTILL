import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { desktopLoginProvider, getInjectedLoginProvider, qrLoginProvider, SOLANA_CHAIN } from '../../src/lib/loginProviders.js';
import { prepareBrowserLogin, approveBrowserLogin } from '../../src/lib/browserWalletLogin.js';

const keys = nacl.sign.keyPair();
const address = bs58.encode(keys.publicKey);
const challenge = { nonce: 'test-nonce', message: 'openTILL — sign in\nReference 123' };
const bytes = new TextEncoder().encode(challenge.message);
const sign = message => nacl.sign.detached(message, keys.secretKey);
const prepare = provider => prepareBrowserLogin({ provider, createChallenge: async request => {
  assert.equal(request.address, address);
  assert.equal(request.purpose, 'login');
  return challenge;
} });
const approve = prepared => approveBrowserLogin(prepared, async proof => {
  assert.equal(proof.address, address);
  assert.equal(proof.nonce, challenge.nonce);
  assert.ok(nacl.sign.detached.verify(bytes, Uint8Array.from(proof.signature), keys.publicKey));
  return true;
});

function qrFixture() {
  const client = new EventEmitter();
  const session = { topic: 'test-session', namespaces: { solana: {
    methods: ['solana_signMessage'], accounts: [SOLANA_CHAIN + ':' + address],
  } } };
  const requests = [], closed = [], uris = [];
  client.connect = async options => {
    client.options = options;
    return { uri: 'wc:test-only', approval: async () => session };
  };
  client.request = async request => {
    requests.push(request);
    return { signature: bs58.encode(sign(bytes)) };
  };
  client.disconnect = async ({ topic }) => closed.push(topic);
  const provider = qrLoginProvider({
    origin: 'https://example.invalid', projectId: 'a'.repeat(32),
    initClient: async () => client, onUri: uri => uris.push(uri),
  });
  return { provider, client, session, requests, closed, uris };
}

test('Jupiter QR requests only Solana mainnet message signing and signs the exact challenge after approval', async () => {
  const { provider, client, session, requests, closed, uris } = qrFixture();
  const prepared = await prepare(provider);
  assert.equal(SOLANA_CHAIN, 'solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ');
  assert.deepEqual(client.options, { requiredNamespaces: { solana: {
    chains: [SOLANA_CHAIN], methods: ['solana_signMessage'], events: ['accountsChanged', 'chainChanged'],
  } } });
  assert.deepEqual(uris, ['wc:test-only', '']);
  assert.equal(requests.length, 0);
  assert.equal(await approve(prepared), true);
  assert.deepEqual(requests, [{
    topic: session.topic, chainId: SOLANA_CHAIN,
    request: { method: 'solana_signMessage', params: { pubkey: address, message: bs58.encode(bytes) } },
  }]);
  await provider.disconnect();
  assert.deepEqual(closed, [session.topic]);
  assert.deepEqual(client.eventNames(), []);
  assert.equal(provider.publicKey, null);
});

test('QR rejects a missing project before initializing WalletConnect', async () => {
  let initialized = false;
  const provider = qrLoginProvider({
    origin: 'https://example.invalid', onUri() {}, initClient: async () => { initialized = true; },
  });
  await assert.rejects(provider.connect());
  assert.equal(initialized, false);
});

test('QR closes a session without the right method, mainnet chain or 32-byte account', async () => {
  for (const invalid of [
    { methods: ['solana_signTransaction'] },
    { accounts: ['solana:other:' + address] },
    { accounts: [SOLANA_CHAIN + ':111'] },
  ]) {
    const { provider, session, closed, requests } = qrFixture();
    Object.assign(session.namespaces.solana, invalid);
    await assert.rejects(provider.connect());
    assert.equal(provider.publicKey, null);
    assert.deepEqual(closed, [session.topic]);
    assert.equal(requests.length, 0);
  }
});

test('QR invalidates the matching session only and drops its event listeners on disconnect', async () => {
  for (const event of ['session_delete', 'session_update', 'session_event']) {
    const { provider, session, client, requests } = qrFixture();
    await provider.connect();
    client.emit(event, { topic: 'another-session' });
    assert.equal(provider.publicKey.toString(), address);
    client.emit(event, { topic: session.topic });
    assert.equal(provider.publicKey, null);
    await assert.rejects(provider.signMessage(bytes));
    assert.equal(requests.length, 0);
    await provider.disconnect();
    assert.deepEqual(client.eventNames(), []);
  }
});

test('a QR session changed during signing cannot return even a valid signature', async () => {
  const { provider, client, session } = qrFixture();
  await provider.connect();
  client.request = async () => {
    client.emit('session_event', { topic: session.topic });
    return { signature: bs58.encode(sign(bytes)) };
  };
  await assert.rejects(provider.signMessage(bytes));
  await provider.disconnect();
});

test('cancelling while waiting for QR approval closes a late session before creating any challenge', async () => {
  const { provider, client, session, closed, uris } = qrFixture();
  let resolveApproval, challenged = false;
  const approval = new Promise(resolve => { resolveApproval = resolve; });
  client.connect = async () => ({ uri: 'wc:test-only', approval: () => approval });
  const connecting = prepareBrowserLogin({ provider, createChallenge: async () => { challenged = true; return challenge; } });
  const rejected = assert.rejects(connecting);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(uris.at(-1), 'wc:test-only');
  await provider.disconnect();
  assert.equal(uris.at(-1), '');
  resolveApproval(session);
  await rejected;
  assert.equal(challenged, false);
  assert.equal(provider.publicKey, null);
  assert.deepEqual(closed, [session.topic]);
  assert.deepEqual(client.eventNames(), []);
});

test('Solflare selects its signing provider only and never a shared injected wallet', async () => {
  const solflare = { publicKey: address, connect: async () => ({ publicKey: address }), signMessage: async message => ({ signature: sign(message) }) };
  const unrelated = { solana: solflare, ethereum: solflare, phantom: { solana: solflare } };
  assert.equal(getInjectedLoginProvider('Solflare', unrelated), null);
  assert.equal(getInjectedLoginProvider('Solflare', { solflare: { connect() {} } }), null);
  assert.throws(() => desktopLoginProvider('Solflare', unrelated));
  const provider = desktopLoginProvider('Solflare', { ...unrelated, solflare });
  assert.equal(provider, solflare);
  assert.equal(await approve(await prepare(provider)), true);
});

function jupiterFixture() {
  const account = { address, chains: ['solana:mainnet'], features: ['solana:signMessage'] };
  const wallet = {
    name: 'Jupiter',
    accounts: [{ ...account, address: 'other-chain', chains: ['solana:devnet'] }, { ...account, address: 'no-signing', features: [] }, account],
    features: {
      'standard:connect': { connect: async () => ({ accounts: wallet.accounts }) },
      'solana:signMessage': { signMessage: async input => {
        assert.equal(input.account, account);
        assert.deepEqual(input.message, bytes);
        return [{ signedMessage: input.message, signature: sign(input.message) }];
      } },
    },
  };
  const other = { ...wallet, name: 'Other', features: { ...wallet.features, 'standard:connect': { connect: () => assert.fail('Wrong wallet selected') } } };
  const provider = getInjectedLoginProvider('Jupiter', {}, { get: () => [other, wallet] });
  return { wallet, other, provider };
}

test('Jupiter selects a signing mainnet account from the requested Wallet Standard provider', async () => {
  const { provider, other } = jupiterFixture();
  assert.equal(getInjectedLoginProvider('Jupiter', {}, { get: () => [other] }), null);
  assert.equal(await approve(await prepare(provider)), true);
});

test('Jupiter rejects a removed account or altered signed message', async () => {
  const { provider, wallet } = jupiterFixture();
  await provider.connect();
  wallet.features['solana:signMessage'].signMessage = async () => {
    const altered = bytes.slice();
    altered[0] ^= 1;
    return [{ signedMessage: altered, signature: sign(bytes) }];
  };
  await assert.rejects(provider.signMessage(bytes));
  wallet.accounts = [];
  assert.equal(provider.publicKey, null);
  await assert.rejects(provider.signMessage(bytes));
});
