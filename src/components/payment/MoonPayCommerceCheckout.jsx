import {useCallback,useEffect,useRef,useState} from 'react';
import QRCode from 'qrcode';
import {openTILL} from '@/api/openTILLClient';
import {commerceCheckoutURL,commercePaymentConfirmed,verifiedCommerceCheckout} from '@/lib/moonPayCommerce';
import {useQuoteExpiry} from '@/lib/useQuoteExpiry';
import {assertPaymentQuoteOpen} from '@/lib/paymentQuoteExpiry';
import {Button} from '@/components/ui/button';
import {CheckCircle2,ExternalLink,Loader2} from 'lucide-react';

export default function MoonPayCommerceCheckout(props){
  return <CheckoutSession key={JSON.stringify(props.existing||props.target)} {...props}/>;
}
function CheckoutSession({target,existing,request,onPaid,onClose,inline=false}){
  const [checkout,setCheckout]=useState(null),[loading,setLoading]=useState(true),[checking,setChecking]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[qr,setQr]=useState(''),[paid,setPaid]=useState(false);
  const mounted=useRef(false),finished=useRef(false),busy=useRef(false),attempt=useRef(null),checkoutRef=useRef(null);
  const requestRef=useRef(request),paidCallback=useRef(onPaid);requestRef.current=request||openTILL.functions.invoke;paidCallback.current=onPaid;
  const {expired,secondsLeft}=useQuoteExpiry(checkout?.expires_at);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false};},[]);
  const accept=useCallback((data,expected)=>{
    const value=verifiedCommerceCheckout(data,expected);checkoutRef.current=value;setCheckout(value);
    if(commercePaymentConfirmed(value,expected)&&!finished.current){finished.current=true;setPaid(true);paidCallback.current?.(value);}
    return value;
  },[]);
  useEffect(()=>{let active=true;if(!attempt.current)attempt.current=requestRef.current(existing?'getMoonPayCommerceCheckout':'createMoonPayCommerceCheckout',existing||target||{});
    attempt.current.then(({data})=>{if(active)accept(data,existing);}).catch(e=>{if(active)setError(e.message||'Could not prepare checkout. Check payment status before paying again.');}).finally(()=>{if(active)setLoading(false);});return()=>{active=false};
  },[accept]);
  const check=useCallback(async(quiet=false)=>{
    const current=checkoutRef.current;if(!current||finished.current||busy.current)return;busy.current=true;if(!quiet){setChecking(true);setError('');}
    try{const {data}=await requestRef.current('getMoonPayCommerceCheckout',{checkout_id:current.checkout_id,checkout_token:current.checkout_token});if(!mounted.current)return;accept(data,current);if(!quiet&&data.status!=='paid')setNotice('Payment is not yet verified. Check the original payment before paying again.');}
    catch(e){if(mounted.current&&!quiet)setError(e.message||'Payment verification is unavailable. Do not start another payment until its status is known.');}
    finally{busy.current=false;if(mounted.current)setChecking(false);}
  },[accept]);
  useEffect(()=>{if(!checkout||paid)return;const timer=setInterval(()=>check(true),5000);const focus=()=>check(true);window.addEventListener('focus',focus);return()=>{clearInterval(timer);window.removeEventListener('focus',focus);};},[checkout?.checkout_id,paid,check]);
  let paymentURL='';if(checkout&&!paid&&!expired&&!['failed','cancelled','expired','uncertain','needs_reconciliation'].includes(checkout.status)){try{paymentURL=commerceCheckoutURL(checkout);}catch{/* Never expose an unverified provider link. */}}
  useEffect(()=>{let active=true;setQr('');if(paymentURL)QRCode.toDataURL(paymentURL,{width:256,margin:2,errorCorrectionLevel:'M'}).then(value=>{if(active)setQr(value);}).catch(()=>{if(active)setError('The QR could not load. You can use the verified payment link.');});return()=>{active=false};},[paymentURL]);
  function openPayment(event){try{assertPaymentQuoteOpen(checkout?.expires_at);commerceCheckoutURL(checkout);}catch(e){event.preventDefault();setError(e.message);}}
  return <div className={inline?'w-full':'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3'} role={inline?undefined:'dialog'} aria-modal={inline?undefined:true} aria-label="Merchant card checkout"><section className="mx-auto max-h-[94vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 text-slate-900 shadow-xl sm:p-7">
    <h2 className="text-xl font-bold">Pay by card</h2><p className="text-sm text-slate-600">Secure checkout through MoonPay Commerce. Merchant settlement is USDC on Solana; you do not need DUC.</p>
    {checkout&&<p className="text-3xl font-bold">{new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(checkout.amount))}</p>}
    {loading&&<p className="flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin"/>Preparing your merchant checkout…</p>}
    {paid?<div role="status" className="py-5 text-center"><CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-emerald-600"/><h3 className="font-bold">Payment verified</h3><p className="text-sm text-slate-600">Your merchant has received a verified payment result.</p></div>:<>
      {paymentURL?<><p className="text-center text-sm">Scan with your phone camera or open checkout below.</p>{qr&&<img src={qr} alt="Open this merchant card checkout on your phone" width="256" height="256" className="mx-auto rounded-lg bg-white"/>}<a href={paymentURL} onClick={openPayment} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white">Open secure card checkout<ExternalLink className="h-4 w-4"/></a><p className="text-center text-xs text-slate-600">Checkout link expires in {Math.floor(secondsLeft/60)}:{String(secondsLeft%60).padStart(2,'0')}. Provider eligibility and fees are shown before approval.</p></>:checkout&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">This payment link is not available. Check the status of any payment already started. Return to the merchant if a new checkout is needed.</p>}
      {checkout&&<Button variant="outline" className="w-full" disabled={checking} onClick={()=>check(false)}>{checking?'Checking…':'Check payment status'}</Button>}
    </>}
    {notice&&<p role="status" className="text-sm text-slate-700">{notice}</p>}{error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {onClose&&<Button variant="outline" onClick={onClose}>Return to merchant</Button>}
    <p className="text-xs text-slate-600">Opening or returning from checkout does not confirm payment. The server verifies the provider result and USDC transfer before completing your order. Closing this window does not cancel a payment already submitted.</p>
  </section></div>;
}
