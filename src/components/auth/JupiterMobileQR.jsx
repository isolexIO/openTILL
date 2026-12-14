import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { authHref } from '@/lib/canonicalAuth';
import { Button } from '@/components/ui/button';

export default function JupiterMobileQR() {
  const [wallet, setWallet] = useState('phantom');
  const [qr, setQR] = useState('');
  const [error, setError] = useState('');
  const page = new URL(window.location.href);
  page.pathname = '/WalletLoginPage';
  page.searchParams.delete('session');
  page.searchParams.delete('mode');
  const loginUrl = authHref(page.toString());
  const origin = new URL(loginUrl).origin;
  const target = wallet === 'phantom'
    ? `https://phantom.app/ul/browse/${encodeURIComponent(loginUrl)}?ref=${encodeURIComponent(origin)}`
    : wallet === 'solflare'
      ? `https://solflare.com/ul/v1/browse/${encodeURIComponent(loginUrl)}?ref=${encodeURIComponent(origin)}`
      : loginUrl;

  useEffect(() => {
    let active = true;
    setQR('');
    setError('');
    QRCode.toDataURL(target, {
      scale: 8,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    }).then(value => { if (active) setQR(value); })
      .catch(() => { if (active) setError('Could not generate the QR code. Use the link below.'); });
    return () => { active = false; };
  }, [target]);

  return (
    <div className="rounded-xl bg-white p-4 text-center text-slate-900 space-y-4">
      <h2 className="font-semibold">Open in your mobile wallet</h2>
      <div className="flex flex-wrap justify-center gap-2" aria-label="Choose wallet">
        {['phantom', 'solflare', 'camera'].map(option => (
          <Button key={option} variant={wallet === option ? 'default' : 'outline'}
            aria-pressed={wallet === option} onClick={() => setWallet(option)}>
            {option === 'camera' ? 'Phone camera' : option === 'phantom' ? 'Phantom' : 'Solflare'}
          </Button>
        ))}
      </div>
      {qr ? <img src={qr} alt={`Scan with your phone camera to open ${wallet === 'camera' ? 'openTILL' : wallet}`}
        className="mx-auto block w-full max-w-[320px] h-auto" style={{ imageRendering: 'pixelated' }} />
        : <p role="status">{error || 'Generating QR code…'}</p>}
      <p className="text-sm text-slate-600">Scan with your phone’s camera{wallet === 'camera' ? ', then open this page in your wallet browser' : ` to open ${wallet === 'phantom' ? 'Phantom' : 'Solflare'}`}. Connect your wallet and approve the sign-in message.</p>
      <a href={target} className="block text-sm font-medium text-purple-700 underline">Open {wallet === 'camera' ? 'login page' : wallet === 'phantom' ? 'Phantom' : 'Solflare'} on this phone</a>
      <p className="text-xs text-slate-500">You will be signed in on your phone. This does not sign in this computer.</p>
    </div>
  );
}
