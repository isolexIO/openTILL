import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Wallet, Smartphone, Link2 } from 'lucide-react';

export default function WalletSourceSwitch({ value, onChange, smpfAddress, connection, disabled = false }) {
  const [qr, setQr] = useState('');
  const connected = value === 'connected';
  const address = connected ? connection.address : smpfAddress;
  const android = /Android/i.test(navigator.userAgent), mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  useEffect(() => {
    let current = true; setQr('');
    if (connection.qrUri) QRCode.toDataURL(connection.qrUri, { width: 300, margin: 3, errorCorrectionLevel: 'M' }).then(value => { if (current) setQr(value); }).catch(() => {});
    return () => { current = false; };
  }, [connection.qrUri]);
  const outline = 'min-h-11 rounded-xl border border-slate-600 bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50';
  return <section aria-label="Wallet source" className="rounded-2xl border border-white/15 bg-slate-900 p-4 space-y-4 text-white">
    <div role="group" aria-label="Choose wallet" className="grid grid-cols-2 gap-2">
      {[['smpf', 'SMPF wallet', Wallet], ['connected', 'Connected wallet', Link2]].map(([source, label, Icon]) => <button key={source} type="button" aria-pressed={value === source} disabled={disabled} onClick={() => onChange(source)} className={'flex min-h-12 items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm sm:text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ' + (value === source ? 'border-indigo-400 bg-indigo-600 text-white' : 'border-slate-600 bg-slate-950 text-slate-200 hover:bg-slate-800')}><Icon className="h-4 w-4 shrink-0" aria-hidden="true"/>{label}</button>)}
    </div>
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
      <div className="min-w-0"><p className="text-sm font-semibold">{connected ? connection.name || 'Connect an external Solana wallet' : 'Your SMPF wallet'}</p><p className="mt-1 break-all font-mono text-xs sm:text-sm text-slate-300" aria-live="polite">{address || (connected ? 'No external wallet connected' : 'Create or restore your SMPF wallet to get started')}</p></div>
      {connected && address && <button type="button" disabled={connection.busy || disabled} onClick={connection.disconnect} className={outline}>Disconnect</button>}
    </div>
    <p className="text-xs leading-5 text-slate-300">Switching wallets changes this view. Your sign-in, rewards and payout settings stay the same.</p>
    {connected && !address && !disabled && <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {['Jupiter', 'Solflare'].map(name => <button key={name} type="button" disabled={connection.busy} onClick={() => connection.connect(name)} className={outline}>{name === 'Jupiter' ? 'Connect Jupiter' : 'Connect Solflare'}</button>)}
        {android && <button type="button" disabled={connection.busy} onClick={() => connection.connect('Mobile')} className={outline}>Solana mobile wallet (MWA)</button>}
        {!mobile && <button type="button" disabled={connection.busy} onClick={() => connection.connect('Phone')} className={outline}><Smartphone className="mr-2 inline h-4 w-4" aria-hidden="true"/>Connect with Jupiter QR</button>}
      </div>
      <p className="text-xs leading-5 text-slate-300">Jupiter Mobile is recommended. On iPhone, open this page in your wallet browser. Connecting here requests your public address only.</p>
    </div>}
    {connected && connection.busy && <div className="flex flex-wrap items-center gap-3"><p role="status" className="text-sm text-indigo-200">{connection.stage || 'Continue in your wallet…'}</p><button type="button" className={outline} onClick={connection.cancel}>Cancel connection</button></div>}
    {connected && connection.qrUri && <div className="rounded-xl bg-white p-4 text-center text-slate-900">{qr ? <img src={qr} alt="Scan with Jupiter to connect this wallet view" className="mx-auto w-full max-w-[300px]"/> : <p>Preparing QR code…</p>}<p className="mt-3 text-sm">Scan with Jupiter’s wallet scanner. This is a wallet connection QR, not a Solana Pay payment QR.</p></div>}
    {connected && connection.error && <p role="alert" className="text-sm text-amber-200">{connection.error}</p>}
  </section>;
}
