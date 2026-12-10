import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {PublicKey} from '@solana/web3.js';
import {walletTokenCatalog, MAX_FEATURED_WALLET_TOKENS} from '../../shared/wallet-token-catalog.js';
import {getWalletTokenCatalog, createWalletTokenCatalogRouter} from '../wallet-token-catalog.js';

const duc = 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

test('catalog projects only valid network and mint display fields', () => {
  const result = walletTokenCatalog({default_network: 'mainnet-beta', verified_duc_mint: duc, approved_token_mints: [usdc], rpc_mainnet: 'https://rpc.invalid/fixture-secret', api_key: 'fixture-only', id: 'private-id', is_paused: true, wallet_private_key: 'fixture-only'});
  assert.deepEqual(result, {default_network: 'mainnet', verified_duc_mint: duc, approved_token_mints: [usdc]});
  assert.doesNotMatch(JSON.stringify(result), /fixture|private|paused|rpc/);
});

test('catalog rejects malformed mints, removes duplicates and preserves valid custom mints', () => {
  assert.deepEqual(walletTokenCatalog({default_network: 'devnet', verified_duc_mint: 'invalid', approved_token_mints: [duc, usdc, duc, ' '+usdc+' ', null, 12, {}, 'not-a-mint', 'I'.repeat(32), '1'.repeat(1000)]}), {default_network: 'devnet', verified_duc_mint: null, approved_token_mints: [duc, usdc]});
  for (const value of [null, undefined, [], 'bad settings']) assert.deepEqual(walletTokenCatalog(value), {default_network: 'mainnet', verified_duc_mint: null, approved_token_mints: []});
  assert.equal(walletTokenCatalog({default_network: 'testnet'}).default_network, 'testnet');
  assert.equal(walletTokenCatalog({default_network: 'https://rpc.invalid'}).default_network, 'mainnet');
});

test('featured list has a bounded response and does not mutate persisted settings', () => {
  const addresses = Array.from({length: 220}, (_, index) => { const bytes = new Uint8Array(32); bytes[30] = index >> 8; bytes[31] = index; return new PublicKey(bytes).toBase58(); });
  const settings = {approved_token_mints: addresses};
  assert.equal(walletTokenCatalog(settings).approved_token_mints.length, MAX_FEATURED_WALLET_TOKENS);
  assert.equal(settings.approved_token_mints.length, 220);
  assert.deepEqual(walletTokenCatalog({approved_token_mints: usdc}).approved_token_mints, []);
});

test('database lookup reads only three selected fields and accepts MySQL JSON string values', async () => {
  const queries = [];
  const db = {query: async (sql, params) => { queries.push({sql, params}); return [[{default_network: JSON.stringify('mainnet'), verified_duc_mint: JSON.stringify(duc), approved_token_mints: JSON.stringify([usdc])}]]; }};
  assert.deepEqual(await getWalletTokenCatalog(db), {success: true, catalog: {default_network: 'mainnet', verified_duc_mint: duc, approved_token_mints: [usdc]}});
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, ['DUCWalletSettings']);
  assert.match(queries[0].sql, /ORDER BY created_at DESC, id ASC LIMIT 1/);
  assert.doesNotMatch(queries[0].sql, /SELECT\s+\*|SELECT\s+record_json|rpc_|INSERT|UPDATE|DELETE/i);
  assert.deepEqual(await getWalletTokenCatalog({query: async () => [[]]}), {success: true, catalog: walletTokenCatalog({})});
});

test('public GET and POST expose the same catalog without trusting supplied settings or identities', async t => {
  const db = {query: async () => [[{default_network: 'mainnet', verified_duc_mint: duc, approved_token_mints: [usdc]}]]};
  const app = express(); app.use(express.json()); app.use(createWalletTokenCatalogRouter({db}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [path, options] of [['/api/wallet/token-catalog', {}], ['/api/functions/getWalletTokenCatalog', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({default_network: 'devnet', approved_token_mints: [duc], role: 'super_admin', merchant_id: 'different-merchant'})}]]) {
    const response = await fetch(base + path, options);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {success: true, catalog: {default_network: 'mainnet', verified_duc_mint: duc, approved_token_mints: [usdc]}});
  }
});
