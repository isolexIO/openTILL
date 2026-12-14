import { useState, useRef, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { authDestination } from '@/lib/authDestination';
import { walletEntryTarget } from '@/lib/canonicalAuth';
import { evmProvider, mobileWalletUrl, evmWalletOptions } from '@/lib/evmWallet';
import { Button } from '@/components/ui/button';

export default function EvmWalletLogin({ onSuccess, purpose = 'login', invitation, registration, termsAcceptance, onBusyChange, disabled = false }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const inFlight = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function login(name) {
    if (inFlight.current || disabled) return;
    const target = walletEntryTarget(purpose, invitation);
    if (target) { window.location.assign(target); return; }
    const provider = evmProvider(name);
    if (!provider) {
      if (purpose === 'link') { setError('Open this page in your wallet browser and sign in with your existing wallet first, then link your EVM wallet here.'); return; }
      window.location.assign(mobileWalletUrl(name, window.location.href));
      return;
    }
    inFlight.current = true; setBusy(true); onBusyChange?.(true); setError('');
    let options;
    try {
      options = await evmWalletOptions(provider, { purpose, invitation, registration, termsAcceptance });
      const isCurrent = options.isCurrent;
      const result = await openTILL.auth.authenticateWallet({ ...options, isCurrent: () => mounted.current && isCurrent() });
      if (purpose !== 'link') history.replaceState({}, '', window.location.pathname);
      if (onSuccess) await onSuccess(result.user);
      else if (purpose !== 'link') window.location.replace(authDestination(result.user));
      else setError('EVM wallet linked. You can now use it to sign in.');
    } catch (e) { if (mounted.current) setError(e.code === 4001 ? 'Request declined. Tap your wallet to try again.' : e.message || 'EVM wallet login failed'); }
    finally { options?.cleanup(); inFlight.current = false; if (mounted.current) { setBusy(false); onBusyChange?.(false); } }
  }
  return <div className="space-y-3 rounded-lg border border-slate-300 bg-white p-4 text-slate-900">
    <p className="font-semibold">{purpose === 'link' ? 'Link an EVM login wallet' : 'Ethereum / EVM wallet'}</p>
    <Button type="button" variant="outline" className="w-full" disabled={busy || disabled} onClick={() => login('metamask')}>{busy ? 'Approve in your wallet…' : 'Continue with MetaMask'}</Button>
    <Button type="button" variant="outline" className="w-full" disabled={busy || disabled} onClick={() => login('phantom')}>Continue with Phantom (EVM)</Button>
    <p className="text-xs text-slate-600">{purpose === 'signup' ? 'Sign the short confirmation to accept the terms and create your account. No payment is requested.' : 'Approve a fee-free sign-in message. Use the EVM address linked to your account, or activate it with your invitation.'}</p>
    {error && <p role="status" className="text-sm text-red-700">{error}</p>}
  </div>;
}
