import { useCallback, useEffect, useRef, useState } from 'react';
import { getWallets } from '@wallet-standard/app';
import { desktopLoginProvider, qrLoginProvider } from './loginProviders';
import { OpenTillMobileWalletAdapter } from './mobileWalletAdapter';
import { connectedWalletAddress, standardWalletAddress } from './walletSource';

function grantedJupiter() {
  const wallet = getWallets().get().find(item => item.name === 'Jupiter' && item.features['standard:connect']);
  if (!standardWalletAddress(wallet)) return null;
  return {
    get publicKey() { const address = standardWalletAddress(wallet); return address ? { toString: () => address } : null; },
    disconnect: () => wallet.features['standard:disconnect']?.disconnect(),
  };
}

// A viewing connection only. This hook never authenticates an account, links
// an address, changes payout destinations, or asks for signatures/private keys.
export function useConnectedSolanaWallet({ enabled = true } = {}) {
  const [state, setState] = useState({ address: '', name: '', busy: false, error: '', stage: '', qrUri: '' });
  const active = useRef(null), pending = useRef(null), generation = useRef(0), stopped = useRef(false), mounted = useRef(true);
  const update = useCallback(patch => { if (mounted.current) setState(previous => Object.keys(patch).every(key => previous[key] === patch[key]) ? previous : { ...previous, ...patch }); }, []);
  const closePhone = provider => { try { Promise.resolve(provider?.disconnect?.()).catch(() => {}); } catch {} };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current++; closePhone(pending.current); if (active.current?.name === 'Phone') closePhone(active.current.provider); };
  }, []);

  useEffect(() => {
    if (!enabled) { generation.current++; stopped.current = true; if (active.current?.name === 'Phone') closePhone(active.current.provider); active.current = null; closePhone(pending.current); pending.current = null; update({ address: '', name: '', busy: false, qrUri: '', stage: '' }); return; }
    stopped.current = false;
    const sync = () => {
      if (!mounted.current || pending.current) return;
      if (!active.current && !stopped.current) {
        const jupiter = grantedJupiter();
        const solflare = window.solflare;
        if (jupiter) active.current = { provider: jupiter, name: 'Jupiter' };
        else if (connectedWalletAddress(solflare)) active.current = { provider: solflare, name: 'Solflare' };
      }
      const connection = active.current;
      const address = connectedWalletAddress(connection?.provider);
      update({ address, name: address ? (connection.name === 'Phone' ? 'Jupiter phone wallet' : connection.name === 'Mobile' ? 'Solana mobile wallet' : connection.name) : '' });
    };
    sync();
    const timer = setInterval(sync, 1000);
    window.addEventListener('focus', sync);
    return () => { clearInterval(timer); window.removeEventListener('focus', sync); };
  }, [enabled, update]);

  const cancel = useCallback(() => {
    generation.current++;
    if (pending.current) stopped.current = true;
    closePhone(pending.current); pending.current = null;
    update({ busy: false, qrUri: '', stage: '' });
  }, [update]);

  const disconnect = useCallback(async () => {
    cancel(); stopped.current = true;
    const connection = active.current; active.current = null;
    update({ address: '', name: '', error: '' });
    try { await connection?.provider?.disconnect?.(); } catch { /* The view is disconnected even if the extension is unavailable. */ }
  }, [cancel, update]);

  const connect = useCallback(async name => {
    if (!enabled || pending.current) return;
    const attempt = ++generation.current;
    update({ busy: true, error: '', stage: 'Connect your wallet…', qrUri: '' });
    try {
      let provider;
      if (name === 'Phone') provider = qrLoginProvider({
        projectId: import.meta.env.VITE_WALLETCONNECT_PROJECT_ID,
        onUri: qrUri => { if (attempt === generation.current) update({ qrUri }); },
        onStage: stage => { if (attempt === generation.current) update({ stage }); },
      });
      else if (name === 'Mobile') provider = new OpenTillMobileWalletAdapter();
      else provider = desktopLoginProvider(name);
      pending.current = name === 'Phone' ? provider : { cancelOnly: true };
      await provider.connect();
      if (attempt !== generation.current || !mounted.current) { if (name === 'Phone') closePhone(provider); return; }
      if (name === 'Jupiter') provider = grantedJupiter() || provider;
      const address = connectedWalletAddress(provider);
      if (!address) throw Error('Your wallet returned no connected Solana address. Unlock it and try again.');
      if (active.current?.name === 'Phone') closePhone(active.current.provider);
      active.current = { provider, name };
      stopped.current = true;
      update({ address, name: name === 'Phone' ? 'Jupiter phone wallet' : name === 'Mobile' ? 'Solana mobile wallet' : name, qrUri: '' });
    } catch (error) {
      if (attempt === generation.current) { closePhone(pending.current); update({ error: error?.message || 'Could not connect your wallet. Try again.', qrUri: '' }); }
    } finally {
      if (attempt === generation.current) { pending.current = null; update({ busy: false, stage: '' }); }
    }
  }, [enabled, update]);

  useEffect(() => {
    if (!state.qrUri) return;
    const timer = setTimeout(() => { cancel(); update({ error: 'The QR connection expired. Start a new connection.' }); }, 240000);
    return () => clearTimeout(timer);
  }, [state.qrUri, cancel, update]);

  return { ...state, connect, disconnect, cancel };
}
