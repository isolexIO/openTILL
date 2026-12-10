import bs58 from 'bs58';

export function validWalletAddress(value) {
  try { return typeof value === 'string' && bs58.decode(value).length === 32 ? value : ''; }
  catch { return ''; }
}

export function connectedWalletAddress(provider) {
  if (!provider || provider.isConnected === false) return '';
  try { return validWalletAddress(provider.publicKey?.toString?.()); }
  catch { return ''; }
}

export function standardWalletAddress(wallet) {
  return wallet?.accounts?.find(account => account.chains?.includes('solana:mainnet') && validWalletAddress(account.address))?.address || '';
}

export function walletView({ source, smpfAddress, connectedAddress, localWallet }) {
  const connected = source === 'connected';
  const address = validWalletAddress(connected ? connectedAddress : smpfAddress);
  return {
    address,
    source: connected ? 'connected' : 'smpf',
    // Even the same public address must never give the connected-wallet view
    // permission to unlock a different signing source on the user's device.
    localWallet: !connected && address && (localWallet?.address || localWallet?.public_key) === address ? localWallet : null,
    canManageLocalKeys: !connected,
  };
}

export function selectSmpfBinding(user, wallets = [], verifiedFallback = '') {
  const explicit = validWalletAddress(user?.smpf_wallet_address)
    || (user?.pos_settings?.smpf_verified === true ? validWalletAddress(user.pos_settings.smpf_wallet) : '');
  if (explicit) return explicit;
  // solana_wallet_address may be a builder's payout destination. It is not
  // evidence of an SMPF keystore unless this user actually has that wallet.
  const local = wallets.filter(wallet => user?.id && wallet.user_id === user.id);
  for (const value of [user?.wallet_address, user?.solana_wallet_address]) {
    const legacy = validWalletAddress(value);
    if (legacy && local.some(wallet => (wallet.address || wallet.public_key) === legacy)) return legacy;
  }
  // A verified login or payout address alone is not an SMPF wallet. A matching
  // local keystore establishes this source without rebinding either account.
  const fallback = validWalletAddress(verifiedFallback);
  if (fallback && local.some(wallet => (wallet.address || wallet.public_key) === fallback)) return fallback;
  return '';
}
