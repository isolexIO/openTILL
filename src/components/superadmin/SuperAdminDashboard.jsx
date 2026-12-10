import {useEffect,useRef,useState} from 'react';
import {Activity,ArrowRight,Building2,CheckCircle2,Code2,CreditCard,Database,Layers3,Megaphone,ReceiptText,RefreshCw,ShieldCheck,TriangleAlert,TrendingUp,Users} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {attentionState,insightNumber,requestSuperAdminInsights,superAdminTab} from '@/lib/superAdminInsights';
import PlatformWorldMap from './PlatformWorldMap';

const REFRESH_MS=60_000;
const metricIcons={live_merchants:Building2,customer_accounts:Users,ambassadors:Megaphone,builders:Code2,active_subscriptions:Layers3,paid_orders_7d:ReceiptText};
const metricColors={live_merchants:'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300',customer_accounts:'bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300',ambassadors:'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300',builders:'bg-cyan-50 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',active_subscriptions:'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',paid_orders_7d:'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300'};
const checkedAt=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'}):'Not checked yet';
const cardClass='min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800';

function MetricCard({metric,onNavigate}){
  const Icon=metricIcons[metric.id]||Activity;
  return <button type="button" onClick={()=>onNavigate(superAdminTab(metric.targetTab))} className={`${cardClass} group flex h-full flex-col p-5 text-left transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}>
    <span className="flex w-full items-start justify-between gap-3"><span className={`inline-flex rounded-xl p-2.5 ${metricColors[metric.id]||metricColors.live_merchants}`}><Icon className="h-5 w-5"/></span><ArrowRight className="mt-2 h-4 w-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-blue-600"/></span>
    <span className="mt-4 text-sm font-semibold text-slate-600 dark:text-slate-300">{metric.label}</span>
    <span className="mt-1 break-words text-4xl font-bold tracking-tight text-slate-950 dark:text-white">{insightNumber(metric.value)}</span>
    <span className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">{metric.value===null?'Temporarily unavailable.':metric.detail}</span>
  </button>;
}

function QueueRow({row,onNavigate}){
  const unavailable=typeof row.count!=='number'||!Number.isFinite(row.count),waiting=!unavailable&&row.count>0;
  const tone=unavailable?'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300':waiting&&row.severity==='critical'?'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200':waiting?'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200':'border-slate-100 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300';
  return <button type="button" onClick={()=>onNavigate(superAdminTab(row.targetTab))} className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition hover:border-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tone}`}>
    {waiting||unavailable?<TriangleAlert className="mt-0.5 h-4 w-4 shrink-0"/>:<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"/>}
    <span className="min-w-0 flex-1"><span className="block font-semibold">{row.label}</span><span className="mt-1 block text-xs leading-relaxed opacity-90">{unavailable?'This queue could not be checked. Open it for details.':row.detail}</span></span>
    <span className="flex shrink-0 items-center gap-2"><span className="min-w-7 rounded-lg bg-white/80 px-2 py-1 text-center text-sm font-bold dark:bg-slate-800">{insightNumber(row.count)}</span><ArrowRight className="h-4 w-4"/></span>
  </button>;
}

export default function SuperAdminDashboard({onNavigate,userRole}){
  const [snapshot,setSnapshot]=useState(null),[refreshing,setRefreshing]=useState(true),[error,setError]=useState('');
  const refresh=useRef(()=>{});
  useEffect(()=>{
    let active=true,inFlight=null,lastAttempt=0;
    const load=async()=>{
      if(!active||inFlight||document.visibilityState==='hidden')return;
      const controller=new AbortController();inFlight=controller;lastAttempt=Date.now();
      setRefreshing(true);
      const timeout=setTimeout(()=>controller.abort(),20_000);
      try{
        const result=await requestSuperAdminInsights({signal:controller.signal});
        if(active){setSnapshot(result);setError('');}
      }catch(failure){
        if(active){if([401,403].includes(failure.status))setSnapshot(null);setError(failure.name==='AbortError'?'The refresh timed out. Try again shortly.':failure.message);}
      }finally{clearTimeout(timeout);if(inFlight===controller)inFlight=null;if(active)setRefreshing(false);}
    };
    refresh.current=load;
    const wake=()=>{if(document.visibilityState==='visible'&&Date.now()-lastAttempt>=REFRESH_MS)load();};
    const timer=setInterval(wake,REFRESH_MS);document.addEventListener('visibilitychange',wake);load();
    return()=>{active=false;refresh.current=()=>{};clearInterval(timer);document.removeEventListener('visibilitychange',wake);inFlight?.abort();};
  },[]);
  const queues=attentionState(snapshot?.attention);
  const incomplete=(snapshot?.unavailable_sections||[]).length>0;
  const databaseOK=snapshot?.health?.database==='reachable';
  const periodDays=snapshot?.period?.days||7;

  return <section aria-label="Platform insights dashboard" className="mx-auto max-w-[1600px] space-y-6">
    <div className="overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 p-5 text-white shadow-sm sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="min-w-0"><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300"><Activity className="h-4 w-4"/>Platform overview</p><h3 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">Your platform, at a glance.</h3><p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">Account growth, merchant activity and the work that needs your attention.</p></div>
        <Button type="button" onClick={()=>refresh.current()} disabled={refreshing} className="border border-slate-600 bg-slate-800 text-white shadow-none hover:bg-slate-700"><RefreshCw className={`h-4 w-4 ${refreshing?'animate-spin':''}`}/>{refreshing?'Refreshing…':'Refresh insights'}</Button>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-slate-700 pt-4 text-xs text-slate-300">
        <span className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${snapshot&&!error&&!incomplete&&databaseOK?'bg-emerald-400':'bg-amber-400'}`}/>{snapshot?`${error?'Last successful check':'Updated'} ${checkedAt(snapshot.checked_at)}`:'Waiting for the first check'}</span>
        <span>Refreshes every minute while this page is visible</span>
      </div>
    </div>

    {error&&<div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-relaxed text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"><TriangleAlert className="mt-0.5 h-5 w-5 shrink-0"/><p>{error}{snapshot&&' Showing the last successful snapshot; these figures may be out of date.'}</p></div>}
    {!error&&incomplete&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">Some sections could not be checked. Unavailable figures appear as — instead of zero.</p>}

    {!snapshot?<div aria-busy={refreshing} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{refreshing?Array.from({length:6},(_,index)=><div key={index} className={`${cardClass} h-48 animate-pulse p-5`}><div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-700"/><div className="mt-5 h-4 w-2/3 rounded bg-slate-100 dark:bg-slate-700"/><div className="mt-4 h-8 w-1/3 rounded bg-slate-100 dark:bg-slate-700"/></div>):<div className={`${cardClass} p-6 sm:col-span-2 xl:col-span-3`}><h4 className="font-semibold text-slate-900 dark:text-white">Insights are unavailable</h4><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Use Refresh insights to try again. Your administration tools remain available in the menu.</p></div>}</div>:<>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{snapshot.metrics.map(metric=><MetricCard key={metric.id} metric={metric} onNavigate={onNavigate}/>)}</div>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className={`${cardClass} p-5 sm:p-6`}>
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="flex items-center gap-2 text-lg font-bold text-slate-950 dark:text-white"><ShieldCheck className="h-5 w-5 text-blue-600 dark:text-blue-400"/>Needs attention</h4><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Open a queue to review and take action.</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-900 dark:text-slate-300">{queues.waiting} {queues.waiting===1?'queue':'queues'} with items{queues.unavailable>0?` · ${queues.unavailable} unavailable`:''}</span></div>
          <div className="mt-5 space-y-3">{queues.rows.map(row=><QueueRow key={row.id} row={row} onNavigate={onNavigate}/>)}{!queues.rows.length&&<p className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300">No review queues were returned by this check.</p>}</div>
        </div>
        <div className="min-w-0 space-y-6">
          <div className={`${cardClass} p-5 sm:p-6`}>
            <div className="flex flex-wrap items-start justify-between gap-3"><h4 className="flex items-center gap-2 text-lg font-bold text-slate-950 dark:text-white"><CreditCard className="h-5 w-5 text-blue-600 dark:text-blue-400"/>Payment availability</h4><button type="button" onClick={()=>onNavigate('north-payments')} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300">Manage<ArrowRight className="h-4 w-4"/></button></div>
            <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Platform settings for merchant access. Provider approval and each merchant’s setup still determine whether payments can run.</p>
            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-700">{snapshot.gateways.map(gateway=><div key={gateway.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div className="min-w-0"><p className="font-semibold text-slate-800 dark:text-slate-100">{gateway.name}</p>{gateway.channel&&<p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{gateway.channel}</p>}</div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${gateway.enabled===true?'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200':'bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-300'}`}>{gateway.enabled===true?'Enabled':gateway.enabled===false?'Disabled':'Unavailable'}</span></div>)}{!snapshot.gateways.length&&<p className="py-3 text-sm text-slate-500 dark:text-slate-400">Gateway settings are unavailable.</p>}</div>
          </div>
          <div className={`${cardClass} p-5 sm:p-6`}>
            <h4 className="flex items-center gap-2 text-lg font-bold text-slate-950 dark:text-white"><Database className="h-5 w-5 text-blue-600 dark:text-blue-400"/>Platform checks</h4>
            <dl className="mt-4 space-y-3 text-sm"><div className="flex items-center justify-between gap-3"><dt className="text-slate-600 dark:text-slate-300">Application API</dt><dd className="font-semibold text-slate-900 dark:text-white">{snapshot.health.api==='responding'?'Responding':'Unavailable'}</dd></div><div className="flex items-center justify-between gap-3"><dt className="text-slate-600 dark:text-slate-300">Database</dt><dd className={`font-semibold ${databaseOK?'text-emerald-700 dark:text-emerald-300':'text-amber-700 dark:text-amber-300'}`}>{databaseOK?'Reachable':'Unavailable'}</dd></div>{databaseOK&&typeof snapshot.health.query_ms==='number'&&<div className="flex items-center justify-between gap-3"><dt className="text-slate-600 dark:text-slate-300">Database response</dt><dd className="font-semibold text-slate-900 dark:text-white">{insightNumber(snapshot.health.query_ms)} ms</dd></div>}</dl>
            <p className="mt-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">Checked when this snapshot was created. External payment services are not tested by this dashboard.</p>
          </div>
        </div>
      </div>
      <div className={`${cardClass} grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:p-6`}>
        <div><h4 className="flex items-center gap-2 font-bold text-slate-950 dark:text-white"><TrendingUp className="h-5 w-5 text-blue-600 dark:text-blue-400"/>Growth over the last {periodDays} days</h4><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">New user accounts and live merchant records.</p></div>
        <div className="sm:border-l sm:border-slate-200 sm:pl-6 dark:sm:border-slate-700"><p className="text-2xl font-bold text-slate-950 dark:text-white">{insightNumber(snapshot.activity?.new_accounts_7d)}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">New user accounts</p></div>
        <div className="sm:border-l sm:border-slate-200 sm:pl-6 dark:sm:border-slate-700"><p className="text-2xl font-bold text-slate-950 dark:text-white">{insightNumber(snapshot.activity?.new_merchants_7d)}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">New live merchant records</p></div>
      </div>
    </>}
    {['super_admin','root_admin'].includes(userRole)&&<PlatformWorldMap/>}
  </section>;
}
