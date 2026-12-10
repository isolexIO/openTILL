import React, {useCallback, useEffect, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {CheckCircle2, CreditCard, Loader2, Smartphone} from 'lucide-react';

const sdkLoads = new Map();
function loadPayPal(environment) {
  if (!['production', 'live', 'sandbox'].includes(environment)) return Promise.reject(new Error('Payment environment is unavailable.'));
  const host = environment === 'sandbox' ? 'www.sandbox.paypal.com' : 'www.paypal.com';
  if (!sdkLoads.has(host)) {
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `https://${host}/web-sdk/v6/core`;
      script.async = true;
      script.onload = () => {
        if (window.paypal?.createInstance) resolve(window.paypal);
        else { sdkLoads.delete(host); script.remove(); reject(new Error('PayPal could not initialize.')); }
      };
      script.onerror = () => { sdkLoads.delete(host); reject(new Error('PayPal could not load. Check your connection and try again.')); };
      document.head.appendChild(script);
    });
    sdkLoads.set(host, promise);
  }
  return sdkLoads.get(host);
}

const complete = data => data?.status === 'paid';
const terminalFailure = data => ['failed', 'cancelled'].includes(data?.status);
const waitingForCapture = data => ['creating', 'capturing', 'uncertain', 'pending_capture', 'reconciliation_required', 'review_required'].includes(data?.status);

export default function PayPalCheckout(props) {
  return <PayPalCheckoutSession key={JSON.stringify(props.existing || props.target || {})} {...props}/>;
}

function PayPalCheckoutSession({target, existing, onPaid, onClose, inline = false, showPhone = true}) {
  const [checkout, setCheckout] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sdkReady, setSdkReady] = useState(false);
  const [cardEligible, setCardEligible] = useState(false);
  const [paypalEligible, setPaypalEligible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [paid, setPaid] = useState(false);
  const [qr, setQr] = useState('');
  const [phoneOpen, setPhoneOpen] = useState(false);
  const fields = useRef({}), cardSession = useRef(null), walletSession = useRef(null);
  const paypalButton = useRef(null), busyRef = useRef(false), finished = useRef(false), loadAttempt = useRef(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const callback = useRef(onPaid); callback.current = onPaid;
  const identity = JSON.stringify(existing || target || {});

  const finish = useCallback(result => {
    if (!mounted.current || !complete(result) || finished.current) return false;
    finished.current = true; setPaid(true); setBusy(false); busyRef.current = false;
    callback.current?.(result);
    return true;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    if (!loadAttempt.current || loadAttempt.current.identity !== identity) {
      loadAttempt.current = {identity, promise: openTILL.functions.invoke(existing ? 'getPayPalCheckout' : 'createPayPalCheckout', existing || target || {})};
    }
    loadAttempt.current.promise.then(({data}) => {
      if (!active) return;
      const value = {...existing, ...data};
      if (!value.checkout_id || !value.checkout_token) throw new Error('Payment checkout is unavailable.');
      setCheckout(value); finish(value);
    }).catch(e => { if (active) setError(e.message || 'Could not open checkout.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [identity, finish]);

  const checkStatus = useCallback(async (quiet = false) => {
    if (!checkout?.checkout_id || finished.current) return;
    if (!quiet) {setChecking(true); setError('');}
    try {
      const {data} = await openTILL.functions.invoke('getPayPalCheckout', {checkout_id:checkout.checkout_id, checkout_token:checkout.checkout_token});
      if (!mounted.current) return;
      setCheckout(previous => ({...previous, ...data}));
      if (!finish(data) && !quiet) setError(waitingForCapture(data) ? 'Payment verification is in progress. Check the status before trying to pay again.' : 'Payment has not been completed yet.');
    } catch (e) { if (!quiet) setError(e.message || 'Payment status could not be checked.'); }
    finally { if (!quiet) setChecking(false); }
  }, [checkout?.checkout_id, checkout?.checkout_token, finish]);

  const capture = useCallback(async orderId => {
    if (!mounted.current || finished.current) return;
    if (orderId !== checkout?.paypal_order_id) throw new Error('Payment order did not match this checkout.');
    setBusy(true); busyRef.current = true; setError('');
    try {
      const {data} = await openTILL.functions.invoke('capturePayPalCheckout', {checkout_id:checkout.checkout_id, checkout_token:checkout.checkout_token});
      if (!mounted.current) return;
      setCheckout(previous => ({...previous, ...data}));
      if (!finish(data)) setError('PayPal has not confirmed the payment. Check its status before paying again.');
    } catch (e) {
      setCheckout(previous => ({...previous, status:'uncertain'}));
      setError(e.message || 'The payment result is not confirmed. Check its status before paying again.');
    } finally { setBusy(false); busyRef.current = false; }
  }, [checkout?.checkout_id, checkout?.checkout_token, checkout?.paypal_order_id, finish]);

  useEffect(() => {
    if (!checkout?.checkout_id || paid || terminalFailure(checkout)) return;
    const timer = setInterval(() => { if (!busyRef.current) void checkStatus(true); }, 4000);
    return () => clearInterval(timer);
  }, [checkout?.checkout_id, checkout?.status, paid, checkStatus]);

  useEffect(() => {
    if (!checkout?.client_id || !checkout?.paypal_order_id || paid || terminalFailure(checkout) || waitingForCapture(checkout)) return;
    let active = true;
    const fieldNodes = [];
    setSdkReady(false);
    (async () => {
      const paypal = await loadPayPal(checkout.environment);
      if (!active) return;
      const sdk = await paypal.createInstance({clientId:checkout.client_id, components:['paypal-payments', 'card-fields'], pageType:'checkout'});
      const methods = await sdk.findEligibleMethods({currencyCode:checkout.currency || 'USD'});
      if (!active) return;
      const cards = methods.isEligible('advanced_cards');
      const wallet = methods.isEligible('paypal');
      setCardEligible(cards); setPaypalEligible(wallet);
      if (cards) {
        const session = sdk.createCardFieldsOneTimePaymentSession();
        cardSession.current = session;
        for (const [type, placeholder] of [['number','Card number'], ['expiry','MM/YY'], ['cvv','Security code']]) {
          const field = session.createCardFieldsComponent({type, placeholder, ariaLabel:placeholder, style:{input:{fontSize:'16px',color:'#111827',fontFamily:'Arial, sans-serif'}}});
          fields.current[type]?.replaceChildren(field); fieldNodes.push(field);
        }
      }
      if (wallet) {
        const session = sdk.createPayPalOneTimePaymentSession({
          onApprove: data => capture(data.orderId),
          onCancel: () => { if (active) {setBusy(false);busyRef.current=false;setError('The PayPal window closed. Check payment status before retrying; closing a window does not cancel a submitted payment.');void checkStatus(true);} },
          onError: () => { if (active) {setBusy(false);busyRef.current=false;setError('PayPal could not complete this payment. Check payment status before retrying.');} },
        });
        walletSession.current = session;
        if (session.hasReturned()) await session.resume();
      }
      if (active) setSdkReady(true);
    })().catch(e => { if (active) setError(e.message || 'PayPal checkout could not load.'); });
    return () => {active=false;cardSession.current=null;walletSession.current=null;fieldNodes.forEach(node=>node.remove());};
  }, [checkout?.checkout_id, checkout?.client_id, checkout?.paypal_order_id, checkout?.environment, checkout?.currency, checkout?.status, paid, capture]);

  const startWallet = useCallback(async () => {
    if (!walletSession.current || busyRef.current || paid || terminalFailure(checkout) || waitingForCapture(checkout)) return;
    setError(''); setBusy(true); busyRef.current=true;
    try {await walletSession.current.start({presentationMode:'auto'}, Promise.resolve({orderId:checkout.paypal_order_id}));}
    catch {setError('PayPal checkout could not open. Check payment status before retrying.');}
    finally {setBusy(false);busyRef.current=false;}
  }, [checkout?.paypal_order_id, checkout?.status, paid]);

  useEffect(() => {
    const button = paypalButton.current;
    if (!button || !paypalEligible || !sdkReady) return;
    button.addEventListener('click', startWallet);
    return () => button.removeEventListener('click', startWallet);
  }, [paypalEligible, sdkReady, startWallet]);

  const submitCard = async event => {
    event.preventDefault();
    if (!cardSession.current || busyRef.current || terminalFailure(checkout) || waitingForCapture(checkout)) return;
    setBusy(true);busyRef.current=true;setError('');
    try {
      const result = await cardSession.current.submit(checkout.paypal_order_id);
      if (result.state === 'succeeded') await capture(result.data?.orderId);
      else setError(result.state === 'canceled' ? 'Card verification was canceled. You can try again.' : 'The card payment could not be approved. Check the details or choose another payment method.');
    } catch {setError('The card payment could not be completed. Check payment status before retrying.');}
    finally {setBusy(false);busyRef.current=false;}
  };

  const phoneUrl = checkout?.checkout_id && checkout?.checkout_token
    ? new URL('/PayPalCheckout#id='+encodeURIComponent(checkout.checkout_id)+'&token='+encodeURIComponent(checkout.checkout_token), window.location.origin).href : '';
  useEffect(() => {
    let active=true;
    if (phoneOpen && phoneUrl) QRCode.toDataURL(phoneUrl,{width:240,margin:2,errorCorrectionLevel:'M'}).then(value=>{if(active)setQr(value);}).catch(()=>{if(active)setError('The phone QR code could not be generated. Use the checkout link below.');});
    return()=>{active=false;};
  }, [phoneOpen,phoneUrl]);
  const amount = new Intl.NumberFormat('en-US',{style:'currency',currency:checkout?.currency||'USD'}).format(Number(checkout?.amount)||0);
  const blocked = busy || terminalFailure(checkout) || waitingForCapture(checkout);

  return <div className={inline ? 'w-full' : 'fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-3'} role={inline ? undefined : 'dialog'} aria-modal={inline ? undefined : true} aria-label="PayPal secure checkout">
    <section className="bg-white text-gray-900 rounded-2xl p-5 sm:p-7 w-full max-w-xl mx-auto max-h-[94vh] overflow-y-auto shadow-xl">
      <div className="flex items-center gap-3 mb-3"><CreditCard className="w-7 h-7 text-blue-700"/><h2 className="text-xl font-bold">Secure card checkout</h2></div>
      <p className="text-sm text-gray-600 mb-4">Powered by PayPal</p>
      {checkout && <p className="text-3xl font-bold mb-5">{amount}</p>}
      {checkout?.environment==='sandbox' && <p className="rounded-lg p-3 bg-amber-50 text-amber-900 mb-4">Sandbox test checkout. No real payment will be collected.</p>}
      {loading && <p className="flex items-center gap-2"><Loader2 className="w-5 h-5 animate-spin"/>Preparing checkout…</p>}
      {paid ? <div role="status" className="py-8 text-center"><CheckCircle2 className="w-14 h-14 text-green-600 mx-auto mb-3"/><h3 className="text-xl font-semibold">Payment complete</h3><p className="text-gray-600 mt-2">Your payment has been verified. You can return to the merchant.</p></div> : <>
        {!loading && checkout && !sdkReady && !terminalFailure(checkout) && !waitingForCapture(checkout) && <p className="text-sm text-gray-600 mb-3">Loading secure payment fields…</p>}
        <form onSubmit={submitCard} className={cardEligible && !terminalFailure(checkout) && !waitingForCapture(checkout) ? 'space-y-4' : 'hidden'}>
          <div><p className="text-sm font-medium mb-2">Card number</p><div ref={node=>{fields.current.number=node;}} className="h-12 w-full border border-gray-400 rounded-lg px-3"/></div>
          <div className="grid grid-cols-2 gap-3"><div><p className="text-sm font-medium mb-2">Expiration date</p><div ref={node=>{fields.current.expiry=node;}} className="h-12 w-full border border-gray-400 rounded-lg px-3"/></div><div><p className="text-sm font-medium mb-2">Security code</p><div ref={node=>{fields.current.cvv=node;}} className="h-12 w-full border border-gray-400 rounded-lg px-3"/></div></div>
          <Button type="submit" className="w-full bg-blue-700 hover:bg-blue-800 text-white" disabled={!sdkReady || blocked}>{busy ? 'Confirming payment…' : `Pay ${amount}`}</Button>
        </form>
        {sdkReady && !cardEligible && !terminalFailure(checkout) && !waitingForCapture(checkout) && <p className="text-sm text-gray-700 mb-3">Card fields are not available for this checkout. {paypalEligible ? 'You can continue with PayPal below.' : 'Choose another available payment method or contact the merchant.'}</p>}
        {paypalEligible && !terminalFailure(checkout) && !waitingForCapture(checkout) && <div className={blocked ? 'mt-5 pointer-events-none opacity-60' : 'mt-5'} aria-disabled={blocked}><paypal-button ref={paypalButton} type="pay" class="paypal-gold" style={{width:'100%'}}/></div>}
        {terminalFailure(checkout) && <p role="status" className="bg-amber-50 text-amber-900 rounded-lg p-3">This checkout is no longer available. Return to the merchant for a new payment link.</p>}
        {waitingForCapture(checkout) && <p role="status" className="bg-blue-50 text-blue-900 rounded-lg p-3">Payment verification is in progress. Check its status before trying to pay again.</p>}
        {showPhone && phoneUrl && <div className="mt-5 border-t pt-4"><Button variant="outline" className="w-full" onClick={()=>setPhoneOpen(value=>!value)}><Smartphone className="w-4 h-4 mr-2"/>Pay on your phone</Button>{phoneOpen && <div className="text-center mt-4">{qr && <img src={qr} alt="Scan to open this payment on your phone" className="w-60 h-60 mx-auto"/>}<p className="text-sm text-gray-600 my-2">Scan with your phone camera. This opens the same checkout.</p><a href={phoneUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Open payment page</a></div>}</div>}
      </>}
      {error && <p role="alert" className="text-red-700 bg-red-50 rounded-lg p-3 mt-4">{error}</p>}
      <div className="flex gap-3 mt-5">{checkout && !paid && <Button variant="outline" onClick={()=>checkStatus(false)} disabled={checking || busy}>{checking ? 'Checking…' : 'Check payment status'}</Button>}{onClose && <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>}</div>
      <p className="text-xs text-gray-600 mt-4">Card details go directly to PayPal. Closing checkout does not cancel a payment already submitted.</p>
    </section>
  </div>;
}
