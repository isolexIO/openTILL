import usePaymentGateways from '@/hooks/usePaymentGateways';

import {useState} from 'react';

import {useQuery,useQueryClient} from '@tanstack/react-query';

import {openTILL} from '@/api/openTILLClient';

import CardApplicationForm,{cardButton,cardPanel,paymentError} from './CardApplicationForm';

import CardApplications from './CardApplications';
import CardPointeSetup from './CardPointeSetup';

export default function CardTerminalSetup({merchantId}){

 const gateways=usePaymentGateways();

 const hasTerminals=['north','shift4','cardpointe','stripe'].some(id=>gateways.enabled(id));

 const cache=useQueryClient(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[choice,setChoice]=useState(null);

 const q=useQuery({queryKey:['card-terminal-setup',merchantId],enabled:!!merchantId&&gateways.ready&&hasTerminals,queryFn:async()=>{const [setup,routing]=await Promise.all([openTILL.functions.invoke('getCardTerminalSetup',{merchant_id:merchantId}),openTILL.functions.invoke('getMerchantCardRouting',{merchant_id:merchantId})]);return {...setup.data,routing:routing.data};},staleTime:15000,refetchInterval:30000,retry:1});

 const providers=(q.data?.gateways||[]).filter(p=>['shift4','north','cardpointe','stripe'].includes(p.id)&&p.enabled&&gateways.enabled(p.id)&&(p.id!=='stripe'||q.data?.routing?.merchant_country));

 const requested=choice??q.data?.provider;

 const selected=providers.some(p=>p.id===requested)?requested:providers[0]?.id||'';

 async function save(){if(!selected||!gateways.enabled(selected))return;setBusy(true);setError('');setNotice('');try{await openTILL.functions.invoke('saveCardTerminalSetup',{merchant_id:merchantId,provider:selected,version:q.data.version});setNotice('Provider preference saved. Complete setup below; this does not activate an unconfigured terminal.');await Promise.all([cache.invalidateQueries({queryKey:['card-terminal-setup',merchantId]}),cache.invalidateQueries({queryKey:['merchant-card-routing',merchantId]})]);}catch(e){setError(paymentError(e));}finally{setBusy(false);}}

 if(!merchantId)return <p className="p-4 text-sm">Sign in with a live merchant account to set up a card terminal.</p>;

 if(gateways.isLoading)return <p className="p-4">Checking available payment gateways…</p>;

 if(gateways.isError)return <section className={cardPanel}><p role="alert">Gateway availability could not be checked.</p><button type="button" className={cardButton+' mt-4'} onClick={()=>gateways.refresh()}>Retry</button></section>;

 if(!hasTerminals)return <div className="space-y-5"><p className={cardPanel}>No integrated terminal gateways are currently enabled by Super Admin.</p><CardApplications merchantId={merchantId}/></div>;

 if(q.isLoading)return <p className="p-4">Loading terminal setup…</p>;

 if(q.isError)return <section className={cardPanel}><p role="alert">{paymentError(q.error)}</p><button type="button" className={cardButton+' mt-4'} onClick={()=>q.refetch()}>Retry</button></section>;

 const enabled=!!selected&&gateways.enabled(selected),ready=selected==='stripe'?q.data.routing?.stripe_terminal_ready&&(!q.data.provider||q.data.provider==='stripe'):selected==='north'&&q.data.routing?.terminal_ready&&(!q.data.provider||q.data.provider==='north');

 return <div className="space-y-5"><section className={cardPanel}><h2 className="text-2xl font-bold">Credit / debit card terminals</h2><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Choose your processor, complete merchant setup and pair an approved terminal. The terminal handles the physical card. openTILL sends the order total and waits for the provider’s verified payment result.</p><div className="mt-5 grid gap-3 sm:grid-cols-3" role="group" aria-label="Terminal processor">{providers.map(p=><button type="button" key={p.id} aria-pressed={selected===p.id} onClick={()=>setChoice(p.id)} className={'rounded-xl border-2 p-4 text-left '+(selected===p.id?'border-indigo-600 bg-indigo-50 text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100':'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800')}><strong className="block text-lg">{p.name}</strong><span className="mt-1 block text-sm">Setup available</span></button>)}</div><div className="mt-4 flex flex-wrap items-center gap-3"><button type="button" className={cardButton} disabled={busy||!q.data.can_manage||!enabled} onClick={save}>{busy?'Saving…':'Save preferred terminal provider'}</button><span className="text-sm text-slate-500 dark:text-slate-300">Saved: {providers.find(g=>g.id===q.data.provider)?.name||'Choose an enabled provider'}</span></div>{!q.data.can_manage&&<p className="mt-2 text-sm">Your merchant owner or administrator manages terminal setup.</p>}{error&&<p role="alert" className="mt-3 text-red-700 dark:text-red-300">{error}</p>}{notice&&<p role="status" className="mt-3 text-emerald-800 dark:text-emerald-300">{notice}</p>}</section>

 {selected==='cardpointe'&&enabled?<div className="space-y-5"><CardPointeSetup key={merchantId} merchantId={merchantId}/>{q.data.can_manage&&<section className={cardPanel}><CardApplicationForm provider="cardpointe" merchantId={merchantId} onSubmitted={()=>cache.invalidateQueries({queryKey:['card-applications']})}/></section>}</div>:<section className={cardPanel}><div className="mb-4 rounded-xl bg-slate-100 p-4 dark:bg-slate-800"><strong>{!enabled?'New requests and payments paused':ready?'Terminal ready':'Setup required before automatic terminal payments'}</strong><p className="mt-1 text-sm">{selected==='stripe'?'Stripe requires an approved merchant account in a Stripe-supported country, matching catalog currency, a configured internet reader and staff PIN authorization.':selected==='north'?(q.data.routing?.terminal_reason||'Use your assigned ambassador’s AppSubmit application. North in-person payments await the direct Ingenico SI Cloud integration, a provisioned test terminal and certification. Online checkout approval does not activate POS terminals.'):`${selected==='shift4'?'Shift4 Commerce Engine':'CardPointe Integrated Terminal'} requires provider-issued integration access, an approved merchant account and a provisioned terminal. Existing hardware must be checked for compatibility. Automatic payment dispatch for this connector is not yet enabled.`}</p></div>{!enabled?<p className="text-sm">Super Admin controls which gateways are available. Existing requests and reports remain accessible.</p>:selected==='stripe'?<a className={cardButton+' inline-block'} href={'/OpenTILLPayments?tab=stripe&merchant_id='+encodeURIComponent(merchantId)}>openTILL PAY account, currency & reader setup</a>:selected==='north'?<div className="space-y-3"><a className={cardButton+' inline-block'} href={'/OpenTILLPayments?tab=onboarding&merchant_id='+encodeURIComponent(merchantId)}>Continue North application</a><a className="ml-4 inline-block text-sm font-semibold text-indigo-700 underline dark:text-indigo-300" href={'/OpenTILLPayments?tab=channels&merchant_id='+encodeURIComponent(merchantId)}>North terminal settings</a><p className="text-sm">The application link is resolved from this merchant’s stored referral. Switching terminal preference does not change referral ownership.</p></div>:q.data.can_manage?<CardApplicationForm key={selected+merchantId} provider={selected} merchantId={merchantId} onSubmitted={()=>cache.invalidateQueries({queryKey:['card-applications']})}/>:<p className="text-sm">Ask the merchant owner or administrator to request setup.</p>}</section>}

 <CardApplications merchantId={merchantId}/><p className="px-1 text-xs text-slate-500 dark:text-slate-400">Hosted checkout options are shown separately when enabled. Selecting a terminal provider does not change settlement for other payment methods.</p></div>;

}

