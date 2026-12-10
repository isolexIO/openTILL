export function evmProvider(name, browser = window) {
  if (name === 'phantom') return browser.phantom?.ethereum || browser.ethereum?.providers?.find(p => p.isPhantom) || (browser.ethereum?.isPhantom ? browser.ethereum : null);
  const providers = browser.ethereum?.providers || [browser.ethereum];
  return providers.find(p => p?.isMetaMask && !p.isPhantom) || null;
}
export function mobileWalletUrl(name, href) {
  const page = new URL(href);
  page.searchParams.set('wallet', name);
  if (name === 'metamask') return `https://link.metamask.io/dapp/${encodeURIComponent(page.host + page.pathname + page.search + page.hash)}`;
  return `https://phantom.app/ul/browse/${encodeURIComponent(page.toString())}?ref=${encodeURIComponent(page.origin)}`;
}
export async function evmWalletOptions(provider, options = {}) {
  const accounts = await provider.request({ method: 'eth_requestAccounts' });
  const address = accounts?.[0]?.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address || '')) throw new Error('Select an Ethereum account in your wallet.');
  let current = true;
  const changed = accounts => { if (accounts?.[0]?.toLowerCase() !== address) current = false; };
  const disconnected = () => { current = false; };
  provider.on?.('accountsChanged', changed);
  provider.on?.('disconnect', disconnected);
  return {
    ...options, address,
    isCurrent: () => current,
    signMessage: async bytes => {
      const active = await provider.request({ method: 'eth_accounts' });
      if (!current || active?.[0]?.toLowerCase() !== address) throw new Error('Wallet account changed. Please try again.');
      const hex = '0x' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      return provider.request({ method: 'personal_sign', params: [hex, address] });
    },
    cleanup: () => { provider.removeListener?.('accountsChanged', changed); provider.removeListener?.('disconnect', disconnected); },
  };
}
