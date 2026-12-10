import {NorthBrand} from '@/components/payment/NorthLogo';
import React, {useEffect, useRef, useState} from 'react';

let scriptPromise;
export function loadNorthCheckout() {
  if (window.checkout?.mount) return Promise.resolve(window.checkout);
  if (!scriptPromise) scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.north.com/checkout.js';
    script.onload = () => window.checkout?.mount ? resolve(window.checkout) : reject(new Error('North checkout is unavailable'));
    script.onerror = () => { scriptPromise = null; reject(new Error('Could not load North checkout')); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function northCheckoutComplete(result, sandbox) {
  return sandbox
    ? result?.status === 'simulated' && result.sandbox === true && result.provider === 'north_sandbox'
    : result?.status === 'paid' && result.sandbox !== true && result.provider !== 'north_sandbox';
}

export function northCheckoutLoadError(error, phase) {
  // Provider exceptions may contain a session token or URL. Only static,
  // explicitly recognized explanations are safe to display.
  if (phase === 'script') return 'North checkout script could not load. Check your connection and payment status before retrying. [NORTH_SCRIPT]';
  if (phase === 'listener') return 'North checkout notifications could not start. Use the payment status button below to verify the result. [NORTH_LISTENER]';
  if (error?.message === 'Invalid session token.') return 'North could not read this checkout session. Close checkout and check the same order before retrying. [NORTH_SESSION_TOKEN]';
  if (error?.message === 'Provide a container id.' || /^Element with ID "[^"]+" not found\.$/.test(String(error?.message || ''))) return 'The North checkout area is no longer available. Close checkout and reopen the same order. [NORTH_CONTAINER]';
  const kind = ['TypeError', 'SyntaxError', 'SecurityError', 'InvalidCharacterError'].includes(error?.name) ? error.name : 'Error';
  return `North checkout form could not initialize. Check its payment status before retrying. [NORTH_MOUNT_${kind}]`;
}

export default function NorthCheckout({session, confirm, onPaid, onClose, inline = false, sandbox = false}) {
  const target = useRef('north-' + crypto.randomUUID());
  const [error, setError] = useState(''), [checking, setChecking] = useState(false);
  const busy = useRef(false), epoch = useRef(0);
  const validSession = sandbox ? session.sandbox === true : session.sandbox !== true;
  const verify = async () => {
    if (busy.current || !validSession) return;
    const currentEpoch = epoch.current;
    busy.current = true; setChecking(true); setError('');
    try {
      const result = await confirm(session.id);
      if (epoch.current !== currentEpoch) return;
      if (northCheckoutComplete(result, sandbox)) onPaid(result);
      else setError(result?.status === 'declined'
        ? (sandbox ? 'North declined this sandbox test. No real payment was made.' : 'North declined the payment. No payment has been recorded.')
        : 'North has not confirmed payment yet. Check again before retrying.');
    } catch (e) {
      if (epoch.current === currentEpoch) setError(e.response?.data?.error || e.data?.error || 'Payment could not be verified. Check its status before paying again.');
    } finally {
      if (epoch.current === currentEpoch) { busy.current = false; setChecking(false); }
    }
  };

  useEffect(() => {
    epoch.current++; busy.current = false; setChecking(false); setError('');
    let active = true, unsubscribe, phase = 'script';
    if (!validSession) setError('Checkout environment does not match this payment. Close this window and start again.');
    else if (!session.resume_only) loadNorthCheckout().then(async sdk => {
      if (!active) return;
      phase = 'mount';
      await sdk.mount(session.token, target.current);
      if (!active) return;
      phase = 'listener';
      unsubscribe = sdk.onPaymentComplete(() => { if (active) void verify(); });
    }).catch(error => {
      if (active) setError(northCheckoutLoadError(error, phase));
    });
    return () => { active = false; epoch.current++; unsubscribe?.(); };
  }, [session.id, sandbox, validSession]);

  return <div className={inline ? 'w-full' : 'fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-3'} role="dialog" aria-modal="true" aria-label={sandbox ? 'North sandbox checkout — no real payment' : 'North secure checkout'}>
    <div className="bg-white text-gray-900 rounded-xl p-5 w-full max-w-xl max-h-[95vh] overflow-auto">
      <h2 className="text-xl font-bold mb-3"><NorthBrand>{sandbox ? 'Sandbox card checkout' : 'Secure card payment'}</NorthBrand></h2>
      {sandbox && <div role="status" className="mb-4 rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-amber-950">
        <p className="font-bold">Sandbox — no real payment</p>
        <p className="text-sm mt-1">Use only North-issued test card details. Do not enter a real card. This test cannot charge a customer or settle funds.</p>
        <a className="mt-2 inline-block text-sm font-semibold underline" href="https://developer.north.com/products/online/embedded-checkout/form-integration-guide" target="_blank" rel="noopener noreferrer">North sandbox testing guide</a>
      </div>}
      <p className="mb-3">{sandbox ? 'Test amount: ' : ''}${Number(session.amount).toFixed(2)} USD</p>
      {validSession && (session.resume_only ? <p>{sandbox ? 'A sandbox result is ready to verify. Confirm it below to finish this demo order.' : 'North reports an approved payment. Confirm its status below to finish this order.'}</p> : <div id={target.current} style={{width: '100%', height: 'clamp(680px, 75vh, 900px)'}}/>)}
      {error && <p role="alert" className="text-red-700 my-3">{error}</p>}
      <div className="flex gap-3 mt-4">
        <button type="button" className="bg-blue-700 text-white rounded px-4 py-2 disabled:opacity-60" disabled={checking || !validSession} onClick={verify}>{checking ? 'Checking…' : sandbox ? 'Verify sandbox result' : 'Check payment status'}</button>
        <button type="button" className="border border-gray-400 rounded px-4 py-2" onClick={onClose}>Close</button>
      </div>
      <p className="text-xs text-gray-600 mt-3">{sandbox ? 'Test card entry is hosted by North. openTILL verifies the result on the server and keeps the demo receipt marked as simulated.' : 'Card details are entered directly with North. Closing this window does not cancel an approved payment.'}</p>
    </div>
  </div>;
}
