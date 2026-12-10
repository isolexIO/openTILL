import {PublicKey} from '@solana/web3.js';

export const MAX_FEATURED_WALLET_TOKENS = 200;

function mintAddress(value) {
  if (typeof value !== 'string' || value.length > 100) return null;
  try { return new PublicKey(value.trim()).toBase58(); } catch { return null; }
}

// This catalog is display information only. Do not spread settings into the
// response: RPC URLs can contain API credentials and other settings are private.
export function walletTokenCatalog(settings) {
  const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  const network = source.default_network === 'mainnet-beta' ? 'mainnet' : source.default_network;
  const mints = Array.isArray(source.approved_token_mints) ? source.approved_token_mints : [];
  const featured = [];
  const seen = new Set();
  for (const value of mints) {
    const mint = mintAddress(value);
    if (!mint || seen.has(mint)) continue;
    seen.add(mint);
    featured.push(mint);
    if (featured.length === MAX_FEATURED_WALLET_TOKENS) break;
  }
  return {
    default_network: ['mainnet', 'testnet', 'devnet'].includes(network) ? network : 'mainnet',
    verified_duc_mint: mintAddress(source.verified_duc_mint),
    approved_token_mints: featured,
  };
}
