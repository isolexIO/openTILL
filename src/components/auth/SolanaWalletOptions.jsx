import { useEffect, useState } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { MOBILE_WALLET_NAME } from '@/lib/mobileWalletAdapter';
import { WalletMultiButton, useWalletModal } from '@solana/wallet-adapter-react-ui';
import JupiterMobileQR from './JupiterMobileQR';

export default function SolanaWalletOptions({ disabled = false, includeQr = false, onMobileConnect, onSeekerConnect }) {
  const [showQr, setShowQr] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [openingMobileWallet, setOpeningMobileWallet] = useState(false);
  const [showMobileChoices, setShowMobileChoices] = useState(false);
  const { wallets, wallet, select, connected } = useWallet();
  const { setVisible } = useWalletModal();
  const mobileWallet = wallets.find(item => item.adapter.name === MOBILE_WALLET_NAME);
  useEffect(() => {
    if (!wallet) return;
    const onError = error => setConnectionError(error.message || 'Wallet connection failed. Please try again.');
    wallet.adapter.on('error', onError);
    return () => wallet.adapter.off('error', onError);
  }, [wallet]);
  const connectMobileWallet = async () => {
    if (!mobileWallet || openingMobileWallet) return;
    setConnectionError('');
    setOpeningMobileWallet(true);
    try {
      select(mobileWallet.adapter.name);
      // Start the Android handoff within the tap, before any await or effect.
      if (onMobileConnect) await onMobileConnect(mobileWallet.adapter);
      else await mobileWallet.adapter.connect();
    } catch (error) {
      setConnectionError(error.message || 'Could not open your mobile wallet. Please try again.');
    } finally {
      setOpeningMobileWallet(false);
    }
  };
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

  if (showQr) {
    return <div className="space-y-3">
      <JupiterMobileQR />
      <button type="button" className="w-full text-sm underline" onClick={() => setShowQr(false)}>
        Back to wallet options
      </button>
    </div>;
  }

  return <div className="space-y-3">
    {connectionError && <p role="alert" className="text-sm text-red-600">{connectionError}</p>}
    {/Android/i.test(navigator.userAgent) && mobileWallet && <button
      type="button" disabled={disabled || openingMobileWallet} onClick={()=>setShowMobileChoices(value=>!value)}
      className="w-full rounded-md border px-4 py-3 text-left font-medium disabled:opacity-50">
      {openingMobileWallet ? 'Opening wallet…' : 'Choose a Solana mobile wallet'}
    </button>}
    {isMobile && (showMobileChoices || !/Android/i.test(navigator.userAgent)) && <div className="space-y-2 rounded-md border p-3" aria-label="Mobile wallet choices">
      <a href={`https://phantom.app/ul/browse/${encodeURIComponent(window.location.href)}?ref=${encodeURIComponent(window.location.origin)}`}
        className="flex min-h-12 items-center rounded-md border px-4 py-3 text-sm font-medium">
        Open in Phantom
      </a>
      <a href={`https://solflare.com/ul/v1/browse/${encodeURIComponent(window.location.href)}?ref=${encodeURIComponent(window.location.origin)}`}
        className="flex min-h-12 items-center rounded-md border px-4 py-3 text-sm font-medium">
        Open in Solflare
      </a>
      {onSeekerConnect&&<button type="button" disabled={disabled||openingMobileWallet} onClick={onSeekerConnect} className="w-full rounded-md border px-4 py-3 text-left text-sm font-medium">Seeker wallet</button>}
      {/Android/i.test(navigator.userAgent)&&mobileWallet&&<>
        <button type="button" disabled={disabled||openingMobileWallet} onClick={connectMobileWallet} className="w-full rounded-md border px-4 py-3 text-left text-sm font-medium">Other installed Android wallet</button>
        <p className="text-xs text-slate-500">Android may open its saved default wallet. Choose Phantom or Solflare above to open that wallet directly.</p>
      </>}
    </div>}
    <WalletMultiButton disabled={disabled} className="!w-full !h-14 !rounded-md !justify-start !text-base !font-medium" />
    <button type="button" disabled={disabled || openingMobileWallet} onClick={() => { setConnectionError(''); setVisible(true); }}
      className="w-full rounded-md border px-4 py-3 text-left text-sm font-medium disabled:opacity-50">Choose a different wallet</button>
    {includeQr && <button type="button" disabled={disabled} onClick={() => setShowQr(true)}
      className="w-full rounded-md border px-4 py-3 text-left text-sm font-medium disabled:opacity-50">
      Sign in on your phone with QR
    </button>}
  </div>;
}
