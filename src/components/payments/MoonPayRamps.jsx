import {useEffect, useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {ArrowDownLeft, ArrowUpRight, Loader2, RefreshCw} from 'lucide-react';
import {getSession} from '@/lib/smpfWalletStore';
import {b64ToBuf} from '@/lib/smpfCrypto';
import {rampAvailability, rampUnavailableMessage, rampWalletState, verifiedRampWallet, validateRampResponse, validateCustomerRampChallenge} from '@/lib/moonpayRamps';

export default function MoonPayRamps({walletAddress, customerId, sessionPin, onBalanceRefresh, compact = false}) {
  const [direction, setDirection] = useState('buy'), [asset, setAsset] = useState('USDC');
  const [verifiedWallet, setVerifiedWallet] = useState(''), [walletError, setWalletError] = useState(''), [walletLoading, setWalletLoading] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [consent, setConsent] = useState(false), [session, setSession] = useState(null);
  const [notice, setNotice] = useState('');
  const current = useRef(null), attempt = useRef(0);
  current.current = {walletAddress, customerId, sessionPin, direction, asset, verifiedWallet};
  const status = useQuery({queryKey: ['moonpay-ramp-status'], queryFn: async () => {
    const {data} = await openTILL.functions.invoke('getMoonPayRampStatus', {});
    return data;
  }, staleTime: 15000, refetchInterval: 30000, retry: false});
  const availability = rampAvailability(status.data, asset, direction);
  const {usesSmpf, selectedWallet, walletMatches} = rampWalletState({walletAddress, verifiedWallet, customerId});
  const [walletCheck, setWalletCheck] = useState(0);

  useEffect(() => {
    let active = true;
    setVerifiedWallet(''); setWalletError('');
    if (customerId) { setWalletLoading(false); return; }
    setWalletLoading(true);
    openTILL.functions.invoke('getMoonPayRampWallet', {}).then(({data}) => {
      const address = verifiedRampWallet(data);
      if (active) {
        setVerifiedWallet(address);
        if (walletAddress !== undefined && walletAddress !== address) {
          setWalletError('This SMPF address does not match the verified wallet on your account. Check Rewards Payout Wallet under Balance, then select Refresh balance. Buying and selling are paused until the addresses match.');
        }
      }
    }).catch(e => { if (active) setWalletError(e.response?.data?.error || e.message || 'Sign in and verify your Solana wallet to continue.'); })
      .finally(() => { if (active) setWalletLoading(false); });
    return () => { active = false; };
  }, [walletAddress, customerId, walletCheck]);

  useEffect(() => { attempt.current += 1; setSession(null); setConsent(false); setError(''); setNotice(''); setBusy(false); }, [walletAddress, customerId, sessionPin, direction, asset, verifiedWallet]);
  useEffect(() => () => { attempt.current += 1; }, []);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => { setSession(null); setNotice('The prepared link expired. Check any purchase or sale already started before preparing another.'); }, Math.max(0, session.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [session]);

  async function prepare() {
    if (busy || walletLoading || !consent || !walletMatches || !availability.ready || status.isError) return;
    const requestId = ++attempt.current;
    const input = {...current.current, selectedWallet};
    setBusy(true); setError(''); setSession(null); setNotice('');
    try {
      let data;
      if (input.customerId) {
        // The portal authenticates the customer by signed wallet session or PIN.
        // The selected SMPF wallet must independently sign its ownership proof.
        const unlocked = getSession();
        if (unlocked?.address !== input.selectedWallet || !unlocked.secretKeyB64) throw new Error('Unlock or restore this SMPF wallet first so it can prove ownership. Your recovery phrase and private key stay on this device.');
        const challenge = await openTILL.functions.invoke('manageCustomerPortal', {action: 'wallet_ramp_challenge', customer_id: input.customerId, pin: input.sessionPin, wallet_address: input.selectedWallet, direction: input.direction, asset: input.asset});
        if (requestId !== attempt.current) return;
        const message = validateCustomerRampChallenge(challenge.data, {customerId: input.customerId, walletAddress: input.selectedWallet, direction: input.direction, asset: input.asset});
        const signingSession = getSession();
        if (signingSession?.address !== input.selectedWallet || !signingSession.secretKeyB64) throw new Error('The unlocked wallet changed. Prepare a new MoonPay link.');
        const keypair = nacl.sign.keyPair.fromSecretKey(b64ToBuf(signingSession.secretKeyB64));
        let signature;
        try {
          if (bs58.encode(keypair.publicKey) !== input.selectedWallet) throw new Error('The unlocked wallet does not match the selected wallet.');
          signature = Array.from(nacl.sign.detached(new TextEncoder().encode(message), keypair.secretKey));
        } finally { keypair.secretKey.fill(0); }
        ({data} = await openTILL.functions.invoke('manageCustomerPortal', {action: 'wallet_ramp_prepare', customer_id: input.customerId, pin: input.sessionPin, nonce: challenge.data.nonce, signature}));
      } else {
        const linked = await openTILL.functions.invoke('getMoonPayRampWallet', {});
        if (verifiedRampWallet(linked.data) !== input.selectedWallet) throw new Error('Your verified wallet changed. Refresh this page before continuing.');
        if (requestId !== attempt.current) return;
        ({data} = await openTILL.functions.invoke('prepareMoonPayRamp', {direction: input.direction, asset: input.asset}));
      }
      const url = validateRampResponse(data, {walletAddress: input.selectedWallet, direction: input.direction, asset: input.asset});
      if (requestId === attempt.current) setSession({url, walletAddress: input.selectedWallet, direction: input.direction, asset: input.asset, expiresAt: Date.now() + 5 * 60000});
    } catch (e) {
      if (requestId === attempt.current) setError(e.response?.data?.error || e.message || 'MoonPay is temporarily unavailable.');
    } finally { if (requestId === attempt.current) setBusy(false); }
  }

  async function refreshWallet() {
    setNotice(''); setError('');
    if (!customerId) {
      attempt.current += 1;
      setSession(null); setConsent(false); setBusy(false);
      setVerifiedWallet(''); setWalletLoading(true);
      setWalletCheck(value => value + 1);
    }
    try { await onBalanceRefresh?.(); setNotice('Wallet refreshed. Check MoonPay’s transaction status and your wallet; returning here does not confirm a completed transaction.'); }
    catch { setError('Could not refresh the wallet. Check its balance and MoonPay transaction status before trying again.'); }
  }

  return <section className={(compact ? 'min-w-0 flex flex-1 flex-col gap-3 p-4' : 'space-y-4 p-5')+' rounded-2xl border border-violet-200 bg-white text-slate-900'} aria-label="MoonPay buy and sell crypto">
    <div className="flex flex-wrap items-center justify-between gap-3"><img src="/moonpay-logo.svg" alt="MoonPay" className="h-7 w-auto max-w-[145px] object-contain"/><span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-900">Solana network</span></div>
    <div><h3 className="text-lg font-bold">Buy & sell crypto</h3><p className="mt-1 text-sm leading-6 text-slate-600">Buy SOL or USDC for your wallet, or sell supported crypto through MoonPay. MoonPay sets the quote, fees, payment methods and eligibility.</p></div>
    <div className={compact ? 'grid gap-3 sm:grid-cols-[minmax(0,1fr)_165px] sm:items-end' : 'space-y-4'}>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Choose buy or sell">{[['buy', 'Buy crypto', ArrowDownLeft], ['sell', 'Sell crypto', ArrowUpRight]].map(([value, label, Icon]) => <button key={value} type="button" aria-pressed={direction === value} disabled={busy} onClick={() => setDirection(value)} className={'flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-violet-500 '+(compact ? 'py-2 ' : 'py-3 ')+(direction === value ? 'border-violet-800 bg-violet-800 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100')}><Icon className="h-4 w-4 shrink-0"/>{label}</button>)}</div>
      <label className="block text-sm font-semibold">Asset<select value={asset} disabled={busy} onChange={e => setAsset(e.target.value)} className={'block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-slate-900 '+(compact ? 'mt-1 py-2' : 'mt-2 py-3')}><option value="USDC">USDC on Solana</option><option value="SOL">SOL</option></select></label>
    </div>
    <div className={'rounded-xl bg-slate-100 text-xs leading-5 '+(compact ? 'p-2.5' : 'p-3')}><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{usesSmpf ? (direction === 'buy' ? 'Receiving SMPF wallet' : 'SMPF refund wallet') : (direction === 'buy' ? 'Receiving wallet' : 'Your Solana wallet / refund address')}</p>{compact && onBalanceRefresh && <button type="button" onClick={refreshWallet} aria-label="Refresh wallet balance" className="inline-flex items-center gap-1 font-semibold text-violet-800 underline"><RefreshCw className="h-3.5 w-3.5"/>Refresh balance</button>}</div><p className="mt-1 break-all font-mono">{selectedWallet || (walletLoading ? 'Checking your wallet…' : 'No verified wallet connected')}</p>{customerId && <p className="mt-2">Your unlocked wallet will sign a fresh ownership proof when you prepare the link.</p>}</div>
    {walletError && <p role="alert" className="text-sm text-red-700">{walletError}</p>}
    {!customerId && !selectedWallet && !walletLoading && <a href="/SMPFWallet" className="inline-flex text-sm font-semibold text-violet-800 underline">Open SMPF wallet to connect or restore your wallet</a>}
    {!availability.ready || status.isError ? <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><p>{status.isLoading ? 'Checking MoonPay availability…' : status.isError ? 'Could not check MoonPay availability. Please try again.' : rampUnavailableMessage(availability.reason)}</p><button type="button" onClick={() => status.refetch()} disabled={status.isFetching} className="font-semibold underline">{status.isFetching ? 'Checking…' : 'Check availability'}</button></div> : <>
      <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={consent} disabled={busy || walletLoading || !walletMatches} onChange={e => { setConsent(e.target.checked); setSession(null); }} className="mt-1 h-4 w-4 shrink-0 accent-violet-700"/><span>I confirm this is my wallet.{customerId ? ' I allow a wallet ownership message to be signed on this device; this proof does not authorize spending.' : ' I will review MoonPay’s quote and verification requirements before proceeding.'}</span></label>
      {direction === 'sell' && <p className="text-sm leading-6 text-slate-600">You send crypto yourself only after reviewing MoonPay’s deposit instructions. Use the exact asset and Solana network shown there. openTILL does not send funds automatically.</p>}
      {session ? <a href={session.url} rel="noreferrer" onClick={event => { if (Date.now() >= session.expiresAt || !consent || !walletMatches || session.walletAddress !== selectedWallet || session.asset !== asset || session.direction !== direction) { event.preventDefault(); setSession(null); setError('Prepare a fresh MoonPay link before continuing.'); } }} className="flex items-center justify-center gap-2 rounded-xl bg-violet-800 px-4 py-3 text-sm font-bold text-white hover:bg-violet-900">Continue to MoonPay <ArrowUpRight className="h-4 w-4"/></a> : <Button type="button" className="w-full bg-violet-800 text-white hover:bg-violet-900" disabled={busy || !consent || !walletMatches || walletLoading} onClick={prepare}>{busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Preparing secure link…</> : `Prepare ${direction === 'buy' ? 'purchase' : 'sale'} on MoonPay`}</Button>}
    </>}
    <p className={(compact ? 'mt-auto ' : '')+'text-xs leading-5 text-slate-500'}>MoonPay handles identity checks, regional availability and the transaction. Opening or returning from MoonPay does not pay an openTILL order or confirm delivery.</p>
    {!compact && onBalanceRefresh && <button type="button" onClick={refreshWallet} className="inline-flex items-center gap-2 text-sm font-semibold text-violet-800 underline"><RefreshCw className="h-4 w-4"/>Refresh wallet balance</button>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}{notice && <p role="status" className="text-sm text-slate-700">{notice}</p>}
  </section>;
}
