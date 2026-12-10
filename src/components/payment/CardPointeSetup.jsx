import {useCallback,useEffect,useRef,useState} from 'react';
import {CreditCard,ExternalLink,RefreshCw,ShieldCheck} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {CARDPOINTE_ENVIRONMENTS,cardPointeDate,cardPointeEnvironmentLabel,cardPointeSetupView} from '@/lib/cardPointeSetupModel.mjs';

const invoke=async(name,body)=>(await openTILL.functions.invoke(name,body)).data;
const errorText=error=>String(error?.response?.data?.error||error?.message||'CardPointe setup could not be loaded.').slice(0,500);
const secondary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const muted='text-sm leading-6 text-slate-600 dark:text-slate-300';
const card='rounded-xl border border-slate-200 p-4 dark:border-slate-700';

export default function CardPointeSetup({merchantId,request=invoke}) {
  const [environment,setEnvironment]=useState('production'),[data,setData]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const mounted=useRef(false),sequence=useRef(0),action=useRef(false);
  const load=useCallback(async()=>{
    const version=++sequence.current;setLoading(true);setError('');
    try{const value=await request('getCardPointeStatus',{merchant_id:merchantId,environment});const view=cardPointeSetupView(value,{merchantId,environment});if(mounted.current&&version===sequence.current)setData(view);}
    catch(failure){if(mounted.current&&version===sequence.current){setData(null);setError(errorText(failure));}}
    finally{if(mounted.current&&version===sequence.current)setLoading(false);}
  },[merchantId,environment,request]);
  useEffect(()=>{mounted.current=true;setData(null);setNotice('');setError('');if(merchantId)load();else setLoading(false);return()=>{mounted.current=false;sequence.current++;};},[load,merchantId]);
  async function sync(){
    if(action.current||!data?.onboarding.canRefresh||loading)return;
    action.current=true;setBusy(true);setError('');setNotice('');
    const version=sequence.current;
    try{const result=await request('syncCardPointeBoarding',{merchant_id:merchantId,environment});if(result?.success!==true)throw new Error('CardPointe onboarding status could not be refreshed.');if(mounted.current&&version===sequence.current){await load();setNotice('Requested the latest provider onboarding status. Review the current result below; this does not enable payments.');}}
    catch(failure){if(mounted.current&&version===sequence.current)setError(errorText(failure));}
    finally{action.current=false;if(mounted.current)setBusy(false);}
  }
  const current=data?.environment===environment?data:null,disabled=busy||loading;
  return <section className="space-y-5 rounded-2xl border border-teal-200 bg-white p-4 text-slate-950 dark:border-teal-900 dark:bg-slate-900 dark:text-white sm:p-6" aria-label="CardPointe setup">
    <header className="flex items-start gap-3"><div className="rounded-2xl bg-teal-100 p-3 text-teal-800 dark:bg-teal-950 dark:text-teal-200"><CreditCard aria-hidden="true" className="h-7 w-7"/></div><div><h2 className="text-2xl font-bold">CardPointe</h2><p className={muted}>Merchant onboarding and payment readiness. Your approved merchant account, provider access and each payment channel are verified separately.</p></div></header>
    <div className="flex flex-wrap items-center justify-between gap-3"><div role="group" aria-label="CardPointe environment" className="flex flex-wrap gap-2">{CARDPOINTE_ENVIRONMENTS.map(value=><button key={value} type="button" disabled={busy} aria-pressed={environment===value} onClick={()=>{setData(null);setEnvironment(value);}} className={secondary+' '+(environment===value?'!border-teal-700 !bg-teal-700 !text-white':'')}>{cardPointeEnvironmentLabel(value)}</button>)}</div><button type="button" className={secondary} disabled={disabled||!merchantId} onClick={load}><RefreshCw aria-hidden="true" className={'h-4 w-4 '+(loading?'animate-spin':'')}/>{loading?'Checking setup…':'Refresh setup'}</button></div>
    <p className="rounded-xl bg-slate-100 p-3 text-sm dark:bg-slate-800">{environment==='sandbox'?'Sandbox only. Test credentials and test transactions cannot activate production checkout or mark live orders paid.':'Production setup. Sandbox approval or a saved merchant ID does not activate live payments.'}</p>
    {!merchantId&&<p className={muted}>Select a merchant account to view CardPointe setup.</p>}
    {error&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{error}</p>}
    {notice&&<p role="status" className="rounded-xl bg-teal-50 p-3 text-sm text-teal-950 dark:bg-teal-950 dark:text-teal-100">{notice}</p>}
    {merchantId&&!current&&<p role="status" className={muted}>{loading?'Loading the selected merchant and environment…':'Readiness is unavailable. Refresh setup to try again.'}</p>}
    {current&&<>
      {!current.enabled&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">CardPointe is paused by Super Admin. No new payments are available through this gateway.</p>}
      {current.reason&&<p className={muted}>{current.reason}</p>}
      <div className="grid gap-3 md:grid-cols-3">{current.channels.map(channel=><section key={channel.id} className={card}><p className={'mb-3 inline-flex rounded-full px-2.5 py-1 text-xs font-bold '+(channel.ready?'bg-teal-100 text-teal-950 dark:bg-teal-950 dark:text-teal-100':'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100')}>{channel.label}</p><h3 className="font-bold">{channel.name}</h3><p className={'mt-2 '+muted}>{channel.description}</p><p className={'mt-2 '+muted}>{channel.reason}</p>{channel.verifiedAt&&<p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Verified: {cardPointeDate(channel.verifiedAt)}</p>}</section>)}</div>
      <section className={card+' space-y-3'}><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-bold">Merchant application · CoPilot</h3><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold dark:bg-slate-800">{current.onboarding.status.replaceAll('_',' ')}</span></div><p className={muted}>{current.onboarding.reason}</p>
        <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800"><p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck aria-hidden="true" className="h-4 w-4"/>{current.onboarding.attribution==='attached'?'Ambassador referral attached':current.onboarding.attribution==='direct'?'Direct merchant signup':'Referral linkage awaiting verification'}</p>{current.onboarding.ambassadorName&&<p className="mt-1 text-sm">{current.onboarding.ambassadorName}</p>}<p className={'mt-2 '+muted}>openTILL uses this merchant’s stored referral relationship. Selecting CardPointe does not assign or change an ambassador. Provider sales-code verification and any commission calculation remain separate.</p>{current.onboarding.midLast4&&<p className="mt-2 text-sm">Processing MID ending in {current.onboarding.midLast4}</p>}</div>
        <div className="flex flex-wrap gap-3">{current.onboarding.url&&<a href={current.onboarding.url} target="_blank" rel="noopener noreferrer" className={secondary}>Continue CardPointe application<ExternalLink aria-hidden="true" className="h-4 w-4"/></a>}<button type="button" className={secondary} disabled={disabled||!current.onboarding.canRefresh} onClick={sync}>Check provider application status</button>{current.canAdminConfigure&&<a href="/SuperAdmin" className={secondary}>Open Super Admin configuration</a>}</div>
        {!current.onboarding.url&&<p className={muted}>An application link appears only after a merchant-specific signing URL is verified. New automated applications are not enabled in this setup release.</p>}
        {!current.canManage&&<p className={muted}>The merchant owner or authorized administrator manages onboarding. This view does not grant payment permissions.</p>}
      </section>
      <section className={card+' space-y-3'}><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-bold">Assigned card terminals</h3><a href="/DeviceShop?category=card_readers&msp=cardpointe" className="text-sm font-semibold text-teal-800 underline dark:text-teal-300">Review compatible devices</a></div><p className={muted}>Use CardPointe-provisioned equipment for the Integrated Terminal API. A device model or saved serial number alone does not verify its connection.</p>{!current.terminals.length?<p className={muted}>No verified terminal assignment is available for this environment.</p>:<ul className="space-y-2">{current.terminals.map(terminal=><li key={terminal.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800"><div><p className="break-words font-semibold">{terminal.label}</p><p className={muted}>{terminal.model}</p></div><span className="text-sm font-semibold">{terminal.ready?'Verified for this environment':terminal.status.replaceAll('_',' ')}</span></li>)}</ul>}</section>
      <p className={muted}>No payment route is changed by this panel. Super Admin manages private provider credentials and verification. Recurring billing additionally requires explicit customer consent; payment data must stay in the provider’s approved capture flow.</p>
    </>}
  </section>;
}
