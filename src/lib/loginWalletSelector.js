// This selects an app only. Every route still needs the server's signed challenge.
export function loginWalletPlatform(userAgent = globalThis.navigator?.userAgent || '') {
  const targeted = /\bopenTILLWalletSelector\/1\b/.test(userAgent);
  const android = targeted || /Android|Solana\s*Mobile\s*Web\s*Shell/i.test(userAgent);
  return { targeted, android, ios: !android && /iPhone|iPad|iPod/i.test(userAgent) };
}

// Build 7 acknowledges a one-use choice before the adapter opens the local
// association. Never pass a package, pairing URI, invitation or proof to the bridge.
export function selectLoginWallet(wallet, signal, root = window) {
  return new Promise((resolve, reject) => {
    const failed = () => done(new Error('Could not open the wallet selector. Return to sign-in and try again.'));
    const selected = event => {
      if (event.detail?.wallet === wallet) done();
    };
    function done(error) {
      clearTimeout(timer);
      root.removeEventListener('opentill-wallet-selected', selected);
      signal.removeEventListener('abort', failed);
      if (error) reject(error);
      else resolve();
    }
    const timer = setTimeout(failed, 2000);
    if (signal.aborted || !['Solflare', 'Jupiter', 'Other'].includes(wallet)) return failed();
    root.addEventListener('opentill-wallet-selected', selected);
    signal.addEventListener('abort', failed, { once: true });
    try {
      root.OpenTillNative.postMessage(JSON.stringify({ action: 'selectLoginWallet', wallet }));
    } catch {
      failed();
    }
  });
}
