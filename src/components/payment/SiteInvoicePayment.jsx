import {useCallback,useEffect,useState} from 'react';
import DUCSubscriptionCheckout from './DUCSubscriptionCheckout';
import {adCommerceRequest} from '@/lib/adCommerceApi';
import {ReceiptText} from 'lucide-react';

export default function SiteInvoicePayment({invoiceId}){
 const [token]=useState(()=>new URLSearchParams(location.hash.slice(1)).get('access'));
 const [invoice,set]=useState(null),[error,warn]=useState('');
 const refresh=useCallback(async()=>{
   try{
     const data=await adCommerceRequest('/api/site-invoices/payment',{action:'read',invoice_id:invoiceId,token});
     set(data.invoice);warn('');
   }catch{warn('The invoice could not be opened. Check the complete private link or contact openTILL support.');}
 },[token,invoiceId]);
 useEffect(()=>{refresh();},[refresh]);
 return <main className="mx-auto max-w-lg p-4 py-10">
  <article className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 text-slate-950 shadow-md">
   <header className="flex items-center gap-3"><ReceiptText className="text-teal-700" size={32}/><div>
     <p className="text-sm text-slate-600">Isolex Corporation · openTILL</p><h1 className="text-xl font-bold">One-time invoice</h1>
   </div></header>
   {error?<p role="alert">{error}</p>:!invoice?<p>Opening invoice…</p>:<>
    <div className="space-y-2 rounded-xl bg-slate-50 p-4">
      <p className="text-xs font-semibold text-slate-600">{invoice.number}</p>
      <p className="break-words">{invoice.description}</p>
      <p className="text-3xl font-bold">${(invoice.cents/100).toFixed(2)} <span className="text-base">USD</span></p>
      <p className="text-sm">{invoice.due?'Due '+invoice.due:'Due on receipt'}</p>
    </div>
    {invoice.status==='paid'?<p className="rounded-xl bg-teal-50 p-4 font-semibold text-teal-900">Paid {new Date(invoice.paid_at).toLocaleString()} · {invoice.method==='duc'?invoice.amount_duc+' DUC':invoice.method==='stripe_site'?'Stripe':'MoonPay'}</p>:
     invoice.status==='void'?<p>This invoice has been voided. No payment is due.</p>:<>
     <p className="text-sm text-slate-600">This is a single payment. It does not activate a Chip or start a subscription. Keep this link private.</p>
     <DUCSubscriptionCheckout invoiceId={invoiceId} token={token} onPaid={refresh} oneTime initialQuote={invoice.quote} processing={invoice.processing}/>
     <button className="font-semibold text-teal-800 underline" onClick={()=>window.location.reload()}>Refresh invoice</button>
    </>}
   </>}
  </article>
 </main>;
}
