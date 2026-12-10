// Display metadata for SPL and Token-2022 mints. No keys, signing or transfers.
import { Connection, PublicKey } from '@solana/web3.js';
import { getTokenMetadata, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { getNetworkRpcList } from './smpfRpc.js';
import { normalizeTokenImageUrl, normalizeTokenMetadataUri } from '../../shared/token-image-policy.js';

const METAPLEX_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const MAX_JSON_BYTES = 128 * 1024;
const MAX_CACHE_ENTRIES = 256;
const TTL = 10 * 60 * 1000;
const RETRY_TTL = 30 * 1000;

async function timed(promise, milliseconds = 8000) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Token metadata timed out')), milliseconds); })]); }
  finally { clearTimeout(timer); }
}

function text(value, max) {
  return typeof value === 'string' ? value.replace(/\0/g, '').trim().slice(0, max) || null : null;
}

function readBorshString(buffer, offset, max) {
  if (offset + 4 > buffer.length) throw new Error('Truncated metadata');
  const length = buffer.readUInt32LE(offset);
  offset += 4;
  if (length > max || offset + length > buffer.length) throw new Error('Invalid metadata string');
  return [buffer.subarray(offset, offset + length).toString('utf8').replace(/\0/g, '').trim(), offset + length];
}

export function decodeMetaplexMetadata(account, mint) {
  if (!account?.owner?.equals(METAPLEX_PROGRAM) || !account.data || account.data.length < 65 || account.data[0] !== 4) return null;
  if (!new PublicKey(account.data.subarray(33, 65)).equals(mint)) return null;
  try {
    let offset = 65, name, symbol, uri;
    [name, offset] = readBorshString(account.data, offset, 512);
    [symbol, offset] = readBorshString(account.data, offset, 128);
    [uri] = readBorshString(account.data, offset, 2048);
    return {name: text(name, 128), symbol: text(symbol, 32), uri: text(uri, 2048)};
  } catch { return null; }
}

export async function fetchOnchainTokenMetadata(connection, mint) {
  // Token-2022 may store metadata directly in the mint instead of a Metaplex PDA.
  try {
    const account = await timed(connection.getAccountInfo(mint, 'confirmed'));
    if (account?.owner?.equals(TOKEN_2022_PROGRAM_ID)) {
      const metadata = await getTokenMetadata({getAccountInfo: async () => account}, mint, 'confirmed', TOKEN_2022_PROGRAM_ID);
      if (metadata?.mint?.equals(mint)) {
        return {name: text(metadata.name, 128), symbol: text(metadata.symbol, 32), uri: text(metadata.uri, 2048)};
      }
    }
  } catch { /* Try standard Metaplex metadata too. */ }
  const [pda] = PublicKey.findProgramAddressSync([new TextEncoder().encode('metadata'), METAPLEX_PROGRAM.toBuffer(), mint.toBuffer()], METAPLEX_PROGRAM);
  return decodeMetaplexMetadata(await timed(connection.getAccountInfo(pda, 'confirmed')), mint);
}

export async function fetchOffchainTokenMetadata(uri, fetchImpl = fetch) {
  const url = normalizeTokenMetadataUri(uri);
  if (!url) return null;
  try {
    const response = await fetchImpl(url, {signal: AbortSignal.timeout(8000), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error'});
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_JSON_BYTES) return null;
    let body;
    if (response.body?.getReader) {
      const reader = response.body.getReader(), chunks = [];
      let length = 0;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_JSON_BYTES) { await reader.cancel(); return null; }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      body = new TextDecoder().decode(bytes);
    } else {
      body = await response.text();
      if (new TextEncoder().encode(body).length > MAX_JSON_BYTES) return null;
    }
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return {
      name: text(data.name, 128), symbol: text(data.symbol, 32),
      image: [data.image, data.logoURI, data.logo].map(value => {
        if (typeof value !== 'string') return null;
        if (/[\u0000-\u0020\u007f\\]/.test(value) || value.startsWith('//') || value.length > 2048) return null;
        // Relative metadata images belong to the metadata host, not openTILL.
        const direct = normalizeTokenImageUrl(value);
        if (direct && !direct.startsWith('/')) return direct;
        try { return normalizeTokenImageUrl(new URL(value, url).href); } catch { return null; }
      }).find(Boolean) || null,
      description: text(data.description, 1000),
    };
  } catch { return null; }
}

// Factory permits isolated tests with fake RPCs; the default instance is shared by the wallet.
export function createTokenMetadataResolver({connectionFactory = endpoint => new Connection(endpoint, 'confirmed'), fetchImpl = (...args) => fetch(...args), now = Date.now} = {}) {
  const cache = new Map(), pending = new Map();
  return async function resolve(mintString, settings) {
    let mint;
    try { mint = new PublicKey(mintString); } catch { return null; }
    const rpcs = getNetworkRpcList(settings);
    const key = `${settings?.default_network || 'mainnet'}:${rpcs.join('|')}:${mint.toBase58()}`;
    const existing = cache.get(key);
    if (existing && now() < existing.expires) return existing.value;
    if (pending.has(key)) return pending.get(key);
    const work = (async () => {
      let onchain = null;
      for (const rpc of rpcs) {
        try { onchain = await fetchOnchainTokenMetadata(connectionFactory(rpc), mint); if (onchain) break; } catch { /* Next configured RPC. */ }
      }
      const offchain = onchain?.uri ? await fetchOffchainTokenMetadata(onchain.uri, fetchImpl) : null;
      const value = onchain || offchain ? {
        name: onchain?.name || offchain?.name || null,
        symbol: onchain?.symbol || offchain?.symbol || null,
        image: offchain?.image || null,
        uri: normalizeTokenMetadataUri(onchain?.uri),
      } : null;
      if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      cache.set(key, {value, expires: now() + (value?.image ? TTL : RETRY_TTL)});
      return value;
    })();
    pending.set(key, work);
    try { return await work; } finally { pending.delete(key); }
  };
}

export const getTokenMeta = createTokenMetadataResolver();

export async function getTokenMetas(mints, settings) {
  const result = {};
  // Avoid an unbounded RPC burst for wallets containing many unsolicited assets.
  for (let offset = 0; offset < mints.length; offset += 6) {
    const entries = await Promise.all(mints.slice(offset, offset + 6).map(async mint => [mint, await getTokenMeta(mint, settings)]));
    Object.assign(result, Object.fromEntries(entries));
  }
  return result;
}
