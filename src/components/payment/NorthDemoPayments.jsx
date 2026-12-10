import React, {useEffect, useRef, useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import NorthCheckout from '@/components/payment/NorthCheckout';

const invoke = (name, body) => openTILL.functions.invoke(name, body);
const message = error => error?.response?.data?.error || error?.data?.error || error?.message || 'North sandbox is unavailable.';

function useDemoStatus(merchantId) {
  const [status, setStatus] = useState(null), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus(null); setError('');
    if (!merchantId || merchantId === 'demo') return;
    invoke('getNorthDemoPaymentStatus', {merchant_id: merchantId}).then(({data}) => {
      if (!active) return;
      if (data?.success !== true || data.sandbox !== true) throw new Error('North sandbox status could not be verified.');
      setStatus(data);
    }).catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [merchantId, revision]);
  return {status, error, refresh: () => setRevision(value => value + 1)};
}

export function NorthDemoPaymentOption({merchantId, orderId, onSelect}) {
  const {status, error, refresh} = useDemoStatus(merchantId);
  const ready = status?.can_test === true;
  return <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 space-y-2">
    <p className="font-semibold">North sandbox — no real payment</p>
    <p className="text-sm">Try North’s hosted card checkout using provider test cards. The server verifies the test result before completing the demo receipt.</p>
    <button type="button" className="rounded bg-amber-950 text-white px-4 py-2 font-medium disabled:opacity-60" disabled={!ready || !orderId} onClick={() => { if (ready && orderId) onSelect(); }}>Open North sandbox checkout</button>
    {!ready && <p role={error ? 'alert' : 'status'} className="text-sm">{error || status?.reason || 'Checking sandbox availability…'}</p>}
    {ready && !orderId && <p role="status" className="text-sm">Wait for the demo order to save, then open checkout.</p>}
    {error && <button type="button" className="text-sm underline" onClick={refresh}>Retry sandbox status</button>}
  </div>;
}

export function NorthDemoSetup({merchantId}) {
  const {status, error, refresh} = useDemoStatus(merchantId);
  return <section aria-label="North online checkout sandbox" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-5 text-amber-950 space-y-3">
    <h2 className="text-xl font-bold">North online checkout sandbox</h2>
    <p className="font-semibold">No real payments, fees or settlements</p>
    <p>Embedded Checkout is for online orders, invoices and payment links. It is not offered in POS, which uses in-person payments only.</p>
    <p role={error ? 'alert' : 'status'}>{error || (status?.can_test ? 'Online sandbox configuration verified for this demo merchant.' : status?.reason || 'Checking sandbox availability…')}</p>
    <p className="text-sm">POS card payments require a supported, configured card terminal. The POS demo simulates that in-person flow without requesting card details. Hosted checkout testing does not verify a physical terminal or enable live processing.</p>
    <button type="button" className="rounded border border-amber-700 px-4 py-2" onClick={refresh}>Refresh sandbox status</button>
    <p className="text-sm">Live North onboarding, approval and activation are still required for a real merchant.</p>
  </section>;
}

export function NorthDemoCheckout(props) {
  return <NorthDemoCheckoutSession key={`${props.merchantId}:${props.orderId}`} {...props}/>;
}

function NorthDemoCheckoutSession({merchantId, orderId, onComplete, onClose}) {
  const [session, setSession] = useState(null), [error, setError] = useState(''), [starting, setStarting] = useState(true);
  const epoch = useRef(0), busy = useRef(false);
  const start = async () => {
    if (busy.current) return;
    busy.current = true;
    const currentEpoch = epoch.current;
    setStarting(true); setError('');
    try {
      const {data} = await invoke('createNorthDemoCheckoutSession', {merchant_id: merchantId, order_id: orderId});
      if (epoch.current !== currentEpoch) return;
      if (data?.success !== true || data.sandbox !== true || data.provider !== 'north_sandbox' || data.north_session?.sandbox !== true || !data.north_session.id || data.session_id !== data.north_session.id) throw new Error('North did not return a verified sandbox session.');
      setSession(data.north_session);
    } catch (error) {
      if (epoch.current === currentEpoch) setError(message(error));
    } finally {
      if (epoch.current === currentEpoch) { busy.current = false; setStarting(false); }
    }
  };
  useEffect(() => {
    void start();
    return () => { epoch.current++; busy.current = false; };
  }, []);

  if (session) return <NorthCheckout session={session} sandbox onClose={onClose} confirm={async sessionId => {
    const {data} = await invoke('confirmNorthDemoOrderPayment', {merchant_id: merchantId, order_id: orderId, session_id: sessionId});
    if (data?.sandbox !== true || data.provider !== 'north_sandbox' || data.order_id !== orderId || data.session_id !== sessionId) throw new Error('Sandbox confirmation did not match this demo order.');
    return data;
  }} onPaid={result => { if (result.status === 'simulated' && result.sandbox === true && result.provider === 'north_sandbox') onComplete(result); }}/>;

  return <div role="dialog" aria-modal="true" aria-label="Preparing North sandbox checkout" className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-3"><div className="rounded-xl bg-white text-gray-900 p-5 w-full max-w-xl space-y-4">
    <h2 className="text-xl font-bold">North sandbox — no real payment</h2>
    <p>Use North-issued test cards only. No customer funds will move.</p>
    {starting && <p role="status">Preparing the sandbox checkout…</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex gap-3">{error && <button type="button" className="rounded bg-blue-700 text-white px-4 py-2 disabled:opacity-60" disabled={starting} onClick={start}>Retry sandbox checkout</button>}<button type="button" className="rounded border border-gray-400 px-4 py-2" onClick={onClose}>Close</button></div>
  </div></div>;
}
