const explorerHosts = new Set(['explorer.solana.com', 'solscan.io', 'etherscan.io', 'polygonscan.com', 'bscscan.com', 'basescan.org', 'snowtrace.io', 'avascan.info', 'explorer.avax.network', 'explorer.aurora.dev', 'cronoscan.com']);

export function collectibleExplorerUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && explorerHosts.has(url.hostname) ? url.href : null;
  } catch { return null; }
}

export function chipArtworkUrl(value) {
  if (typeof value !== 'string') return null;
  const path = /^\/chips\/[a-z0-9_-]+\.svg$|^\/duc-token\.png$/;
  if (path.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['main.opentill.io', 'node1.opentill.io'].includes(url.hostname) && !url.username && !url.password && !url.port && !url.search && !url.hash && path.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

export function shortWalletAddress(value) {
  return typeof value === 'string' && value.length > 14 ? `${value.slice(0, 6)}…${value.slice(-6)}` : value || '';
}

export function chipLicenseState(item, now = Date.now()) {
  if (item?.ends_at && (!Number.isFinite(Date.parse(item.ends_at)) || Date.parse(item.ends_at) <= now)) return 'expired';
  const state = item?.activation_status;
  if (state === 'active') return item.ownership_verified === true ? 'active' : 'ownership_unavailable';
  if (['expired', 'disabled', 'revoked', 'not_owned', 'ownership_unavailable', 'unverified', 'superseded', 'pending', 'inactive', 'failed'].includes(state)) return state;
  if (['prepared', 'submitted'].includes(item?.status)) return 'pending';
  if (['failed', 'expired'].includes(item?.status)) return item.status;
  return 'ownership_unavailable';
}

export function walletChipLicenses(items, address, now = Date.now()) {
  if (!address || !Array.isArray(items)) return [];
  const rows = new Map();
  for (const item of items) {
    if (!item || item.wallet !== address || !item.chip_id) continue;
    const existing = rows.get(item.chip_id);
    // The API returns newest first. An unpaid renewal must not hide a current,
    // server-verified active license for the same merchant and wallet.
    if (!existing || (chipLicenseState(item, now) === 'active' && chipLicenseState(existing, now) !== 'active')) rows.set(item.chip_id, item);
  }
  return [...rows.values()];
}

export const CHIP_LICENSE_LABELS = {
  active: 'Chip license active',
  expired: 'Renewal required',
  disabled: 'Feature disabled',
  revoked: 'License revoked',
  not_owned: 'NFT no longer held',
  ownership_unavailable: 'Ownership check unavailable',
  pending: 'Waiting for confirmation',
  failed: 'Purchase not completed',
  unverified: 'Purchase not verified',
  superseded: 'Replaced by a newer license',
  inactive: 'License inactive',
};
