import React, {useEffect, useRef, useState} from 'react';
import {NorthBrand} from '@/components/payment/NorthLogo';
import {loadNorthCheckout, northCheckoutLoadError} from '@/components/payment/NorthCheckout';

export function northStorageComplete(result, sessionId) {
  return result?.status === 'stored' && result.provider === 'north_storage'
    && result.transaction_type === 'STORAGE' && result.session_id === sessionId
    && result.sandbox !== true;
}

// Card entry belongs to North's Fields checkout. A storage approval is never a
// payment receipt and cannot call the invoice's onPaid handler.
export default function NorthStorageCheckout({session, confirm, onStored, onClose}) {
  const target = useRef('north-storage-' + crypto.randomUUID());
  const sdk = useRef(null), epoch = useRef(0), checking = useRef(false), submitting = useRef(false);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false), [error, setError] = useState('');
  const valid = session?.transaction_type === 'STORAGE' && session.mode === 'fields'
    && session.amount === 0 && session.sandbox !== true && typeof session.id === 'string';

  const verify = async () => {
    if (!valid || checking.current) return;
    const current = epoch.current;
    checking.current = true; setBusy(true); setError('');
    try {
      const result = await confirm(session.id);
      if (epoch.current !== current) return;
      if (northStorageComplete(result, session.id)) onStored(result);
      else setError(result?.status === 'declined'
        ? 'North declined card storage. Automatic billing has not been activated.'
        : 'Card storage is not confirmed yet. Check its status before trying again.');
    } catch (e) {
      if (epoch.current === current) setError(e.response?.data?.error || 'Card storage could not be verified. Check its status before trying again.');
    } finally {
      if (epoch.current === current) {checking.current = false; setBusy(false);}
    }
  };

  useEffect(() => {
    epoch.current++; checking.current = false; submitting.current = false; sdk.current = null;
    setReady(false); setBusy(false); setSubmitted(false); setError('');
    let active = true, unsubscribe, phase = 'script';
    if (!valid) setError('This session is not a verified card-storage checkout. Close it and contact the merchant.');
    else if (!session.resume_only) loadNorthCheckout().then(async provider => {
      if (!active) return;
      phase = 'mount';
      await provider.mount(session.token, target.current);
      if (!active) return;
      phase = 'listener';
      unsubscribe = provider.onPaymentComplete(() => {if (active) void verify();});
      if (typeof provider.submit !== 'function') throw new Error('Fields submission unavailable');
      sdk.current = provider; setReady(true);
    }).catch(e => {if (active) setError(northCheckoutLoadError(e, phase));});
    return () => {active = false; epoch.current++; sdk.current = null; unsubscribe?.();};
  }, [session.id, valid]);

  const submit = async () => {
    if (!valid || !ready || submitted || submitting.current || checking.current || !sdk.current) return;
    const current = epoch.current;
    submitting.current = true; setBusy(true); setSubmitted(true); setError('');
    try {
      // Neither the return value nor the client callback can authorize billing.
      await sdk.current.submit();
    } catch {
      // The request may have reached North. Always verify the same session.
    } finally {
      if (epoch.current === current) {submitting.current = false; setBusy(false); await verify();}
    }
  };

  return <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Authorize automatic billing">
    <div className="bg-white text-gray-900 rounded-xl p-5 w-full max-w-xl max-h-[95vh] overflow-auto">
      <h2 className="text-xl font-bold mb-3"><NorthBrand>Save card for automatic billing</NorthBrand></h2>
      <p className="mb-3 text-sm">North will verify and store your card using a $0.00 authorization. This step does not pay an invoice or charge the recurring amount. Your approved schedule starts only after the server verifies card storage.</p>
      {valid && (session.resume_only ? <p>Check the existing card-storage result below.</p> : <div id={target.current} style={{width:'100%', height:'clamp(500px, 65vh, 850px)'}}/>)}
      {error && <p role="alert" className="my-3 text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-3 mt-4">
        {!session.resume_only && <button type="button" className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-60" disabled={!valid || !ready || busy || submitted} onClick={submit}>{submitted ? 'Card submitted for verification' : 'Save card and authorize billing'}</button>}
        <button type="button" className="rounded border border-gray-400 px-4 py-2 disabled:opacity-60" disabled={!valid || busy} onClick={verify}>{busy ? 'Checking…' : 'Check card setup'}</button>
        <button type="button" className="rounded border border-gray-400 px-4 py-2" onClick={onClose}>Close</button>
      </div>
      <p className="mt-3 text-xs text-gray-600">Card details go directly to North. Closing this window does not cancel a submitted authorization. Use the invoice page to check or cancel future billing.</p>
    </div>
  </div>;
}
