import usePaymentGateways from '@/hooks/usePaymentGateways';
import {useEffect,useState} from 'react';
import {ArrowUpRight,Loader2} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Label} from '@/components/ui/label';

const statuses={draft:'Not submitted',submitted:'Awaiting review',changes_requested:'Changes requested',linked:'Connection reviewed'};
const message=e=>e.response?.data?.error||e.message||'The onboarding request could not be updated.';

function RequestCard({request,onReviewed}){
  const [note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
  async function review(decision){
    if(busy||decision==='linked'&&(!confirmed||request.status!=='submitted')||decision==='changes_requested'&&!note.trim())return;
    setBusy(decision);setError('');
    try{
      const {data}=await openTILL.functions.invoke('reviewMoonPayCommerceOnboarding',{merchant_id:request.merchant_id,version:request.version,decision,review_note:note.trim(),...(decision==='linked'?{identity_confirmed:true}:{})});
      if(data?.success!==true)throw new Error('The review could not be saved.');
      await onReviewed();
    }catch(e){setError(message(e));}finally{setBusy('');}
  }
  return <article className="rounded-xl border border-slate-200 bg-white p-4 text-slate-900 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{request.merchant_name||request.merchant_id}</h3><span className={`rounded-full px-3 py-1 text-xs font-semibold ${request.status==='linked'?'bg-emerald-100 text-emerald-900':'bg-blue-100 text-blue-950'}`}>{statuses[request.status]||'Review required'}</span></div>
    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Requested MoonPay Merchant ID</dt><dd className="mt-1 break-all font-mono text-xs">{request.company_id||'Not supplied'}</dd></div><div><dt className="text-slate-500">Requested Solana receiving wallet</dt><dd className="mt-1 break-all font-mono text-xs">{request.settlement_wallet||'Not supplied'}</dd></div></dl>
    <a href={'/OpenTILLPayments?tab=commerce&merchant_id='+encodeURIComponent(request.merchant_id)} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 underline">Open merchant connection settings<ArrowUpRight className="h-4 w-4" aria-hidden="true"/></a>
    {request.review_note&&<p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm"><strong>Last review: </strong>{request.review_note}</p>}
    {request.status!=='linked'&&<div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
      <p className="text-sm leading-6 text-slate-600">Confirm this merchant owns the provider account and that MoonPay has linked it to openTILL. In connection settings, save this exact Merchant ID and wallet, then verify the connection. This review does not grant card approval or enable checkout.</p>
      <div className="space-y-2"><Label htmlFor={'commerce-review-note-'+request.merchant_id}>Review message for the merchant</Label><textarea id={'commerce-review-note-'+request.merchant_id} value={note} onChange={event=>setNote(event.target.value)} disabled={!!busy} maxLength={1000} rows={3} placeholder="Explain any changes the merchant needs to make. Do not include API keys or identity documents." className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900"/></div>
      {request.status==='submitted'?<label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} disabled={!!busy} className="mt-1 h-4 w-4 shrink-0"/><span>I confirmed this merchant's identity and ownership of the MoonPay account, the provider-side platform link, and the exact verified receiving wallet.</span></label>:<p className="text-sm font-medium text-amber-900">Waiting for the merchant owner to submit updated details before connection review can be completed.</p>}
      {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap gap-3"><Button type="button" disabled={!!busy||!confirmed||request.status!=='submitted'} onClick={()=>review('linked')}>{busy==='linked'?'Saving review…':'Mark connection reviewed'}</Button><Button type="button" variant="outline" disabled={!!busy||!note.trim()} onClick={()=>review('changes_requested')}>{busy==='changes_requested'?'Saving…':'Request changes'}</Button></div>
    </div>}
  </article>;
}

export default function MoonPayCommerceOnboardingQueue(){
  const gateways=usePaymentGateways();
  const [platform,setPlatform]=useState(null);
  const [requests,setRequests]=useState([]),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[showLinked,setShowLinked]=useState(false),[hasMore,setHasMore]=useState(false);
  async function read(){const {data}=await openTILL.functions.invoke('getMoonPayCommerceOnboardingQueue',{});if(data?.success!==true||!Array.isArray(data.requests))throw new Error('The MoonPay onboarding queue could not be loaded.');return data;}
  function apply(data){setPlatform(data.platform||null);setRequests(data.requests);setHasMore(data.has_more===true);}
  useEffect(()=>{let active=true;read().then(data=>{if(active)apply(data);}).catch(e=>{if(active)setError(message(e));}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;};},[]);
  async function refresh(reviewed=false){setBusy(true);setError('');try{apply(await read());if(reviewed)setNotice('Review saved. Card approval and checkout activation are managed separately.');}catch(e){setError(message(e));}finally{setBusy(false);}}
  const setupOpen=gateways.ready && gateways.enabled('moonpay_commerce');
  const visible=requests.filter(request=>showLinked||request.status!=='linked');
  return <section aria-labelledby="commerce-queue-heading" className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-5 text-slate-900">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="commerce-queue-heading" className="scroll-mt-36 text-xl font-bold">MoonPay merchant onboarding</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">Each merchant creates their own MoonPay Commerce account. Review their connection request here; settlement stays with that merchant's approved USDC wallet.</p></div><Button type="button" variant="outline" disabled={busy} onClick={()=>refresh()}>{busy?<><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true"/>Loading…</>:'Refresh requests'}</Button></div>
    {platform&&!error&&<section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">Commerce platform setup</h3>
      <p className="text-sm text-slate-600">These checks reflect server configuration. MoonPay must authorize platform access and link each merchant before its connection can be verified.</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {[
          ['Merchant setup',setupOpen,'Visible',gateways.ready?'Hidden':gateways.isError?'Unknown':'Checking…'],
          ['Platform API credentials',platform.credentials_configured,'Configured',platform.credentials_present?'Check approval and keys':'Missing'],
          ['Platform approval',platform.approval_recorded,'Recorded','Pending'],
          ['Linked account creation',platform.assisted_signup,'Enabled','Portal only'],
          ['Signed webhook',platform.webhook_configured,'Configured','Polling only'],
          ['Settlement fee check',platform.settlement_confirmed,'Confirmed','Pending'],
          ['Checkout switch',platform.checkout_enabled,'On','Off']
        ].map(([name,ready,yes,no])=><div key={name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
          <dt>{name}</dt><dd className={ready?'font-semibold text-emerald-800':'font-semibold text-amber-900'}>{ready?yes:no}</dd>
        </div>)}
      </dl>
      <div className="rounded-lg bg-indigo-50 p-3 text-sm leading-6 text-indigo-950">
        <strong>Next step</strong>
        <p>{!gateways.ready ? 'Check the gateway switch before continuing.'
          : !setupOpen ? 'Enable MoonPay Commerce in Payment gateways to open merchant setup.'
          : !platform.credentials_configured ? 'Merchant setup is open. Confirm Platform API approval and configure the platform key and secret securely on the server. A merchant key cannot replace them.'
          : !platform.settlement_confirmed ? 'Confirm fee deductions and the net USDC settlement in a controlled test before enabling checkout.'
          : !platform.checkout_enabled ? 'After settlement testing, enable platform checkout. Verify each merchant separately.'
          : 'Verify each merchant’s link, card approval and payout wallet before enabling their checkout.'}</p>
        <p className="mt-2 break-words">Pay Link webhook <code className="break-all">https://main.opentill.io/api/webhooks/moonpay-commerce</code></p>
        <p>Subscribe to regular transactions. Configure the shared token on the server only. Payment status is also checked by polling.</p>
      </div>
      <a className="inline-flex min-h-11 items-center text-sm font-semibold text-indigo-800 underline" href="https://dev.commerce.moonpay.com/reference/platform/partner-accounts" target="_blank" rel="noopener noreferrer">MoonPay Platform API requirements</a>
    </section>}
    <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">A submitted Merchant ID is not proof of ownership or provider approval. MoonPay platform access and a verified merchant link are required before connection review can be completed.</p>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showLinked} onChange={event=>setShowLinked(event.target.checked)}/>Include reviewed connections</label>
    {hasMore&&<p className="text-sm text-amber-900">Showing the first 250 requests with submitted requests first. Complete reviews and refresh to see more.</p>}
    {!busy&&!error&&!visible.length&&<p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">No {showLinked?'merchant connection':'pending connection'} requests. Merchant owners can start in Payments → Cards → USDC.</p>}
    <div className="space-y-4">{visible.map(request=><RequestCard key={request.merchant_id+':'+request.version} request={request} onReviewed={()=>refresh(true)}/>)}</div>
  </section>;
}
