import {PublicKey} from '@solana/web3.js';
import {SUPPORTED_SOLANA_TOKENS} from './supported-solana-tokens.js';

export function tokenDisplayAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function validTokenMints(values) {
  if (!Array.isArray(values)) return [];
  const result = new Set();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    try { result.add(new PublicKey(value.trim()).toBase58()); } catch { /* Ignore malformed saved entries. */ }
  }
  return [...result];
}

// Featured/watch-list entries are display rows, never proof of a balance or permission to send.
export function walletTokenRows({owned = [], featured = [], custom = [], network = 'mainnet', complete = false, collectibleMints = []}) {
  const featuredSet = new Set(validTokenMints(featured));
  const customSet = new Set(validTokenMints(custom));
  const known = network === 'mainnet' ? SUPPORTED_SOLANA_TOKENS : [];
  const collectibles = new Set(collectibleMints);
  const grouped = new Map();
  for (const row of owned) {
    if (collectibles.has(row.mint)) continue;
    const key = `${row.mint}|${row.program}`;
    const amount = tokenDisplayAmount(row.amount), previous = grouped.get(key);
    grouped.set(key, previous ? {...previous, amount: previous.amount === null || amount === null ? null : previous.amount + amount} : {...row,amount});
  }
  const rows = [...grouped.values()].map(row => ({...row, featured: featuredSet.has(row.mint), custom: customSet.has(row.mint)}));
  for (const mint of new Set([...known.map(t => t.mint), ...featuredSet, ...customSet])) {
    if (collectibles.has(mint) || rows.some(row => row.mint === mint)) continue;
    const token = known.find(t => t.mint === mint);
    rows.push({mint, decimals: token?.decimals ?? 6, amount: complete ? 0 : null, program: null, featured: featuredSet.has(mint), custom: customSet.has(mint)});
  }
  return rows;
}
