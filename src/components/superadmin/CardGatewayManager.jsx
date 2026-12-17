import {useState} from 'react';

import {useQuery,useQueryClient} from '@tanstack/react-query';

import {openTILL} from '@/api/openTILLClient';

import {SHIFT4_DEALER_URL,APPLICATION_STATUSES} from '../../../shared/card-gateway-policy';

import {useCardApplications,statusLabel} from '@/components/payment/CardApplications';

import {cardButton,cardPanel,paymentError} from '@/components/payment/CardApplicationForm';
import CardPointeAdminSetup from './CardPointeAdminSetup';



function ReviewApplication({application:a,onSaved}){

 const [status,setStatus]=useState(a.status),[note,setNote]=useState(a.review_note||''),[error,setError]=useState(''),[busy,setBusy]=useState(false);

 async function save(){setBusy(true);setError('');try{await openTILL.functions.invoke('reviewCardApplication',{id:a.id,version:a.version,status,note});await onSaved();}catch(e){setError(paymentError(e));}finally{setBusy(false);}}

 function download(){const lines=[a.provider==='shift4'?'Shift4 setup request':'CardPointe connection request','Request ID: '+a.id,'Type: '+a.kind,'Ambassador ID: '+(a.ambassador_id||'No referral'),'Merchant ID: '+(a.merchant_id||'Prospect / dealer signup'),'Status: '+statusLabel(a.status),'',...Object.entries(a.details).filter(([,v])=>v).map(([k,v])=>k.replaceAll('_',' ')+': '+v),'','Internal request only. Provider underwriting and approval are separate.'];const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='opentill-'+a.provider+'-request-'+a.id+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

 return <article className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-bold">{a.details.dba||a.details.legal_name}</h3><p className="text-sm">{a.provider==='shift4'?'Shift4':'CardPointe'} · {a.kind==='ambassador_dealer'?'Ambassador dealer signup':'Merchant processing'}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{statusLabel(a.status)} · {a.created_at?new Date(a.created_at).toLocaleDateString():''}</p></div><button type="button" onClick={download} className="text-sm font-semibold text-indigo-700 underline dark:text-indigo-300">Download application summary</button></div><dl className="mt-3 grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">{Object.entries(a.details).filter(([,v])=>v).map(([k,v])=><div key={k}><dt className="capitalize text-xs text-slate-500 dark:text-slate-400">{k.replaceAll('_',' ')}</dt><dd className="break-words">{v}</dd></div>)}</dl><div className="mt-3 rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800"><p className="break-all">Ambassador: {a.ambassador_id||'Direct signup — no ambassador assigned'}</p><p className="break-all">Merchant: {a.merchant_id||'Prospect / dealer signup — no merchant account attached'}</p><p className="mt-1">Attribution is recorded from the account relationship and cannot be reassigned in this queue.</p></div>{a.status!=='closed'&&<div className="mt-4 grid gap-3"><label className="text-sm font-semibold">Review status<select value={status} onChange={e=>setStatus(e.target.value)} className="mt-1 block w-full rounded-lg border bg-white p-2 text-slate-900">{APPLICATION_STATUSES.map(s=><option value={s} key={s}>{statusLabel(s)}</option>)}</select></label><label className="text-sm font-semibold">Message to applicant<textarea maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="Next step or information needed. Do not enter credentials or underwriting data." className="mt-1 block w-full rounded-lg border bg-white p-2 text-slate-900" rows={2}/></label><button type="button" className={cardButton+' justify-self-start'} disabled={busy} onClick={save}>{busy?'Saving...':'Save review'}</button></div>}{a.status==='closed'&&a.review_note&&<p className="mt-3 text-sm">{a.review_note}</p>}{error&&<p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}</article>;

}

export default function CardGatewayManager({gateway,onSelect}){

 const cache=useQueryClient(),[error,setError]=useState(''),[busy,setBusy]=useState('');

 const q=useQuery({queryKey:['card-gateways'],queryFn:async()=>{const {data}=await openTILL.functions.invoke('getCardGateways',{});if(!data.success)throw Error('Gateway availability could not be loaded.');return data;},staleTime:15000,refetchInterval:30000});



 async function toggle(p){setBusy(p.id);setError('');try{await openTILL.functions.invoke('saveCardGateway',{provider:p.id,enabled:!p.enabled,version:p.version});await Promise.all([cache.invalidateQueries({queryKey:['card-gateways']}),cache.invalidateQueries({queryKey:['merchant-card-routing']}),cache.invalidateQueries({queryKey:['card-terminal-setup']}),cache.invalidateQueries({queryKey:['public-payment-gateways']}),cache.invalidateQueries({queryKey:['paypal-status']}),cache.invalidateQueries({queryKey:['stripe-merchant-config']}),cache.invalidateQueries({queryKey:['moonpay-commerce-status']})]);}catch(e){setError(paymentError(e));}finally{setBusy('');}}

 return <div className="space-y-6"><section className={cardPanel}><h2 className="text-xl font-bold">{gateway?"Gateway availability":"Payment gateways"}</h2><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Enable the gateways merchants can see and configure. Disabled gateways disappear from merchant setup tiles and forms. Enabling permits setup; merchant approval, compatible hardware, active Chips and verified credentials are still required. Disabling stops new payment attempts while existing confirmations and reports remain available.</p>{q.isLoading?<p className="mt-3">Loading gateways...</p>:q.isError?<p role="alert" className="mt-3">{paymentError(q.error)} <button type="button" className="font-semibold underline" onClick={()=>q.refetch()}>Retry</button></p>:<div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{q.data?.gateways.filter(p=>!gateway||gateway===p.id).map(p=><div key={p.id} className="flex items-center justify-between gap-3 rounded-xl border p-4"><div><h3 className="font-bold">{p.name}</h3><p className="text-xs text-slate-500 dark:text-slate-300">{p.id==='solana_pay'?'Wallet payments':p.id==='non_integrated_terminal'?'Standalone terminal confirmation':p.channel==='online'?'Hosted checkout':['north','stripe'].includes(p.id)?'In-person + online':'In-person terminals'}</p><p className="mt-1 text-xs">{p.enabled?'Visible to merchants':'Hidden from merchant setup'}</p>{p.id==='moonpay_commerce'&&<p className="mt-2 text-xs leading-5">This switch opens merchant setup without a Chip. Live checkout requires verification and an active monthly MoonPay Commerce Chip. <button className="font-semibold underline" onClick={()=>onSelect('moonpay_commerce')}>Check MoonPay readiness</button></p>}{p.id==='stripe'&&<p className='mt-2 text-xs font-semibold'>Direct Stripe Connect setup · No Chip required</p>}</div><button type="button" role="switch" aria-label={p.name+' availability'} aria-checked={p.enabled} disabled={!!busy} onClick={()=>toggle(p)} className={'shrink-0 rounded-full px-3 py-2 text-xs font-bold '+(p.enabled?'bg-indigo-700 text-white':'bg-slate-200 text-slate-900')}>{busy===p.id?'Saving...':p.enabled?'On':'Off'}</button></div>)}</div>}{error&&<p role="alert" className="mt-3 text-red-700 dark:text-red-300">{error}</p>}<p className="mt-3 text-xs text-slate-500 dark:text-slate-400">North also obeys the separate launch availability controls. When enabled, Shift4 and CardPointe accept setup requests; automatic terminal dispatch awaits provider integration access and certification.</p></section>

 {gateway==='cardpointe'&&<CardPointeAdminSetup/>}
 {['shift4','cardpointe'].includes(gateway)&&<ApplicationQueue key={gateway} gateway={gateway}/>}
 </div>;
}
function ApplicationQueue({gateway}){
 const cache=useQueryClient(),[page,setPage]=useState(1),[status,setStatus]=useState('');
 const applications=useCardApplications(null,true,page,status,gateway);
 return <div>


 <section className={cardPanel}><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-bold">Card processing applications</h2><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Review merchant requests and ambassador dealer signups. Complete the provider application in your dealer portal using the summary.</p></div>{gateway==='shift4'&&<a href={SHIFT4_DEALER_URL} target="_blank" rel="noopener noreferrer" className={cardButton}>Shift4 Dealer login ↗</a>}</div><div className="my-4 flex flex-wrap items-center gap-3"><label className="text-sm font-semibold">Filter <select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}} className="ml-2 rounded-lg border bg-white p-2 text-slate-900"><option value="">All requests</option>{APPLICATION_STATUSES.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select></label><button type="button" onClick={()=>applications.refetch()} disabled={applications.isFetching} className="text-sm font-semibold text-indigo-700 underline dark:text-indigo-300">Refresh queue</button></div>{applications.isLoading?<p>Loading applications...</p>:applications.isError?<p role="alert">{paymentError(applications.error)}</p>:!applications.data?.applications.length?<p className="text-sm">No requests in this view.</p>:<div className="space-y-4">{applications.data.applications.map(a=><ReviewApplication key={a.id+':'+a.version} application={a} onSaved={()=>cache.invalidateQueries({queryKey:['card-applications']})}/>)}</div>}<div className="mt-4 flex items-center gap-3 text-sm"><button type="button" disabled={page===1||applications.isFetching} onClick={()=>setPage(p=>p-1)} className="rounded border px-3 py-2 disabled:opacity-40">Previous</button><span>Page {page}</span><button type="button" disabled={!applications.data?.has_more||applications.isFetching} onClick={()=>setPage(p=>p+1)} className="rounded border px-3 py-2 disabled:opacity-40">Next</button></div></section></div>;

}

