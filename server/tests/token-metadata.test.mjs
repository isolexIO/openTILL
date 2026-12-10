import test from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey} from '@solana/web3.js';
import {TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, MintLayout, ExtensionType} from '@solana/spl-token';
import {pack} from '@solana/spl-token-metadata';
import {normalizeTokenImageUrl, normalizeTokenMetadataUri} from '../../shared/token-image-policy.js';
import {decodeMetaplexMetadata, fetchOnchainTokenMetadata, fetchOffchainTokenMetadata, createTokenMetadataResolver} from '../../src/lib/smpfTokenMeta.js';

const mint = new PublicKey('So11111111111111111111111111111111111111112');
const otherMint = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const metaplex = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const uri = 'https://assets.example.com/token/meta.json';
function string(value) { const bytes = Buffer.from(value); const size = Buffer.alloc(4); size.writeUInt32LE(bytes.length); return Buffer.concat([size, bytes]); }
function metadataAccount(address = mint, name = 'Example') {
  return {owner: metaplex, data: Buffer.concat([Buffer.from([4]), Buffer.alloc(32), address.toBuffer(), string(name), string('EX'), string(uri)])};
}
function extensionAccount(address = mint) {
  const data = Buffer.from(pack({mint: address, name:'Extension token', symbol:'EXT', uri, additionalMetadata:[]}));
  const header = Buffer.alloc(166), tlv = Buffer.alloc(4);
  MintLayout.encode({mintAuthorityOption:0,mintAuthority:PublicKey.default,supply:0n,decimals:6,isInitialized:true,freezeAuthorityOption:0,freezeAuthority:PublicKey.default},header);
  header[165] = 1; // AccountType.Mint
  tlv.writeUInt16LE(ExtensionType.TokenMetadata); tlv.writeUInt16LE(data.length,2);
  return {owner:TOKEN_2022_PROGRAM_ID,data:Buffer.concat([header,tlv,data])};
}

test('image policy normalizes HTTPS, local branding, IPFS and Arweave', () => {
  assert.equal(normalizeTokenImageUrl('/tokens/sol.svg'), '/tokens/sol.svg');
  assert.equal(normalizeTokenImageUrl('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png');
  const cid = 'bafkreigcqqntiub7hzgturef62iatwkqnksgfmmnagb45ev4n7z4uphon4';
  assert.equal(normalizeTokenImageUrl(`ipfs://${cid}/logo.png`), `https://ipfs.io/ipfs/${cid}/logo.png`);
  assert.equal(normalizeTokenImageUrl(`ipfs://ipfs/${cid}`), `https://ipfs.io/ipfs/${cid}`);
  const id = 'a'.repeat(43);
  assert.equal(normalizeTokenImageUrl(`ar://${id}`), `https://arweave.net/${id}`);
  assert.equal(normalizeTokenMetadataUri('/api/private'), null);
  assert.equal(normalizeTokenImageUrl('https://localhost./a'), null);
});

test('image policy rejects executable, credential-bearing, local-network and malformed URLs', () => {
  for (const value of ['javascript:alert(1)','data:image/svg+xml,a','http://cdn.example.com/a.png','//evil.example/a','/\\evil.example/a','https://user:pass@cdn.example.com/a','https://127.0.0.1/a','https://[::1]/a','https://localhost/a','https://router.local/a','https://cdn.example.com/%0a','https://cdn.example.com/%5c','ipfs://bad','ar://bad',{},'https://cdn.example.com/'+ 'a'.repeat(2048)]) assert.equal(normalizeTokenImageUrl(value),null,String(value));
});

test('Metaplex decoding verifies metadata owner, discriminator and requested mint', () => {
  assert.deepEqual(decodeMetaplexMetadata(metadataAccount(),mint),{name:'Example',symbol:'EX',uri});
  assert.equal(decodeMetaplexMetadata(metadataAccount(otherMint),mint),null);
  assert.equal(decodeMetaplexMetadata({...metadataAccount(),owner:TOKEN_PROGRAM_ID},mint),null);
  const invalid = metadataAccount(); invalid.data[0] = 0;
  assert.equal(decodeMetaplexMetadata(invalid,mint),null);
  assert.equal(decodeMetaplexMetadata({...metadataAccount(),data:metadataAccount().data.subarray(0,70)},mint),null);
});

test('Token-2022 embedded metadata is read from the requested mint without a Metaplex PDA', async () => {
  let requests = 0;
  const result = await fetchOnchainTokenMetadata({getAccountInfo:async address => { requests++;assert.ok(address.equals(mint));return extensionAccount(); }},mint);
  assert.deepEqual(result,{name:'Extension token',symbol:'EXT',uri});
  assert.equal(requests,1);
});

test('Token-2022 metadata for a different mint is rejected before Metaplex fallback', async () => {
  const result = await fetchOnchainTokenMetadata({getAccountInfo:async address => address.equals(mint)?extensionAccount(otherMint):null},mint);
  assert.equal(result,null);
});

test('off-chain metadata uses public safe images and omits credentials and referrers', async () => {
  let options;
  const result = await fetchOffchainTokenMetadata(uri,async (url,opts) => { assert.equal(url,uri);options=opts;return new Response(JSON.stringify({name:'Name',symbol:'SYM',image:'../logo.png'})); });
  assert.equal(result.image,'https://assets.example.com/logo.png');
  assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.redirect,'error');
  const fallback = await fetchOffchainTokenMetadata(uri,async () => new Response(JSON.stringify({image:'javascript:alert(1)',logoURI:'https://cdn.example.com/token.png'})));
  assert.equal(fallback.image,'https://cdn.example.com/token.png');
  for (const image of ['//evil.example/a','\\\\evil.example/a','https://cdn.example.com/a\nb']) {
    const rejected = await fetchOffchainTokenMetadata(uri,async()=>new Response(JSON.stringify({image})));
    assert.equal(rejected.image,null);
  }
  assert.equal(await fetchOffchainTokenMetadata('http://unsafe.example/a',()=>{throw new Error('must not fetch');}),null);
});

test('off-chain metadata rejects oversized bodies, failed responses and malformed JSON', async () => {
  assert.equal(await fetchOffchainTokenMetadata(uri,async()=>new Response('a'.repeat(128*1024+1))),null);
  assert.equal(await fetchOffchainTokenMetadata(uri,async()=>new Response('{}',{headers:{'content-length':String(128*1024+1)}})),null);
  assert.equal(await fetchOffchainTokenMetadata(uri,async()=>new Response('bad json')),null);
  assert.equal(await fetchOffchainTokenMetadata(uri,async()=>new Response('{}',{status:403})),null);
});

test('metadata requests coalesce but caches never cross Solana clusters', async () => {
  let requests = 0;
  const resolve = createTokenMetadataResolver({connectionFactory:endpoint=>({getAccountInfo:async address=>{requests++;return address.equals(mint)?{owner:TOKEN_PROGRAM_ID}:metadataAccount(mint,endpoint.includes('devnet')?'Devnet token':'Mainnet token');}}),fetchImpl:async()=>new Response(JSON.stringify({image:'https://cdn.example.com/token.png'}))});
  const [first, second] = await Promise.all([resolve(mint.toBase58(),{default_network:'mainnet'}),resolve(mint.toBase58(),{default_network:'mainnet'})]);
  assert.equal(first.name,'Mainnet token');assert.deepEqual(first,second);assert.equal(requests,2);
  await resolve(mint.toBase58(),{default_network:'mainnet'});assert.equal(requests,2);
  const devnet = await resolve(mint.toBase58(),{default_network:'devnet'});
  assert.equal(devnet.name,'Devnet token');assert.equal(requests,4);
});

test('missing images are retried after a short cache interval', async () => {
  let time = 0, fetches = 0;
  const resolve = createTokenMetadataResolver({now:()=>time,connectionFactory:()=>({getAccountInfo:async address=>address.equals(mint)?{owner:TOKEN_PROGRAM_ID}:metadataAccount()}),fetchImpl:async()=>new Response(JSON.stringify(++fetches===1?{}:{image:'https://cdn.example.com/recovered.png'}))});
  assert.equal((await resolve(mint.toBase58(),{})).image,null);
  time=29000;assert.equal((await resolve(mint.toBase58(),{})).image,null);assert.equal(fetches,1);
  time=31000;assert.equal((await resolve(mint.toBase58(),{})).image,'https://cdn.example.com/recovered.png');assert.equal(fetches,2);
});
