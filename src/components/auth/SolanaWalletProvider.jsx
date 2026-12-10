import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare';
import { OpenTillMobileWalletAdapter } from '@/lib/mobileWalletAdapter';
import { clusterApiUrl } from '@solana/web3.js';
import '@solana/wallet-adapter-react-ui/styles.css';

const ENDPOINT = clusterApiUrl('mainnet-beta');

const WALLETS = [
  new OpenTillMobileWalletAdapter(),
  new PhantomWalletAdapter(),
  new SolflareWalletAdapter(),
];

export default function SolanaWalletProvider({ children, autoConnect = false, localStorageKey = 'walletName' }) {
  return (
    <ConnectionProvider endpoint={ENDPOINT}>
      <WalletProvider wallets={WALLETS} autoConnect={autoConnect} localStorageKey={localStorageKey} onError={(err) => {
        // Suppress all known benign wallet errors
        const msg = err?.message || '';
        const name = err?.name || '';
        if (
          msg.includes('User rejected') ||
          msg.includes('User cancelled') ||
          msg.includes('session dropped') ||
          msg.includes('1006') ||
          msg.includes('mobile wallet protocol') ||
          msg.includes('no installed wallet') ||
          msg.includes('No wallet found') ||
          msg.includes('MWA') ||
          msg.includes('Mobile Wallet Adapter') ||
          msg.includes('compatible app') ||
          msg.includes('WalletNotFound') ||
          msg.includes('not installed') ||
          msg.includes('not found') ||
          name === 'WalletNotFoundError' ||
          name === 'WalletNotReadyError' ||
          name === 'WalletSignMessageError' ||
          name === 'WalletConnectionError'
        ) {
          return;
        }
        console.error('[WalletProvider]', err);
      }}>
        <WalletModalProvider>
          {children}
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
