import React, {useEffect, useRef, useState} from 'react';
import {ArrowRight, CheckCircle2, Clock3, FileCheck2, Link2, Loader2, RefreshCw} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import OpenTILLPaymentsLogo from './OpenTILLPaymentsLogo';
import {assertBoardingAdmin, assertBoardingConnection, assertBoardingStatus, boardingBusinessPayload, boardingLinkageLabel, boardingSettingsPayload, boardingStateLabel, canEnableBoarding, canStartBoarding, emptyBoardingBusiness, safeNorthEnrollmentLink} from './northBoardingModel.mjs';

const invoke = async (name, payload = {}) => (await openTILL.functions.invoke(name, payload)).data;
const message = error => error.response?.data?.error || error.data?.error || error.message || 'North onboarding could not be loaded.';
const panel = 'rounded-xl border border-slate-200 bg-white p-4 text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:p-5';
const note = 'rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100';
const muted = 'text-sm text-slate-600 dark:text-slate-300';
const defaultSettings = {enabled:false,environment:'sandbox',plan_id:'',approval_reference:'',version:0};
const dateText = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Not checked yet';
const boardingDocs = 'https://developer.north.com/products/merchant-management/merchant-boarding-api';
const httpText = value => value == null ? 'No HTTP result' : `HTTP ${value}`;

function Field({label, value}) {
  return <div className="min-w-0"><dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</dt><dd className="mt-1 break-all text-sm font-semibold">{value || 'Pending'}</dd></div>;
}

function BusinessQuestions({value,onChange,today,issue}) {
  return <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <div><h3 className="font-semibold">About your business</h3><p className={`mt-1 ${muted}`}>North requires these answers for your application. Enter your actual business details; you can review them with North before signing.</p></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Business established date<Input className="mt-1" type="date" min="0001-01-01" max={today} value={value.businessSince} onChange={e=>onChange('businessSince',e.target.value)}/><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">The date your business was established. Future dates are not accepted.</span></label>
      <label className="text-sm font-medium">Previous credit card processing?<select className="mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 text-slate-950 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" value={value.hasCreditCardProcessingHistory} onChange={e=>onChange('hasCreditCardProcessingHistory',e.target.value)}><option value="">Choose Yes or No</option><option value="true">Yes</option><option value="false">No</option></select><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Has this business processed credit card payments before?</span></label>
      <label className="text-sm font-medium">One-time billing (%)<Input className="mt-1" type="number" inputMode="decimal" min="0" max="100" step="any" value={value.oneTimePercentage} onChange={e=>onChange('oneTimePercentage',e.target.value)}/></label>
      <label className="text-sm font-medium">Recurring billing (%)<Input className="mt-1" type="number" inputMode="decimal" min="0" max="100" step="any" value={value.recurringPercentage} onChange={e=>onChange('recurringPercentage',e.target.value)}/></label>
    </div>
    <p className={muted}>One-time and recurring billing must total exactly 100%. Enter 0 for a billing type you do not use.</p>
    {issue&&<p role="status" className="text-sm text-amber-800 dark:text-amber-200">{issue}</p>}
  </div>;
}

function ApplicationDetails({application, environment, compact = false}) {
  const link = safeNorthEnrollmentLink(application.enrollment_url, environment);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="flex items-center gap-2 font-semibold"><FileCheck2 aria-hidden="true" className="h-5 w-5 text-indigo-600 dark:text-indigo-300"/>{boardingStateLabel(application)}</p><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{environment === 'production' ? 'Production application' : 'Sandbox application'}</span></div>
    <dl className="grid gap-4 sm:grid-cols-2">
      <Field label="North application" value={application.application_status}/>
      <Field label="Underwriting" value={application.underwriting_status}/>
      <Field label="Merchant MID" value={application.mid}/>
      <Field label="Ambassador reference" value={application.ambassador_id || 'Independent merchant'}/>
      {application.appsubmit_source && <Field label="Reserved AppSubmit source" value={application.appsubmit_source}/>}
      <Field label="Last checked" value={dateText(application.last_checked_at)}/>
    </dl>
    <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800"><p className="flex items-center gap-2 font-medium"><Link2 aria-hidden="true" className="h-4 w-4"/>{boardingLinkageLabel(application)}</p><p className="mt-1">The MID belongs to this merchant. openTILL preserves the referring ambassador’s link; North residual attribution still requires provider confirmation.</p></div>
    {application.next_step && <p className={note} role="status">{application.next_step}</p>}
    {!compact && link && <Button asChild><a href={link} target="_blank" rel="noopener noreferrer">Continue securely with North<ArrowRight aria-hidden="true"/></a></Button>}
    {!compact && <p className={muted}>North approval and MID linkage do not switch on live payments or create commission earnings. Payment credentials, certification and processing records remain separate.</p>}
  </div>;
}

export default function NorthBoardingPanel({merchantId, admin = false}) {
  const [data,setData] = useState(null), [settings,setSettings] = useState(defaultSettings);
  const [connection,setConnection] = useState(null);
  const [loading,setLoading] = useState(true), [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('');
  const [consent,setConsent] = useState(false), [autoSubmit,setAutoSubmit] = useState(false);
  const [contact,setContact] = useState({firstName:'',lastName:'',email:''});
  const [business,setBusiness] = useState(emptyBoardingBusiness), [businessTouched,setBusinessTouched] = useState(false);
  const mounted = useRef(true), actionLock = useRef(false), requestVersion = useRef(0);

  async function load() {
    const version = ++requestVersion.current;
    const response = admin ? assertBoardingAdmin(await invoke('getNorthBoardingAdmin'))
      : assertBoardingStatus(await invoke('getNorthBoardingStatus', {merchant_id:merchantId}), merchantId);
    if (mounted.current && version === requestVersion.current) {
      setData(response);
      if (admin) setSettings({...defaultSettings,...response.settings,environment:response.configuration?.environment || response.settings.environment,plan_id:response.settings.plan_id == null ? '' : String(response.settings.plan_id)});
      else setContact({firstName:String(response.contact?.firstName || ''),lastName:String(response.contact?.lastName || ''),email:String(response.contact?.email || '')});
    }
    return response;
  }
  useEffect(() => {
    let current = true;
    mounted.current = true; setData(null); setConnection(null); setError(''); setNotice(''); setLoading(true); setConsent(false); setAutoSubmit(false);
    setContact({firstName:'',lastName:'',email:''}); setBusiness(emptyBoardingBusiness()); setBusinessTouched(false);
    if (!admin && !merchantId) { setLoading(false); return () => { mounted.current = false; requestVersion.current++; }; }
    load().catch(e => { if (mounted.current && current) setError(message(e)); }).finally(() => { if (mounted.current && current) setLoading(false); });
    return () => { current = false; mounted.current = false; requestVersion.current++; };
  }, [merchantId,admin]);

  async function action(kind, selectedMerchantId = merchantId) {
    if (actionLock.current || !mounted.current) return;
    if (kind === 'check' && !admin) return;
    if (kind === 'start' && !canStartBoarding(data,consent,autoSubmit,busy)) return;
    let businessPayload;
    if (kind === 'start') {
      try { businessPayload=boardingBusinessPayload(business,{today:new Date().toISOString().slice(0,10)}); }
      catch (e) { setBusinessTouched(true); setError(message(e)); return; }
    }
    actionLock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if (kind === 'check') {
        const version = requestVersion.current;
        setConnection(null);
        const result = assertBoardingConnection(await invoke('checkNorthBoardingConnection'));
        if (mounted.current && version === requestVersion.current) setConnection(result);
        // Do not reload/save settings, create an application or turn on onboarding.
        return;
      } else if (kind === 'save') {
        const payload = boardingSettingsPayload(settings);
        if (payload.enabled && !canEnableBoarding(data.configuration,payload.environment)) throw new Error('North credentials, provider contract verification and approval are required before enabling automated boarding.');
        const result = await invoke('saveNorthBoardingSettings',payload);
        if (result?.success !== true) throw new Error('North onboarding settings were not saved.');
        if (mounted.current) setNotice('North onboarding settings saved. This does not activate merchant payments.');
      } else if (kind === 'start') {
        const result = await invoke('startNorthBoarding',{merchant_id:merchantId,consent:true,authorize_auto_submit:autoSubmit,contact,business:businessPayload});
        if (result?.success !== true) throw new Error('North application could not be started. Refresh its status before trying again.');
        if (mounted.current) setNotice('Your application request was recorded. Complete the required information and signatures with North.');
      } else if (kind === 'sync') {
        const result = await invoke('syncNorthBoarding',{merchant_id:selectedMerchantId});
        if (result?.success !== true) throw new Error('North status could not be refreshed.');
        if (mounted.current) setNotice('The latest available North application status has been checked.');
      }
      await load();
    } catch (e) {
      if (mounted.current) setError(message(e));
      // A failed write may already have reached North. Refresh its durable
      // application status before offering another create attempt.
      if (kind === 'start') { try { await load(); } catch { if (mounted.current) setData(previous => previous ? {...previous,can_start:false} : previous); } }
    } finally { actionLock.current = false; if (mounted.current) setBusy(false); }
  }

  const config = data?.configuration || {};
  const environment = data?.settings?.environment || config.environment || 'sandbox';
  const readyToEnable = canEnableBoarding(config,settings.environment);
  const savedReady = data?.can_start === true;
  const app = data?.application;
  const contactReady = !!(contact.firstName.trim() && contact.lastName.trim() && contact.email.trim());
  const today = new Date().toISOString().slice(0,10);
  let businessReady=false,businessIssue='';
  try { boardingBusinessPayload(business,{today}); businessReady=true; } catch (e) { businessIssue=message(e); }
  const updateBusiness=(key,value)=>{setBusiness(previous=>({...previous,[key]:value}));setBusinessTouched(true);};
  const fallback = safeNorthEnrollmentLink(data?.fallback_url, 'production');

  return <section className={panel} aria-label={admin ? 'North boarding administration' : 'Automated North application'}>
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><OpenTILLPaymentsLogo height="h-16" width="w-32"/><h2 className="mt-2 text-lg font-bold">{admin ? 'Merchant onboarding · Simplified Enrollment' : 'Your merchant application'}</h2><p className={`mt-1 ${muted}`}>{admin ? 'openTILL Payments uses North’s Merchant Boarding API to prepare hosted applications and preserve openTILL referrals.' : 'Apply through openTILL Payments. North is the processing provider and handles the hosted application, verification and agreements.'}</p>{admin && <a className="mt-2 inline-block text-sm font-semibold text-indigo-700 underline dark:text-indigo-300" href={boardingDocs} target="_blank" rel="noopener noreferrer">North Merchant Boarding API documentation</a>}</div><Button type="button" variant="outline" size="sm" disabled={busy || loading || (!admin && !merchantId)} onClick={() => action('reload')}><RefreshCw aria-hidden="true" className={busy ? 'animate-spin' : ''}/>Refresh</Button></div>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
    {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</p>}
    {loading ? <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Loading North onboarding…</p> : !data ? <p className={muted}>{merchantId || admin ? 'Use Refresh to reload North onboarding.' : 'Select your merchant account to view onboarding.'}</p> : admin ? <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">{[['Server credentials',config.has_credentials,'Present · see API check','Missing'],['Provider response contract',config.contract_ready,'Verified','Not verified'],['Environment approval',config.approved,'Recorded','Not recorded']].map(([label,ok,yes,no]) => <div key={label} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"><p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</p><p className="mt-2 flex items-center gap-2 text-sm font-semibold">{ok === true ? <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300"/> : <Clock3 className="h-4 w-4 text-amber-700 dark:text-amber-300"/>}{ok === true ? yes : no}</p></div>)}</div>
      <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">Check Merchant Boarding API access</h3><p className={`mt-1 ${muted}`}>Check authentication and the configured agent’s plan-list access. This check does not save settings or create an application.</p></div><Button type="button" variant="outline" disabled={busy} onClick={()=>action('check')}>Check API access</Button></div>
        {connection ? <div role="status" className="space-y-3"><dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Checked environment" value={connection.environment === 'production' ? 'Production' : 'Sandbox'}/>
          <Field label="Configured agent" value={connection.agent_id || 'Not configured'}/>
          <Field label="Authentication" value={`${connection.authenticated ? 'Accepted' : 'Not verified'} · ${httpText(connection.auth_status)}`}/>
          <Field label="Agent plan access" value={`${connection.plans_reachable ? 'Reachable' : 'Not verified'} · ${httpText(connection.plans_status)}`}/>
          {connection.plan_count != null && <Field label="Available plans" value={String(connection.plan_count)}/>}
          <Field label="Checked at" value={dateText(connection.checked_at)}/>
        </dl><p className={connection.authenticated && connection.plans_reachable ? muted : note}>{connection.message}</p></div> : <p className={muted}>No API access check has completed in this view.</p>}
        <p className={muted}>Successful access does not verify application response fields, AppSubmit attribution or North’s approval for live onboarding. Those requirements and payment activation remain separate.</p>
      </div>
      <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Branding for North-hosted enrollment</h3><OpenTILLPaymentsLogo height="h-12" width="w-24"/></div>
        <dl className="grid gap-3 sm:grid-cols-3"><Field label="Brand" value="openTILL Payments"/><Field label="Support" value="jason@opentill.io"/><Field label="Website" value="main.opentill.io"/></dl>
        <p className={muted}>North supports branding its hosted enrollment dashboard. Configure the openTILL Payments logo and contact information in your North account, or request that setup from North. Provider-hosted branding has not been verified by this panel.</p>
        <p className={muted}>openTILL’s own payment emails use our branding. This panel does not change North’s hosted pages or messages. North’s processor identity and required agreement disclosures must remain visible.</p>
      </div>
      {config.reason && <p className={note}>{config.reason}</p>}
      <div className={note}><p className="font-semibold">North application field update</p><p className="mt-1">Sandbox enforcement: December 14, 2026. Production enforcement: March 1, 2027. Applications now require the business established date, billing percentages totaling 100%, and an explicit answer about previous card processing.</p><p className="mt-2">North also requires a $9.95 Edge program fee when flat-rate pricing, any Edge-enabled equipment and cash discount on terminal equipment are all enabled. Unknown equipment types require review before submission. Confirm the applicable pricing in North before the merchant signs.</p></div>
      <p className={muted}>Simplified Enrollment prepares a hosted application; the merchant completes verification and signs directly with North. AppSubmit routing must be confirmed by North before applications using an assigned source can use automation. Existing assigned application links remain available.</p>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">Environment<select className="mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 text-slate-950 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" value={settings.environment} disabled onChange={e => setSettings(s => ({...s,environment:e.target.value}))}><option value="sandbox">Sandbox</option><option value="production">Production</option></select><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Controlled by the private server credential configuration.</span></label>
        <label className="text-sm font-medium">North application template ID<Input className="mt-1" value={settings.plan_id} inputMode="numeric" maxLength={15} onChange={e => setSettings(s => ({...s,plan_id:e.target.value}))} placeholder="North-approved plan ID"/></label>
        <label className="text-sm font-medium sm:col-span-2">North boarding approval reference<Input className="mt-1" value={settings.approval_reference || ''} maxLength={250} autoComplete="off" onChange={e => setSettings(s => ({...s,approval_reference:e.target.value}))} placeholder="North ticket or approval reference — no keys"/></label>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input className="mt-1 h-4 w-4 shrink-0" type="checkbox" checked={settings.enabled === true} disabled={!readyToEnable && !settings.enabled} onChange={e => setSettings(s => ({...s,enabled:e.target.checked}))}/><span>Enable automated applications for eligible merchants.<span className="mt-1 block text-xs text-slate-600 dark:text-slate-300">Requires issued credentials, verified provider responses and the matching environment approval. Merchants must authorize their own application.</span></span></label>
        <div><Button type="button" onClick={() => action('save')} disabled={busy}>Save onboarding settings</Button></div>
      </fieldset>
      <div className="border-t border-slate-200 pt-5 dark:border-slate-700"><h3 className="font-semibold">Applications and MID assignments</h3><p className={`mt-1 ${muted}`}>North determines underwriting approval. A linked MID does not confirm residuals or enable processing.</p>{data.applications.length ? <div className="mt-4 space-y-4">{data.applications.map(item => <article className="rounded-xl border border-slate-200 p-4 dark:border-slate-700" key={item.id || `${item.merchant_id}:${item.environment}`}><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 break-all font-semibold">{item.merchant_name || item.business_name || item.merchant_id}</p><Button size="sm" type="button" variant="outline" disabled={busy || item.can_sync === false || config.ready !== true} onClick={() => action('sync',item.merchant_id)}>Check North status</Button></div><ApplicationDetails application={item} environment={item.environment || environment} compact/></article>)}</div> : <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">No automated North applications yet. Existing AppSubmit requests remain in the Merchants tab.</p>}</div>
    </div> : <div className="space-y-4">
      {!savedReady && !app && <p role="status" className={note}>{data.reason || config.reason || 'Simplified Enrollment is waiting for North API access and approved configuration. Use your assigned North AppSubmit link when available, or request onboarding help.'}</p>}
      {app ? <><ApplicationDetails application={app} environment={environment}/><Button variant="outline" disabled={busy || data.can_sync !== true} onClick={() => action('sync')}>Check North status</Button></> : <>
        <ol className="grid gap-3 sm:grid-cols-3">{[['1','Start securely','Your saved merchant and ambassador information stays linked.'],['2','Complete with North','Review your details and sign North’s application on its site.'],['3','Track approval','North’s verified MID is linked to your merchant account.']].map(([number,title,detail]) => <li key={number} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800"><span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{number}</span><p className="mt-2 text-sm font-semibold">{title}</p><p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{detail}</p></li>)}</ol>
        {savedReady && <fieldset disabled={busy} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Owner first name<Input className="mt-1" value={contact.firstName} maxLength={80} autoComplete="given-name" onChange={e => setContact(c => ({...c,firstName:e.target.value}))}/></label><label className="text-sm font-medium">Owner last name<Input className="mt-1" value={contact.lastName} maxLength={80} autoComplete="family-name" onChange={e => setContact(c => ({...c,lastName:e.target.value}))}/></label><label className="text-sm font-medium sm:col-span-2">Application email<Input className="mt-1" type="email" value={contact.email} readOnly/><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Uses the owner email saved on your merchant account.</span></label></div><BusinessQuestions value={business} onChange={updateBusiness} today={today} issue={businessTouched?businessIssue:null}/><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={consent} onChange={e => setConsent(e.target.checked)}/><span>I authorize openTILL to send my business name, established date, billing percentages, previous card-processing answer and owner name/email to North to prepare my merchant application. I will complete the required details and sign North’s agreements myself.</span></label><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={autoSubmit} onChange={e => setAutoSubmit(e.target.checked)}/><span>Once North verifies that I completed and signed the application, authorize openTILL to submit it to North for underwriting automatically.<span className="mt-1 block text-xs text-slate-600 dark:text-slate-300">Optional. This does not sign North’s agreement or guarantee approval.</span></span></label><Button type="button" disabled={!contactReady || !businessReady || !canStartBoarding(data,consent,autoSubmit,busy)} onClick={() => action('start')}>{busy ? 'Preparing application…' : 'Start North application'}<ArrowRight aria-hidden="true"/></Button></fieldset>}
        {fallback && <p className={muted}>Your assigned application is also available: <a className="font-semibold text-indigo-700 underline dark:text-indigo-300" href={fallback} target="_blank" rel="noopener noreferrer">Continue with your North AppSubmit link</a>.</p>}
      </>}
    </div>}
  </section>;
}
