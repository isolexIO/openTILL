import {useEffect,useMemo,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {ArrowLeft,RefreshCw,ExternalLink,Puzzle} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {checkedChipRuntime,checkedChipStorage,createChipAppBridge} from '@/lib/chipAppBridge.mjs';

const runtimeIdentity=runtime=>[runtime.runtime_id,runtime.context.merchant_id,runtime.context.chip_id].join(':');

function previewDraft(previewId,draftId) {
  if(!draftId)return undefined;
  const value=JSON.parse(window.sessionStorage.getItem('opentill:chip-preview:'+draftId)||'null');
  if(!value||value.submission_id!==previewId||!Number.isFinite(value.created_at)||value.created_at>Date.now()||Date.now()-value.created_at>3600000)throw new Error('This review preview expired. Return to the submission and choose Test App again.');
  return {...(value.package_id?{package_id:value.package_id}:{launch_url:value.launch_url}),setup_instructions:value.setup_instructions,app_version:value.app_version};
}

export default function ChipWorkspace(){
  const {search}=useLocation();
  return <ChipWorkspaceContent key={search}/>;
}

function ChipWorkspaceContent(){
  const {search}=useLocation(),params=new URLSearchParams(search),chipId=params.get('id'),previewId=params.get('preview'),draftId=params.get('draft');
  const frame=useRef(null),activeBridge=useRef(null),loadedFrame=useRef(null),memory=useRef({data:{},revision:0}),approvedRuntime=useRef(null),[blocked,setBlocked]=useState(false),[connected,setConnected]=useState(false),[connectionTimedOut,setConnectionTimedOut]=useState(false),[reload,setReload]=useState(0);
  const query=useQuery({queryKey:['chip-app-runtime',chipId,previewId,draftId],queryFn:()=>previewId?openTILL.previewChipApp(previewId,previewDraft(previewId,draftId)):openTILL.chipAppRuntime(chipId),enabled:Boolean(previewId||chipId),retry:false,gcTime:0,refetchInterval:30000,refetchOnWindowFocus:true});
  const checked=useMemo(()=>{if(!query.data)return {};try{return {runtime:checkedChipRuntime(query.data,window.location.origin)};}catch(error){return {error};}},[query.data]);
  const runtime=checked.runtime;
  const frameSession=useMemo(()=>crypto.randomUUID(),[runtime?.runtime_id,reload]);
  const frameKey=runtime?runtimeIdentity(runtime)+':'+reload:'';
  const frameLoaded=()=>{if(loadedFrame.current===frameKey){activeBridge.current?.dispose();setBlocked(true);setConnected(false);}else loadedFrame.current=frameKey;};
  if(runtime&&!approvedRuntime.current)approvedRuntime.current=runtimeIdentity(runtime);
  const runtimeChanged=Boolean(runtime&&approvedRuntime.current!==runtimeIdentity(runtime));
  useEffect(()=>{memory.current={data:{},revision:0};setConnected(false);},[runtime?.runtime_id,reload]);
  useEffect(()=>{setConnectionTimedOut(false);if(!runtime||blocked||runtimeChanged||connected)return;const timer=setTimeout(()=>setConnectionTimedOut(true),20000);return()=>clearTimeout(timer);},[runtime?.runtime_id,reload,blocked,runtimeChanged,connected]);
  useEffect(()=>{
    if(!runtime||blocked||runtimeChanged||query.error||connectionTimedOut)return;
    const ensureContext=async()=>{
      const current=previewId?await openTILL.previewChipApp(previewId,previewDraft(previewId,draftId)):await openTILL.chipAppRuntime(chipId);
      if(runtimeIdentity(checkedChipRuntime(current,window.location.origin))!==runtimeIdentity(runtime)){setBlocked(true);throw Object.assign(new Error('The reviewed app changed. Reopen this Chip.'),{status:409});}
      return current.context;
    };
    const bridge=createChipAppBridge({origin:runtime.app.origin,app:runtime.app,session:frameSession,getFrameWindow:()=>frame.current?.contentWindow,context:ensureContext,
      getStorage:async()=>previewId?memory.current:openTILL.chipAppStorage(chipId,runtime.runtime_id),
      setStorage:async value=>{
        if(!previewId)return openTILL.saveChipAppStorage(chipId,runtime.runtime_id,value);
        if(value.revision!==memory.current.revision)throw Object.assign(new Error('Preview data changed.'),{status:409});
        memory.current={data:checkedChipStorage(value.data),revision:memory.current.revision+1};return memory.current;
      },requestService:async({service,operation,data})=>{
        const result=await openTILL.chipAppService(previewId||chipId,runtime.runtime_id,service,{operation,data,...(previewId?{preview:previewDraft(previewId,draftId)||{}}:{})},{preview:Boolean(previewId)});
        if(result.success!==true)throw new Error('The Chip service could not finish this request.');
        return result.data;
      },onAccessDenied:()=>setBlocked(true),onConnected:()=>setConnected(true)});
    activeBridge.current=bridge;
    window.addEventListener('message',bridge.receive);
    return()=>{bridge.dispose();if(activeBridge.current===bridge)activeBridge.current=null;window.removeEventListener('message',bridge.receive);};
  },[runtime,chipId,previewId,draftId,blocked,runtimeChanged,query.error,connectionTimedOut,reload,frameSession]);
  const failure=checked.error||query.error;
  const retry=async()=>{setBlocked(true);setConnected(false);const result=await query.refetch();if(!result.error){try{approvedRuntime.current=runtimeIdentity(checkedChipRuntime(result.data,window.location.origin));setReload(value=>value+1);setBlocked(false);}catch{/* Keep the invalid application closed. */}}};
  if(!chipId&&!previewId)return <main className="p-8"><h1 className="text-2xl font-bold">Choose a Chip</h1><a href="/Motherboard#builder-extensions" className="mt-4 block underline">Open your builder extensions</a></main>;
  if(query.isLoading)return <main className="grid min-h-[60vh] place-items-center"><p role="status">Checking your Chip access…</p></main>;
  if(failure||blocked||runtimeChanged||connectionTimedOut||!runtime)return <main className="mx-auto max-w-2xl px-5 py-16 text-slate-900 dark:text-white"><h1 className="text-3xl font-bold">Chip unavailable</h1><p role="alert" className="mt-4 leading-7">{blocked||runtimeChanged?'The app or your access changed. Reopen it to verify your current permissions.':connectionTimedOut?'The app did not connect to openTILL. Its Chip SDK setup may be incomplete. Ask the builder or platform team to check the deployed app, then try again.':failure?.message||'This Chip does not have an approved application available.'}</p><div className="mt-6 flex flex-wrap gap-4"><button disabled={query.isFetching} className="rounded-lg bg-cyan-800 px-5 py-3 font-semibold text-white disabled:opacity-50" onClick={retry}>{query.isFetching?'Checking…':'Check again'}</button><a className="rounded-lg border px-5 py-3 font-semibold" href={previewId?'/SuperAdmin':'/Motherboard#builder-extensions'}>{previewId?'Back to Chip review':'Back to Motherboard'}</a></div></main>;
  return <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-900 dark:bg-slate-950 dark:text-white sm:px-6">
    <div className="mx-auto max-w-screen-2xl space-y-4">
      {previewId&&<div role="status" className="rounded-xl border border-amber-400 bg-amber-100 p-4 text-sm text-amber-950"><strong>Administrator app preview.</strong> This uses a sample merchant and temporary Chip storage. A supported service may retain separate test data for this reviewer; Social Scheduler simulates publication and stops preview work after 24 hours without activity. No live merchant data, payment or NFT transaction is used. Test the app, then return to review and confirm the exact app package and version you tested.</div>}
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-white p-4 dark:border-slate-700 dark:bg-slate-900"><div><a href={previewId?'/SuperAdmin':'/Motherboard#builder-extensions'} className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-800 dark:text-cyan-200"><ArrowLeft className="h-4 w-4" />{previewId?'Chip review':'Motherboard'}</a><h1 className="mt-2 flex items-center gap-2 text-xl font-bold"><Puzzle className="h-5 w-5 text-cyan-700" />{runtime.context.chip_name||'Builder Chip'}</h1><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{runtime.context.merchant_name} · Version {runtime.app.version}</p></div><div className="flex flex-wrap items-center gap-3"><span role="status" className={'rounded-full px-3 py-2 text-sm font-semibold '+(connected?'bg-emerald-100 text-emerald-900':'bg-slate-100 text-slate-700')}>{connected?'Connected to openTILL':'Waiting for app connection'}</span><button onClick={retry} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 font-semibold"><RefreshCw className="h-4 w-4" />Reload app</button></div></header>
      <div className="flex flex-wrap justify-between gap-2 px-1 text-xs text-slate-600 dark:text-slate-300"><p>{runtime.app.type==='platform'?'Hosted by openTILL.':'App provided by '+runtime.app.origin+'.'} It can access this Chip’s saved data and the displayed merchant context.</p><span className="inline-flex items-center gap-1"><ExternalLink className="h-3 w-3" />Payments and other merchant records are not shared.</span></div>
      <iframe key={frameKey} ref={frame} onLoad={frameLoaded} src={runtime.app.url+(runtime.app.type==='platform'?'#opentill_chip_session='+frameSession:'')} title={(runtime.context.chip_name||'Builder Chip')+' application'} sandbox={runtime.app.type==='platform'?'allow-scripts allow-forms':'allow-scripts allow-same-origin allow-forms'} referrerPolicy="origin" className="min-h-[70vh] w-full rounded-xl border border-slate-300 bg-white shadow-sm" />
    </div>
  </main>;
}
