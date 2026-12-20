import SiteInvoicePayment from '@/components/payment/SiteInvoicePayment';
import {invoiceCardProvider} from '@/lib/moonPayCommerce';
import {stripeMerchantRequest,openStripeURL} from '@/lib/stripeMerchantClient';
import MoonPayCommerceCheckout from '@/components/payment/MoonPayCommerceCheckout';
import useMerchantPayments from '@/hooks/useMerchantPayments';
import PayPalCheckout from '@/components/payment/PayPalCheckout';
import SolanaPayScreen from '@/components/customer-display/SolanaPayScreen';
import DUCSubscriptionCheckout from '@/components/payment/DUCSubscriptionCheckout';
import NorthLogo from '@/components/payment/NorthLogo';
import NorthCheckout from '@/components/payment/NorthCheckout';
import NorthStorageCheckout from '@/components/payment/NorthStorageCheckout';
import React, { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CheckCircle2, Loader2, AlertCircle, CreditCard } from 'lucide-react';

export default function PayInvoice() {
  const [params]=useSearchParams();
  if(params.has('site_invoice'))return <SiteInvoicePayment key={params.get('site_invoice')} invoiceId={params.get('site_invoice')}/>;
  return <MerchantInvoicePayment/>;
}
function MerchantInvoicePayment() {
  const [commerceTarget,setCommerceTarget] = useState(null);
  const [paypalTarget,setPaypalTarget] = useState(null);
  const [merchantId,setMerchantId] = useState(null);
  const [solanaSettings, setSolanaSettings] = useState(null);
  const [showSolana, setShowSolana] = useState(false);
  const [params] = useSearchParams();
  const invoiceId = params.get('invoice');
  const token = params.get('token');
  const paid = params.get('paid') === '1';
  const canceled = params.get('canceled') === '1';
  const sessionId = params.get('session_id');

  const [northSession,setNorthSession] = useState(null);
  const [storageSession,setStorageSession] = useState(null);
  const [recurring,setRecurring]=useState(null),[consent,setConsent]=useState(false);
  const [invoice, setInvoice] = useState(null);
  const {cardProvider,northCardsAvailable,solanaPayAvailable,currency:catalogCurrency} = useMerchantPayments(merchantId || invoice?.merchant_id);
  const invoiceCurrency=String(invoice?.currency||'USD').toUpperCase();
  const currencyMatches=cardProvider==='stripe'?invoiceCurrency===String(catalogCurrency||'').toUpperCase():invoiceCurrency==='USD';
  const invoiceProvider=currencyMatches?invoiceCardProvider({recurring,provider:cardProvider,northAvailable:northCardsAvailable}):null;
  const cardsAvailable=!!invoiceProvider,paypalAvailable=invoiceProvider==='paypal',commerceAvailable=invoiceProvider==='moonpay_commerce';
  const [merchantName, setMerchantName] = useState('');
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmedPaid, setConfirmedPaid] = useState(false);

  const fmtMoney = (n, c) => new Intl.NumberFormat('en-US', { style: 'currency', currency: c || 'USD' }).format(n || 0);

  const refreshInvoice = async () => {
    const {data} = await openTILL.functions.invoke('getInvoicePublic', {invoice_id:invoiceId,token});
    setInvoice(data.invoice); setRecurring(data.recurring || null);
  };

  const startStorage = async () => {
    if (!consent || !recurring?.enrollment_available || paying) return;
    setPaying(true); setError(null);
    try {
      const {data} = await openTILL.functions.invoke('createNorthStorageSession', {invoice_id:invoiceId,token,recurring_consent:true,terms_hash:recurring.terms_hash});
      if (data?.status === 'stored' && data.provider === 'north_storage' && data.transaction_type === 'STORAGE' && data.sandbox !== true) {
        setConsent(false); await refreshInvoice(); return;
      }
      const session = data?.north_session;
      if (session?.transaction_type !== 'STORAGE' || session.mode !== 'fields' || session.amount !== 0 || session.sandbox === true) throw new Error('Card storage could not be started. Contact the merchant.');
      setStorageSession(session);
    } catch (e) {setError(e.response?.data?.error || e.message || 'Card storage could not be started.');}
    finally {setPaying(false);}
  };

  const cancelRecurring = async () => {
    try {
      await openTILL.functions.invoke('cancelNorthRecurring',{invoice_id:invoiceId,token});
      setStorageSession(null); setConsent(false);
      setRecurring(current=>({...current,state:'cancelled',enrollment_available:false}));
    } catch {setError('Could not cancel recurring billing. Contact the merchant.');}
  };

  useEffect(() => {
    (async () => {
      if (!invoiceId || !token) {
        setError('Invalid payment link.');
        setLoading(false);
        return;
      }
      try {
        const res = await openTILL.functions.invoke('getInvoicePublic', { invoice_id: invoiceId, token });
        setInvoice(res.data.invoice);
        setMerchantId(res.data.merchant_id || res.data.invoice?.merchant_id);
        setSolanaSettings(res.data.solana_pay || null);
        setRecurring(res.data.recurring||null);
        setMerchantName(res.data.merchant_name);

        if (paid && sessionId && res.data.invoice?.invoice_type!=='subscription_plan_change') {
          setConfirming(true);
          try {
            const r = await openTILL.functions.invoke('confirmInvoicePayment', { invoice_id: invoiceId, token, session_id: sessionId });
            if (r.data?.status === 'paid') setConfirmedPaid(true);
          } catch (_) {
            // leave as not confirmed
          } finally {
            setConfirming(false);
          }
        }
      } catch (e) {
        setError(e.response?.data?.error || e.message || 'Unable to load invoice');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const pay = async () => {
    if (!cardsAvailable) return;
    if(invoiceProvider==='stripe'){setPaying(true);setError(null);try{const result=await stripeMerchantRequest('checkout',{target_type:'invoice',invoice_id:invoiceId,token});if(result.paid)setConfirmedPaid(true);else openStripeURL(result.url);}catch(e){setError(e.message);}finally{setPaying(false);}return;}
    if(commerceAvailable){setCommerceTarget({target_type:'invoice',invoice_id:invoiceId,invoice_token:token,merchant_id:merchantId||invoice?.merchant_id});return;}
    if(paypalAvailable){setPaypalTarget({target_type:'invoice',invoice_id:invoiceId,invoice_token:token,merchant_id:merchantId||invoice?.merchant_id});return;}
    try {
      setPaying(true);
      const res = await openTILL.functions.invoke('createInvoiceCheckoutSession', { invoice_id: invoiceId, token,recurring_consent:consent,terms_hash:recurring?.terms_hash });
      if (res.data?.north_session) {
        setNorthSession(res.data.north_session);
        setPaying(false);
      } else {
        setError('Unable to start checkout.');
        setPaying(false);
      }
    } catch (e) {
      setError(e.response?.data?.error || e.message || 'Checkout failed');
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
      </div>
    );
  }

  if (error && !invoice) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
        <Card className="max-w-md w-full">
          <CardContent className="py-10 text-center">
            <AlertCircle className="w-10 h-10 text-red-500 mx-auto mb-3" />
            <p className="font-semibold text-gray-800">Payment link unavailable</p>
            <p className="text-sm text-gray-500 mt-1">{error}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const isPaid = invoice?.status === 'paid' || confirmedPaid;
  const isSubscription=invoice?.invoice_type==='subscription_plan_change';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      {commerceTarget && <MoonPayCommerceCheckout target={commerceTarget} onClose={()=>setCommerceTarget(null)} onPaid={()=>{setConfirmedPaid(true);setCommerceTarget(null);}}/>}
      {paypalTarget && <PayPalCheckout target={paypalTarget} onClose={()=>setPaypalTarget(null)} onPaid={()=>{setConfirmedPaid(true);setPaypalTarget(null);}}/>}
      {northSession && <NorthCheckout session={northSession} onClose={()=>setNorthSession(null)} confirm={async id=>{const {data}=await openTILL.functions.invoke('confirmNorthInvoicePayment',{invoice_id:invoiceId,token,session_id:id});return data;}} onPaid={()=>{setConfirmedPaid(true);setNorthSession(null);setConsent(false);void refreshInvoice().catch(()=>setError('Payment is complete. Refresh this page to check automatic billing setup.'));}}/>}
      {storageSession && <NorthStorageCheckout session={storageSession} onClose={()=>setStorageSession(null)} confirm={async id=>{const {data}=await openTILL.functions.invoke('confirmNorthStorageSession',{invoice_id:invoiceId,token,session_id:id});return data;}} onStored={()=>{setStorageSession(null);setConsent(false);void refreshInvoice().catch(()=>setError('Card storage was verified. Refresh this page to check your billing schedule.'));}}/>}
      <Card className="max-w-md w-full">
        <CardContent className="p-6 space-y-5">
          <div className="text-center">
            <div className="w-14 h-14 rounded-2xl mx-auto mb-3 flex items-center justify-center"
                 style={{ background: 'linear-gradient(135deg, #42A5F5 0%, #C6EF50 100%)' }}>
              <CreditCard className="w-7 h-7 text-white" />
            </div>
            <h1 className="text-xl font-bold text-gray-900">{isSubscription ? 'openTILL subscription' : 'Pay '+merchantName}</h1>
            <p className="text-sm text-gray-500">Invoice {invoice?.invoice_number}</p>
          </div>

          {error&&isPaid&&<p role="alert" className="text-red-700">{error}</p>}
          {isPaid ? (
            <div className="text-center py-6">
              <CheckCircle2 className="w-12 h-12 text-green-500 mx-auto mb-3" />
              <p className="font-semibold text-gray-800">Payment complete</p>
              <p className="text-sm text-gray-500 mt-1">{isSubscription?'Your support invoice has been paid'+(invoice.payment_provider==='stripe_site'?' with Stripe':invoice.payment_provider==='duc'?' with DUC':invoice.payment_provider==='moonpay_site'?' with MoonPay':'')+'.' :'Thank you! Your invoice has been paid.'}</p>
              {isSubscription&&<a className="mt-4 inline-block font-semibold text-indigo-700 underline" href="/Subscriptions">View support and manage renewals</a>}
              {recurring&&<div className="mt-5 border-t pt-5 text-left space-y-3">
                <h2 className="font-semibold text-gray-900">Automatic billing</h2>
                <p role="status" className="text-sm text-gray-700">{recurring.state==='cancelled' ? 'Future recurring charges are cancelled.' : recurring.state==='active' ? 'Your recurring schedule is active.' : recurring.state==='paused' ? 'Automatic billing is paused. Contact the merchant.' : 'Automatic billing is not active yet.'}</p>
                <p className="text-sm text-gray-700">{recurring.description}</p>
                {recurring.storage_required && !['active','cancelled','paused'].includes(recurring.state) && <>
                  <p className="text-sm text-gray-700">Complete a separate $0.00 card verification with North to authorize future charges. Your invoice payment is already complete.</p>
                  {recurring.enrollment_available ? <>
                    <label className="flex gap-2 text-sm text-gray-800"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>I authorize North to store my card for the recurring schedule above. I can cancel future charges through this link.</span></label>
                    <Button className="w-full" onClick={startStorage} disabled={!consent||paying}>{paying ? 'Opening card setup…' : 'Set up automatic billing'}</Button>
                  </> : <p className="text-sm text-amber-800">The merchant needs to finish automatic billing setup. No recurring charges will begin while setup is incomplete.</p>}
                </>}
                <Button variant="outline" onClick={cancelRecurring} disabled={recurring.state==='cancelled'}>{recurring.state==='cancelled'?'Recurring billing cancelled':'Cancel future recurring charges'}</Button>
                {recurring.state!=='cancelled' && <p className="text-xs text-gray-500">A billing cycle already processing may complete after cancellation.</p>}
              </div>}
            </div>
          ) : confirming ? (
            <div className="text-center py-6">
              <Loader2 className="w-8 h-8 animate-spin text-gray-400 mx-auto mb-3" />
              <p className="text-sm text-gray-500">Confirming your payment…</p>
            </div>
          ) : canceled ? (
            <div className="text-center py-4">
              <AlertCircle className="w-10 h-10 text-orange-500 mx-auto mb-2" />
              <p className="text-sm text-gray-600">Checkout was canceled. You can try again below.</p>
            </div>
          ) : null}

          {!isPaid && !confirming && isSubscription && <><p className="text-sm text-gray-800"><strong>{invoice.plan_name||invoice.to_plan}</strong> · {fmtMoney(invoice.amount,invoice.currency)} USD for one month</p><DUCSubscriptionCheckout invoiceId={invoiceId} token={token} planAmount={invoice.amount} processing={!!invoice.processing} onPaid={()=>{setConfirmedPaid(true);void refreshInvoice().catch(()=>{});}}/></>}
          {!isPaid && !confirming && !isSubscription && (
            <>
              <div className="space-y-2 border-t border-b py-4">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Billed to</span>
                  <span className="font-medium text-gray-800">{invoice?.customer_name || '—'}</span>
                </div>
                {invoice?.due_date && (
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500">Due date</span>
                    <span className="font-medium text-gray-800">{new Date(invoice.due_date).toLocaleDateString()}</span>
                  </div>
                )}
                {invoice?.notes && (
                  <div className="text-sm text-gray-600 pt-2 border-t">{invoice.notes}</div>
                )}
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-600">Amount due</span>
                <span className="text-2xl font-bold text-gray-900">{fmtMoney(invoice?.amount, invoice?.currency)}</span>
              </div>
              {invoiceProvider==='north'&&recurring&&<label className="flex gap-2 text-sm text-gray-800"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>{recurring.description} A billing cycle already processing may complete after cancellation.</span></label>}
              {invoiceProvider==='north'&&recurring?.storage_required&&<p className="text-sm text-gray-600">First pay this invoice. Then complete a separate card-storage authorization to start automatic billing.</p>}
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button className="w-full" size="lg" onClick={pay} disabled={!cardsAvailable||paying||(invoiceProvider==='north'&&!!recurring&&!consent)}>
                {paying ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Opening checkout…</> : cardsAvailable ? (commerceAvailable ? 'Pay by card · USDC settlement' : paypalAvailable ? 'Pay by card with PayPal' : 'Pay by credit / debit card') : 'Credit / Debit Card — Coming soon'}
              </Button>
              {commerceAvailable ? <p className="text-xs text-gray-600 text-center">Merchant card checkout through MoonPay Commerce · USDC settlement</p> : paypalAvailable ? <p className="text-xs text-gray-600 text-center">Secure card checkout powered by PayPal</p> : invoiceProvider==='north' && <p className="text-xs text-gray-500 text-center">Secure card checkout powered by <NorthLogo className="h-5"/></p>}
              {commerceAvailable&&recurring&&<p className="text-xs text-gray-600">Commerce pays this invoice only. It does not authorize automatic recurring charges.</p>}
              {paypalAvailable&&recurring&&<p className="text-xs text-gray-600">PayPal pays this invoice only. It does not authorize automatic recurring charges.</p>}
              {showSolana || (solanaPayAvailable && solanaSettings?.enabled && solanaSettings?.wallet_address) ? <>
                <Button className="w-full bg-purple-700 hover:bg-purple-800 text-white" size="lg" disabled={!solanaPayAvailable} onClick={() => { if (solanaPayAvailable) setShowSolana(true); }}>Pay with Solana Pay</Button>
                {recurring && <p className="text-xs text-gray-600">Solana Pay pays this invoice only. It does not authorize future automatic card charges.</p>}
                {showSolana && <SolanaPayScreen order={{...invoice,total:Number(invoice.amount)}} settings={{solana_pay:solanaSettings}} targetType="invoice" invoiceToken={token} onPaymentComplete={(success,details)=>{if(success&&details?.signature){setConfirmedPaid(true);setShowSolana(false);}}}/>}
              </> : !cardsAvailable && <p className="text-sm text-gray-600">Contact the merchant to arrange payment. Card payments are coming soon.</p>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
