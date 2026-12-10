import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, CheckCircle2, Code2, Download, ExternalLink, Lightbulb, Loader2, RefreshCw, Save, ShieldCheck, Sparkles} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {createWizardPreviewBridge, wizardAssetUrl, wizardFields, wizardPartialFields, wizardPreviewApp, wizardUpdateField} from '@/lib/chipWizardPreview.mjs';

const pendingStatuses = new Set(['questioning', 'generating', 'submitting']);
const statusLabels = {questioning:'Preparing questions', questions_ready:'Ready for your answers', generating:'Building your Chip', ready:'Ready to preview', failed:'Needs attention', interrupted:'Build interrupted', submitting:'Submitting for review', submitted:'Submitted for review'};
const defaults = {name:'', category:'productivity', pricing_model:'free', price:'', billing_period:'monthly', app_version:'1.0.0', support_contact:'', license:''};
const inputClass = 'w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-950 shadow-sm focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100';
const primaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-50';
const errorText = error => String(error?.message || error || 'This request could not finish. Please try again.').slice(0, 500);
const initialFields = draft => ({...defaults, ...draft?.fields, price:draft?.fields?.price == null ? '' : String(draft.fields.price)});

function DraftPreview({draft, onConnected}) {
  const frame = useRef(null), activeBridge = useRef(null), loads = useRef(0);
  const [connected, setConnected] = useState(false), [blocked, setBlocked] = useState(false), [timedOut, setTimedOut] = useState(false);
  const session = useMemo(() => crypto.randomUUID(), []);
  const verified = useMemo(() => {try {return {app:wizardPreviewApp(draft.result)};} catch(error) {return {error:errorText(error)};}}, [draft.result]);
  useEffect(() => {
    if (!verified.app || blocked) return;
    let timer;
    const bridge = createWizardPreviewBridge({result:draft.result, draftId:draft.id, session,
      getFrameWindow:() => frame.current?.contentWindow,
      onConnected:() => {clearTimeout(timer);setConnected(true);setTimedOut(false);onConnected(true);}});
    activeBridge.current = bridge;
    window.addEventListener('message', bridge.receive);
    timer = setTimeout(() => setTimedOut(true), 20000);
    return () => {clearTimeout(timer);bridge.dispose();window.removeEventListener('message', bridge.receive);activeBridge.current=null;};
  }, [draft.id, draft.result, verified.app, blocked, session, onConnected]);
  const frameLoaded = () => {
    if (++loads.current > 1) {activeBridge.current?.dispose();setBlocked(true);setConnected(false);onConnected(false);}
  };
  return <section aria-label="Chip preview" className="overflow-hidden rounded-2xl border border-slate-300 bg-white">
    <div className="space-y-2 border-b bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-slate-950">Try your Chip</h3><span role="status" className={'rounded-full px-3 py-1 text-xs font-semibold '+(connected?'bg-emerald-100 text-emerald-900':'bg-amber-100 text-amber-950')}>{connected?'SDK connected':blocked?'Preview stopped':timedOut?'Connection not detected':'Connecting to preview…'}</span></div>
      <p className="text-sm leading-6 text-slate-600">Sample merchant, temporary data. This preview has no access to live merchant records, payment, hardware or external service connections. Reloading clears its data.</p>
    </div>
    {verified.error || blocked ? <p role="alert" className="p-5 text-sm text-red-800">{verified.error || 'The app navigated away from its verified package. Reload the preview to reconnect safely.'}</p> : <iframe ref={frame} onLoad={frameLoaded} src={verified.app.url+'#opentill_chip_session='+session} title={(draft.result.fields?.name || 'Your Chip')+' · sample preview'} sandbox="allow-scripts" referrerPolicy="origin" className="h-[65vh] min-h-[420px] w-full bg-white" />}
    {timedOut&&!connected&&<p role="alert" className="border-t bg-amber-50 p-4 text-sm text-amber-950">The app has not connected to the Chip SDK. Reload once, then return to Questions to revise and rebuild if needed. A visible screen alone is not a successful integration test.</p>}
  </section>;
}

function downloadPackage(result) {
  const download = result?.download;
  if (!download?.base64 || download.base64.length > 15000000) throw new Error('The package download is unavailable. Reload this saved draft.');
  const binary = atob(download.base64), bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], {type:'application/zip'}));
  const anchor = document.createElement('a');
  anchor.href=url; anchor.download=String(download.filename || 'opentill-chip.zip').replace(/[^a-zA-Z0-9._-]/g, '_');
  document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PriceSummary({fields}) {
  const amount = Number(fields.price || 0).toLocaleString('en-US', {style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
  return <><strong>{fields.pricing_model==='free'?'Free':amount+' USD'}</strong>{fields.pricing_model!=='free'&&<span>{fields.billing_period==='monthly'?' / month':fields.billing_period==='yearly'?' / year':' one time'}</span>}{fields.pricing_model==='freemium'&&<span> · freemium classification, one configured price</span>}</>;
}

export default function ChipBuilderWizard({builder, onSubmitted}) {
  const [drafts,setDrafts]=useState([]), [draft,setDraft]=useState(null), [idea,setIdea]=useState('');
  const [answers,setAnswers]=useState({}), [fields,setFields]=useState(defaults);
  const [busy,setBusy]=useState(''), [loading,setLoading]=useState(true), [error,setError]=useState(''), [notice,setNotice]=useState('');
  const [publicAssets,setPublicAssets]=useState(false), [rights,setRights]=useState(false), [supportedScope,setSupportedScope]=useState(false), [tested,setTested]=useState(false), [confirmed,setConfirmed]=useState(false);
  const [previewConnected,setPreviewConnected]=useState(false), [previewReload,setPreviewReload]=useState(0), [editing,setEditing]=useState(false);
  const alive=useRef(true), currentId=useRef(null), lastSubmitted=useRef(null), operation=useRef(false);
  const titleRef=useRef(null), errorRef=useRef(null), noticeRef=useRef(null);
  const builderId=builder?.id;
  useEffect(() => {alive.current=true;return () => {alive.current=false;};}, []);
  useEffect(() => {if(error)errorRef.current?.focus();else if(notice)noticeRef.current?.focus();}, [error,notice]);
  const call=useCallback((action,body={}) => openTILL.chipWizard(action,{...body,builder_id:builderId}), [builderId]);
  const remember=useCallback(next => {
    setDraft(next);currentId.current=next?.id || null;
    if (next) setDrafts(old => [next,...old.filter(item => item.id!==next.id)]);
  }, []);
  const hydrate=useCallback(next => {
    remember(next);setFields(initialFields(next));setAnswers(Object.fromEntries((next?.answers||[]).map(item => [item.id,item.answer])));
    setIdea(next?.idea||'');setPublicAssets(false);setRights(false);setSupportedScope(false);setTested(false);setConfirmed(false);setPreviewConnected(false);setEditing(false);setError('');setNotice('');
  }, [remember]);
  useEffect(() => {
    let cancelled=false;setLoading(true);
    call('list').then(result => {if(!cancelled)setDrafts(result.drafts||[]);}).catch(reason => {if(!cancelled)setError(errorText(reason));}).finally(() => {if(!cancelled)setLoading(false);});
    return () => {cancelled=true;};
  }, [call]);
  useEffect(() => {
    if (!draft || !pendingStatuses.has(draft.status)) return;
    let cancelled=false, timer;
    const id=draft.id;
    const poll=async () => {
      try {
        const response=await call('get',{draft_id:id});
        if(cancelled || currentId.current!==id)return;
        const next=response.draft;remember(next);setError('');
        if(!pendingStatuses.has(next.status)) {
          setFields(initialFields(next));setAnswers(Object.fromEntries((next.answers||[]).map(item => [item.id,item.answer])));
          setTested(false);setConfirmed(false);setPreviewConnected(false);return;
        }
      } catch(reason) {if(!cancelled)setError('Status check failed: '+errorText(reason)+' Your saved build can be resumed.');}
      if(!cancelled)timer=setTimeout(poll, 4000);
    };
    timer=setTimeout(poll,2500);
    return () => {cancelled=true;clearTimeout(timer);};
  }, [draft?.id,draft?.status,call,remember]);
  useEffect(() => {
    if(draft?.status==='submitted' && lastSubmitted.current!==draft.id) {lastSubmitted.current=draft.id;onSubmitted?.(draft);}
  }, [draft?.id,draft?.status,onSubmitted]);
  const run=async (action,body={},apply=remember) => {
    if(operation.current)return null;
    operation.current=true;setBusy(action);setError('');setNotice('');
    try {const response=await call(action,body);if(alive.current){if(response.draft)apply(response.draft);return response;}}
    catch(reason){if(alive.current)setError(errorText(reason));}
    finally{operation.current=false;if(alive.current)setBusy('');}
    return null;
  };
  const newDraft=() => {hydrate(null);titleRef.current?.focus();};
  const resume=id => run('get',{draft_id:id},hydrate);
  const start=async event => {event.preventDefault();if(idea.trim().length<10){setError('Describe your idea in at least 10 characters.');return;}await run('start',{idea:idea.trim()},hydrate);};
  const formPayload=() => ({draft_id:draft.id,answers:(draft.questions||[]).map(question=>({id:question.id,answer:String(answers[question.id]||'').trim()})),fields:wizardFields(fields)});
  const save=async () => {
    try {const response=await run('save',{draft_id:draft.id,answers:(draft.questions||[]).map(question=>({id:question.id,answer:String(answers[question.id]||'').trim()})),fields:wizardPartialFields(fields)});if(response){setEditing(false);setNotice('Draft saved. Resume it here whenever you are ready.');setTested(false);setConfirmed(false);setPreviewConnected(false);}}
    catch(reason){setError(errorText(reason));}
  };
  const generate=async event => {
    event.preventDefault();
    if(!publicAssets||!rights){setError('Confirm public hosting and distribution rights before building.');return;}
    try {const payload=formPayload();if(payload.answers.some(item=>!item.answer))throw new Error('Answer each question before building.');if(scopeRequired&&!supportedScope)throw new Error('Confirm the supported standalone scope before building.');const response=await run('generate',{...payload,public_assets_confirmed:true,...(scopeRequired?{supported_scope_confirmed:true}:{})});if(response){setEditing(false);setTested(false);setConfirmed(false);setPreviewConnected(false);}}
    catch(reason){setError(errorText(reason));}
  };
  const submit=async () => {if(!tested||!confirmed||!previewConnected)return;await run('submit',{draft_id:draft.id,confirmed:true,preview_confirmed:true});};
  const updateField=(key,value)=>setFields(old=>wizardUpdateField(old,key,value));
  const pending=Boolean(draft&&pendingStatuses.has(draft.status)), ready=draft?.status==='ready'&&!editing;
  const stage=!draft?0:draft.status==='questioning'||editing||draft.status==='questions_ready'?1:draft.status==='submitted'||draft.status==='submitting'?4:ready?3:2;
  const result=draft?.result, resultFields={...draft?.fields,...result?.fields}, submitted=draft?.status==='submitted';
  const canEdit=draft&&(['questions_ready','ready','failed','interrupted'].includes(draft.status))&&(!ready||editing)&&draft.questions?.length>0;
  const connectPreview=useCallback(value=>{setPreviewConnected(value);if(!value)setTested(false);},[]);
  const reloadPreview=()=>{setPreviewConnected(false);setTested(false);setPreviewReload(value=>value+1);};
  const artifactFiles=Array.isArray(result?.files)?result.files:[];
  const scopeRequired=draft?.supported===false||Boolean(draft?.unsupported_needs?.length);
  return <div className="space-y-6 p-4 text-slate-950 sm:p-6 lg:p-8">
    <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-950 via-indigo-900 to-violet-800 p-6 text-white sm:p-8">
      <div className="relative max-w-3xl"><span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-semibold"><Sparkles className="h-4 w-4"/>Build with SI</span><h2 ref={titleRef} tabIndex={-1} className="mt-4 text-3xl font-bold tracking-tight focus:outline-none sm:text-4xl">Your idea. A working Chip.</h2><p className="mt-3 max-w-2xl text-base leading-7 text-indigo-100">Describe a useful tool, answer a few questions, then try the app before you submit it. openTILL prepares the app, source and documentation together.</p></div>
      <ol aria-label="Chip creation progress" className="relative mt-7 grid grid-cols-5 gap-1 sm:gap-3">{['Idea','Questions','Build','Review','Submit'].map((label,index)=><li key={label} aria-current={stage===index?'step':undefined} className={'border-t-2 pt-3 text-center text-xs font-medium sm:text-sm '+(index<=stage?'border-cyan-300 text-white':'border-white/20 text-indigo-200')}><span className="block">{index+1}</span>{label}</li>)}</ol>
    </header>

    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <main className="min-w-0 space-y-5">
        {error&&<div ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-900 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-red-400">{error}</div>}
        {notice&&<p ref={noticeRef} tabIndex={-1} role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-emerald-400">{notice}</p>}
        {!draft&&<form onSubmit={start} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div><h3 className="flex items-center gap-2 text-xl font-bold"><Lightbulb className="h-6 w-6 text-amber-600"/>What would you like to build?</h3><p className="mt-2 text-sm leading-6 text-slate-600">Start with the person who needs it and the task it should make easier. For example: a daily opening checklist with editable tasks and saved completion.</p></div>
          <label className="block text-sm font-semibold" htmlFor="chip-wizard-idea">Your Chip idea</label><textarea id="chip-wizard-idea" required minLength={10} maxLength={4000} rows={7} className={inputClass} value={idea} onChange={event=>setIdea(event.target.value)} placeholder="Who is this for? What should they be able to do?" disabled={!!busy}/>
          <p className="text-xs leading-5 text-slate-600">Use sample details. Do not enter passwords, API keys, wallet phrases or customer information.</p>
          <button className={primaryClass} disabled={!!busy||!builderId} type="submit">{busy?<Loader2 className="h-4 w-4 animate-spin"/>:<ArrowRight className="h-4 w-4"/>}Shape my idea</button>
        </form>}

        {draft&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-100 px-4 py-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{draft.fields?.name||draft.idea?.slice(0,100)||'Saved Chip draft'}</p><p className="text-xs text-slate-600">{statusLabels[draft.status]||draft.status}</p></div><button type="button" onClick={()=>resume(draft.id)} disabled={!!busy} className={secondaryClass}><RefreshCw className="h-4 w-4"/>Refresh draft</button></div>}

        {pending&&<section aria-live="polite" className="space-y-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-6"><Loader2 className="h-8 w-8 animate-spin text-indigo-700"/><h3 className="text-xl font-bold">{statusLabels[draft.status]}</h3><p className="text-sm leading-6 text-indigo-950">{draft.message||'Your request is running on the server. This can take a few minutes.'}</p><p className="text-sm text-slate-600">You can leave this page and resume from Saved drafts. A build is not submitted or published automatically.</p>{draft.status==='submitting'&&<div className="space-y-3"><p className="text-sm leading-6">Your previously reviewed and confirmed version is preserved. Check its status or retry the same submission without rebuilding or changing its price.</p><div className="flex flex-wrap gap-3"><button type="button" className={secondaryClass} disabled={!!busy} onClick={()=>resume(draft.id)}><RefreshCw className="h-4 w-4"/>Check status</button><button type="button" className={secondaryClass} disabled={!!busy} onClick={()=>run('submit',{draft_id:draft.id,confirmed:true,preview_confirmed:true})}>Retry same submission</button></div><p className="text-xs text-slate-600">The server checks for an existing submission before creating one.</p></div>}</section>}

        {draft&&['failed','interrupted'].includes(draft.status)&&<section className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-5"><h3 className="font-bold">This draft needs another attempt</h3><p className="text-sm leading-6">{errorText(draft.error||draft.message||'The previous attempt did not finish.')}</p><button className={secondaryClass} disabled={!!busy} onClick={()=>run('retry',{draft_id:draft.id})}><RefreshCw className="h-4 w-4"/>Retry last step</button><p className="text-xs">Retry uses the previously saved request. To change the brief or pricing below, save it first.</p></section>}

        {canEdit&&<form onSubmit={generate} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div><h3 className="text-xl font-bold">A few details make it yours</h3>{draft.summary&&<p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{draft.summary}</p>}</div>
          {editing&&<p className="rounded-xl bg-indigo-50 p-4 text-sm leading-6 text-indigo-950">Saving these changes replaces this review candidate. Build and test the new package before submitting; the previously generated public files remain at their immutable URLs.</p>}
          {(draft.limitations?.length>0||scopeRequired)&&<div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6"><h4 className="font-bold">Supported scope</h4>{draft.limitations?.length>0&&<ul className="list-disc space-y-1 ps-5">{draft.limitations.map((item,index)=><li key={index}>{item}</li>)}</ul>}{draft.unsupported_needs?.length>0&&<p>Needs separate integration review: {draft.unsupported_needs.join('; ')}.</p>}{scopeRequired&&<label className="flex items-start gap-3"><input type="checkbox" checked={supportedScope} onChange={e=>setSupportedScope(e.target.checked)} disabled={!!busy} className="mt-1 h-4 w-4 shrink-0 accent-indigo-700"/><span>Build only the supported standalone version described above.</span></label>}</div>}
          {(draft.questions||[]).slice(0,3).map((question,index)=><fieldset key={question.id} className="space-y-3"><legend className="mb-2 text-sm font-semibold">{index+1}. {question.question}</legend>{question.options?.length>0&&<div className="flex flex-wrap gap-2">{question.options.map((option,i)=><button type="button" key={i} onClick={()=>setAnswers(old=>({...old,[question.id]:option}))} aria-pressed={answers[question.id]===option} disabled={!!busy} className={'rounded-full border px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700 '+(answers[question.id]===option?'border-indigo-600 bg-indigo-100 text-indigo-950':'border-slate-300 bg-white text-slate-700 hover:bg-slate-50')}>{option}</button>)}</div>}<textarea aria-label={question.question} value={answers[question.id]||''} onChange={event=>setAnswers(old=>({...old,[question.id]:event.target.value}))} maxLength={2000} rows={2} required disabled={!!busy} className={inputClass} placeholder="Choose an option or write your own answer."/></fieldset>)}
          <div className="border-t pt-5"><h4 className="font-bold">Marketplace details</h4><p className="mt-1 text-sm text-slate-600">Set the terms merchants will see. SI does not choose your price or distribution rights.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm font-semibold"><span>Chip name</span><input value={fields.name} onChange={e=>updateField('name',e.target.value)} maxLength={120} required disabled={!!busy} className={inputClass}/></label>
            <label className="space-y-2 text-sm font-semibold"><span>Category</span><select value={fields.category} onChange={e=>updateField('category',e.target.value)} disabled={!!busy} className={inputClass}>{['payment','inventory','reporting','integration','productivity','security','customization','other'].map(value=><option key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}</select></label>
            <label className="space-y-2 text-sm font-semibold"><span>Pricing model</span><select value={fields.pricing_model} onChange={e=>updateField('pricing_model',e.target.value)} disabled={!!busy} className={inputClass}><option value="free">Free</option><option value="one-time">One-time purchase</option><option value="subscription">Subscription</option><option value="freemium">Freemium · one configured price</option></select></label>
            <label className="space-y-2 text-sm font-semibold"><span>App version</span><input value={fields.app_version} onChange={e=>updateField('app_version',e.target.value)} maxLength={64} required placeholder="1.0.0" disabled={!!busy} className={inputClass}/><span className="block text-xs font-normal text-slate-500">Semantic version, such as 1.0.0.</span></label>
            {fields.pricing_model!=='free'&&<label className="space-y-2 text-sm font-semibold"><span>Price (USD)</span><input type="text" inputMode="decimal" value={fields.price} onChange={e=>updateField('price',e.target.value)} maxLength={10} required placeholder="9.99" disabled={!!busy} className={inputClass}/><span className="block text-xs font-normal text-slate-500">Up to two decimal places. Merchants pay the DUC equivalent at checkout.</span></label>}
            {['subscription','freemium'].includes(fields.pricing_model)&&<label className="space-y-2 text-sm font-semibold"><span>Billing interval</span><select value={fields.billing_period} onChange={e=>updateField('billing_period',e.target.value)} disabled={!!busy} className={inputClass}><option value="monthly">Monthly</option><option value="yearly">Yearly</option>{fields.pricing_model==='freemium'&&<option value="one-time">One-time</option>}</select></label>}
            {fields.pricing_model==='freemium'&&<p className="rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-950 sm:col-span-2">Freemium classification does not create a free tier or upgrade flow. Marketplace checkout uses the single price and interval above. Tiered access needs a separate reviewed implementation.</p>}
            <label className="space-y-2 text-sm font-semibold sm:col-span-2"><span>Support email or contact URL</span><input value={fields.support_contact} onChange={e=>updateField('support_contact',e.target.value)} required maxLength={300} disabled={!!busy} className={inputClass}/></label>
            <label className="space-y-2 text-sm font-semibold sm:col-span-2"><span>License and distribution rights</span><textarea value={fields.license} onChange={e=>updateField('license',e.target.value)} required maxLength={1000} rows={3} disabled={!!busy} className={inputClass} placeholder="State the license for your app and any third-party assets, and the rights you grant to distribute it."/></label>
          </div>
          <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-4 text-sm leading-6"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)} disabled={!!busy} className="mt-1 h-4 w-4 shrink-0 accent-indigo-700"/><span>I have the rights to distribute this app and its included content under the license above.</span></label>
          <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6"><input type="checkbox" checked={publicAssets} onChange={e=>setPublicAssets(e.target.checked)} disabled={!!busy} className="mt-1 h-4 w-4 shrink-0 accent-indigo-700"/><span>I understand that generating hosts the app, source and documentation at public, immutable URLs before marketplace approval. My idea, answers and content contain no secrets or private customer data.</span></label>
          <div className="flex flex-wrap gap-3"><button type="button" className={secondaryClass} disabled={!!busy} onClick={save}><Save className="h-4 w-4"/>Save draft</button><button type="submit" className={primaryClass} disabled={!!busy||!publicAssets||!rights||(scopeRequired&&!supportedScope)}>{busy==='generate'?<Loader2 className="h-4 w-4 animate-spin"/>:<Sparkles className="h-4 w-4"/>}Build my Chip</button></div>
        </form>}

        {ready&&result&&<>
          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"><div className="flex flex-wrap gap-4"><img src="/chips/builder.svg" alt="Default Builder Chip artwork" className="h-20 w-20 rounded-2xl border bg-slate-50"/><div className="min-w-0 flex-1"><h3 className="break-words text-2xl font-bold">{resultFields.name}</h3><p className="mt-1 text-sm text-slate-600">{resultFields.category} · Version {resultFields.app_version}</p><p className="mt-3 text-lg text-indigo-900"><PriceSummary fields={resultFields}/></p></div></div>
            <p className="text-sm leading-6 text-slate-600">Default Builder Chip artwork is included. Review the generated app and all its files below. Automatic checks do not replace your testing or administrator review.</p>
            <dl className="space-y-3 text-sm"><div><dt className="font-semibold">Support</dt><dd className="break-words">{resultFields.support_contact}</dd></div><div><dt className="font-semibold">License and distribution</dt><dd className="whitespace-pre-wrap break-words">{resultFields.license}</dd></div>{resultFields.description&&<div><dt className="font-semibold">Description</dt><dd className="whitespace-pre-wrap break-words leading-6">{resultFields.description}</dd></div>}</dl>
            <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer text-sm font-semibold">Complete submission details</summary><pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs leading-6">{JSON.stringify(resultFields,null,2)}</pre></details>
            <div className="flex flex-wrap gap-3"><button className={secondaryClass} onClick={()=>{setEditing(true);setPublicAssets(false);setRights(false);setTested(false);setConfirmed(false);}} disabled={!!busy}>Revise answers & details</button><button className={secondaryClass} onClick={()=>{try{downloadPackage(result);}catch(reason){setError(errorText(reason));}}}><Download className="h-4 w-4"/>Download package</button></div>
            <div className="flex flex-wrap gap-4 text-sm font-semibold text-indigo-800">{[['Source files',result.source_url],['Documentation',result.documentation_url]].map(([label,url])=>wizardAssetUrl(url,result)&&<a key={label} href={wizardAssetUrl(url,result)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">{label}<ExternalLink className="h-4 w-4"/></a>)}</div>
            {(result.limitations||draft.limitations)?.length>0&&<div className="rounded-xl bg-amber-50 p-4"><h4 className="text-sm font-bold text-amber-950">Review these limitations</h4><ul className="mt-2 list-disc space-y-1 ps-5 text-sm leading-6 text-amber-950">{(result.limitations||draft.limitations).map((item,index)=><li key={index}>{item}</li>)}</ul></div>}
            <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer text-sm font-semibold">Package checks and generated files ({artifactFiles.length})</summary><p className="mt-3 text-sm text-slate-600">Runtime checks: {result.validation?.runtime_checks==='not_run'?'Not run by the generator. Test the preview below.':String(result.validation?.runtime_checks||'Not reported')}. Administrator review is still required.</p>{result.validation?.static_checks?.length>0&&<ul className="my-3 list-disc space-y-1 ps-5 text-sm">{result.validation.static_checks.map((item,index)=><li key={index}>{typeof item==='string'?item:JSON.stringify(item)}</li>)}</ul>}{artifactFiles.map((file,index)=><details key={file.path||index} className="mt-3 min-w-0 rounded-lg border border-slate-200"><summary className="cursor-pointer break-all p-3 font-mono text-xs">{file.path}</summary><pre className="max-h-96 overflow-auto border-t bg-slate-950 p-4 text-xs leading-5 text-slate-100"><code>{file.content}</code></pre></details>)}</details>
          </section>
          <div className="flex justify-end"><button className={secondaryClass} onClick={reloadPreview}><RefreshCw className="h-4 w-4"/>Reload preview & clear sample data</button></div>
          <DraftPreview key={draft.id+':'+result.package_id+':'+previewReload} draft={draft} onConnected={connectPreview}/>
          <section className="space-y-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-5 sm:p-6"><h3 className="text-xl font-bold">Ready for a human review?</h3><label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={tested} onChange={e=>setTested(e.target.checked)} disabled={!previewConnected||!!busy} className="mt-1 h-4 w-4 shrink-0 accent-indigo-700"/><span>I tested this preview, including its main actions and saved data, and reviewed the source, pricing and limitations.</span></label><label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={!!busy} className="mt-1 h-4 w-4 shrink-0 accent-indigo-700"/><span>Submit this exact version for administrator review. I understand it is not approved or published in the marketplace yet.</span></label><button className={primaryClass} disabled={!!busy||!tested||!confirmed||!previewConnected} onClick={submit}><ShieldCheck className="h-4 w-4"/>Submit for review</button></section>
        </>}

        {submitted&&<section className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-6"><CheckCircle2 className="h-10 w-10 text-emerald-700"/><h3 className="text-2xl font-bold">Your Chip is submitted</h3><p className="text-sm leading-6">Track the review in My Chips. Merchants can mint and use it after administrator testing, approval and publication.</p><p className="break-all text-sm"><strong>Submission:</strong> {draft.submission_id||result?.submission_id||'See My Chips for your saved submission.'}</p><p className="text-sm"><strong>Status:</strong> {draft.submission_status||result?.submission_status||'Submitted for review'}</p><div className="flex flex-wrap gap-3"><button type="button" className={secondaryClass} onClick={newDraft}>Build another Chip</button>{result?.download&&<button type="button" className={secondaryClass} onClick={()=>{try{downloadPackage(result);}catch(reason){setError(errorText(reason));}}}><Download className="h-4 w-4"/>Download submitted package</button>}</div></section>}
      </main>

      <aside className="space-y-5 lg:sticky lg:top-32">
        <section className="rounded-2xl border border-slate-200 bg-slate-50 p-5"><h3 className="flex items-center gap-2 font-bold"><Code2 className="h-5 w-5 text-indigo-700"/>What can I build?</h3><p className="mt-3 text-sm leading-6 text-slate-600">Four standalone starters: a checklist, notes app, small record tracker or simple arithmetic calculator. SI defines the workflow and fields; a tested template supplies the app code, with isolated Chip storage and explicit Save and Reload controls.</p><p className="mt-3 text-sm leading-6 text-slate-600">Live POS records, customer data, payment processing, hardware and external APIs need a separate reviewed integration. Generating a screen does not connect those services. Use Submit New Chip for advanced apps you build yourself.</p><a href="/BuilderDocs" className="mt-4 inline-block text-sm font-semibold text-indigo-800 underline">Read the Builder Guide</a></section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center justify-between gap-3"><h3 className="font-bold">Saved drafts</h3><button className="text-sm font-semibold text-indigo-800 underline disabled:opacity-50" onClick={newDraft} disabled={!!busy}>New idea</button></div>{loading?<p role="status" className="mt-4 text-sm text-slate-600">Loading drafts…</p>:drafts.length===0?<p className="mt-4 text-sm text-slate-600">Your drafts will appear here after you start.</p>:<ul className="mt-3 max-h-96 space-y-2 overflow-y-auto">{drafts.map(item=><li key={item.id}><button type="button" disabled={!!busy} onClick={()=>resume(item.id)} aria-current={draft?.id===item.id?'true':undefined} className={'w-full rounded-xl border p-3 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700 disabled:opacity-50 '+(draft?.id===item.id?'border-indigo-300 bg-indigo-50':'border-slate-200 hover:bg-slate-50')}><span className="block break-words text-sm font-semibold">{item.fields?.name||item.idea?.slice(0,80)||'Chip draft'}</span><span className="mt-1 block text-xs text-slate-600">{statusLabels[item.status]||item.status}</span></button></li>)}</ul>}</section>
      </aside>
    </div>
  </div>;
}
