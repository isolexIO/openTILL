import {useEffect,useState} from 'react';
import {ArrowUpRight,Building2,CheckCircle2,ClipboardCheck,Loader2,Wallet} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';

const signupUrl='https://moonpay.hel.io';
const statuses={draft:'Ready to start',submitted:'Connection review requested',changes_requested:'Action needed',linked:'Account connection reviewed'};
const errorMessage=e=>e.response?.data?.error||e.message||'Your MoonPay setup could not be updated.';

export default function MoonPayCommerceOnboarding({merchantId,isAdmin=false}) {
  const [result,setResult]=useState(null),[form,setForm]=useState({company_id:'',settlement_wallet:'',controls_account:false}),[busy,setBusy]=useState('load'),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [consent,setConsent]=useState(false);
  async function createAccount(){
    if(busy||!consent||!canSubmit||!result?.signup?.available)return;
    setBusy('creating');setError('');setConsent(false);
    try{
      const contact=result.signup.contact;
      const {data}=await openTILL.functions.invoke('startMoonPayCommerceSignup',{
        merchant_id:merchantId,company:contact.company,name:contact.name,email:contact.email,consent:true
      });
      if(!data?.success||!/^[a-f0-9]{24}$/.test(data.company_id))throw new Error('Refresh the connection status before trying again.');
      setForm(previous=>({...previous,company_id:data.company_id}));
      setResult(previous=>({...previous,signup:{available:false,company_id:data.company_id}}));
      if(data.redirect_url){
        const target=new URL(data.redirect_url);
        if(['https://app.hel.io','https://moonpay.hel.io'].includes(target.origin)&&target.pathname==='/auth/external-login'&&!target.username&&!target.password&&!target.hash&&[...target.searchParams.keys()].join(',')==='token'){
          window.location.assign(target.href);
          return;
        }
      }
      setNotice('Account created. Sign in to MoonPay Commerce to complete verification and add your payout wallet.');
    }catch(e){
      setError(errorMessage(e));
      try{apply(await read());}catch{setResult(null);}
    }finally{setBusy('');}
  }
  function apply(data){
    if(data?.success!==true||!data.onboarding)throw new Error('MoonPay onboarding could not be loaded.');
    setConsent(false);setResult(data);setForm({company_id:data.onboarding.company_id||data.signup?.company_id||'',settlement_wallet:data.onboarding.settlement_wallet||'',controls_account:false});
  }
  async function read(){const {data}=await openTILL.functions.invoke('getMoonPayCommerceOnboarding',{merchant_id:merchantId});return data;}
  useEffect(()=>{let active=true;setResult(null);setError('');setNotice('');setBusy('load');read().then(data=>{if(active)apply(data);}).catch(e=>{if(active)setError(errorMessage(e));}).finally(()=>{if(active)setBusy('');});return()=>{active=false;};},[merchantId]);
  async function refresh(){if(busy)return;setBusy('refresh');setError('');try{apply(await read());}catch(e){setError(errorMessage(e));}finally{setBusy('');}}
  async function submit(event){
    event.preventDefault();if(busy||!result?.onboarding||isAdmin||result.can_submit!==true||!form.controls_account)return;
    setBusy('submit');setError('');setNotice('');
    try{
      const {data}=await openTILL.functions.invoke('submitMoonPayCommerceOnboarding',{merchant_id:merchantId,version:result.onboarding.version,company_id:form.company_id.trim(),settlement_wallet:form.settlement_wallet.trim(),controls_account:true});
      if(data?.success!==true)throw new Error('Connection review could not be requested.');
      apply(data.onboarding?data:await read());setNotice('Your account details are in the openTILL review queue. This request does not enable card payments or change your current receiving account.');
    }catch(e){setError(errorMessage(e));}finally{setBusy('');}
  }
  const onboarding=result?.onboarding,canSubmit=!isAdmin&&result?.can_submit===true;
  const needsReverification=onboarding?.status==='linked'&&onboarding.connection_verified!==true;
  return <section aria-labelledby="commerce-onboarding-title" className="overflow-hidden rounded-2xl border border-indigo-200 bg-white text-slate-900">
    <div className="bg-gradient-to-br from-indigo-950 to-blue-900 p-5 text-white sm:p-6"><div className="flex items-center gap-2 text-sm font-semibold text-blue-100"><Wallet className="h-5 w-5" aria-hidden="true"/>Your business. Your payment account.</div><h3 id="commerce-onboarding-title" className="mt-2 text-xl font-bold sm:text-2xl">Set up your MoonPay Commerce account</h3><p className="mt-2 max-w-2xl text-sm leading-6 text-blue-100">Create an account for your own business and receive eligible customer payments in USDC on Solana. You manage your MoonPay agreement, verification and settlement wallet.</p></div>
    <div className="space-y-5 p-5 sm:p-6">
      {canSubmit&&result.signup?.available&&<div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
        <h4 className="font-semibold">Create a linked Commerce account</h4>
        <p className="text-sm">New to MoonPay Commerce? Check your business details below. If you already have an account, use the sign-in link below instead.</p>
        <p className="break-words text-sm font-semibold">{result.signup.contact.company} · {result.signup.contact.name} · {result.signup.contact.email}</p>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={consent} disabled={!!busy} onChange={event=>setConsent(event.target.checked)}/>
          I authorize openTILL to share this information and a business reference with MoonPay to create my business account.</label>
        <Button type="button" disabled={!!busy||!consent} onClick={createAccount}>{busy==='creating'?'Creating account…':'Create account with MoonPay'}</Button>
      </div>}
      {result?.signup?.pending&&<p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">Account creation needs confirmation. Sign in to MoonPay or contact support before starting another application.</p>}
      {result?.signup?.company_id&&<p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">Your Commerce Merchant ID has been filled in. Finish verification and add your receiving wallet in MoonPay before requesting review.</p>}
      <ol className="grid gap-4 sm:grid-cols-2">
        <li className="rounded-xl border border-slate-200 p-4"><div className="flex items-center gap-2 font-semibold"><Building2 className="h-5 w-5 text-indigo-700" aria-hidden="true"/><span>1. Create your business account</span></div><p className="mt-2 text-sm leading-6 text-slate-600">Sign in to MoonPay Commerce using your own business wallet or email. If another company is already signed in, switch to the correct account before continuing.</p><a href={signupUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700">{onboarding?.company_id?'Open your MoonPay account':'Create or sign in to MoonPay'}<ArrowUpRight className="h-4 w-4" aria-hidden="true"/><span className="sr-only">(opens in a new tab)</span></a></li>
        <li className="rounded-xl border border-slate-200 p-4"><div className="flex items-center gap-2 font-semibold"><ClipboardCheck className="h-5 w-5 text-indigo-700" aria-hidden="true"/><span>2. Complete merchant verification</span></div><p className="mt-2 text-sm leading-6 text-slate-600">Complete the business verification and agreements requested in MoonPay. Open Settings → Wallets → Add payout wallet, choose your business’s Solana receiving address and follow MoonPay's instructions to enable card acceptance.</p><p className="mt-3 text-sm font-medium text-slate-700">MoonPay determines eligibility, fees and approval for your account. Creating an account alone does not activate card processing.</p></li>
      </ol>
      <div className="rounded-xl border border-slate-200 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h4 className="font-semibold">3. Request your openTILL connection</h4>{onboarding&&<span className={`rounded-full px-3 py-1 text-xs font-semibold ${needsReverification||onboarding.status==='changes_requested'?'bg-amber-100 text-amber-950':onboarding.status==='linked'?'bg-emerald-100 text-emerald-900':'bg-blue-100 text-blue-950'}`}>{needsReverification?'Connection needs re-verification':statuses[onboarding.status]||'Setup pending'}</span>}</div>
        <p className="mt-2 text-sm leading-6 text-slate-600">Find your Merchant ID under Settings → Merchant Profile in MoonPay Commerce. Enter it with your public Solana payout address. Existing accounts may need MoonPay to link them to openTILL. Never submit API keys here.</p>
        {error&&<p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice&&<p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
        {onboarding?.review_note&&<div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><p className="font-semibold">Message from openTILL</p><p className="mt-1 whitespace-pre-wrap break-words">{onboarding.review_note}</p></div>}
        {busy==='load'?<p role="status" className="mt-4 flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true"/>Loading your setup…</p>:canSubmit?<form onSubmit={submit} className="mt-4 space-y-4">
          <div className="space-y-2"><Label htmlFor="commerce-request-company">Your MoonPay Merchant ID</Label><Input id="commerce-request-company" autoComplete="off" required maxLength={24} pattern="[a-f0-9]{24}" placeholder="24-character Merchant ID" value={form.company_id} disabled={!!busy} onChange={event=>setForm({...form,company_id:event.target.value})}/><p className="text-xs text-slate-600">Find this in your MoonPay Commerce merchant profile. This is also called the Company ID.</p></div>
          <div className="space-y-2"><Label htmlFor="commerce-request-wallet">Your business Solana receiving address</Label><Input id="commerce-request-wallet" autoComplete="off" required minLength={32} maxLength={44} placeholder="Public wallet address for USDC settlement" value={form.settlement_wallet} disabled={!!busy} onChange={event=>setForm({...form,settlement_wallet:event.target.value})}/><p className="text-xs text-slate-600">Use the wallet configured in your MoonPay account. Never enter a private key or recovery phrase.</p></div>
          <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" required checked={form.controls_account} disabled={!!busy} onChange={event=>setForm({...form,controls_account:event.target.checked})} className="mt-1 h-4 w-4 shrink-0"/><span>I manage this business's MoonPay account and confirm that this is its intended USDC receiving wallet.</span></label>
          <Button type="submit" disabled={!!busy||!form.controls_account}>{busy==='submit'?'Sending…':onboarding.status==='draft'?'Request account connection':'Submit updated account details'}</Button>
          {onboarding.status==='linked'&&<p className="text-xs text-slate-600">Changes are reviewed before any existing payment connection is replaced.</p>}
        </form>:result?<div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm"><p>The merchant owner submits their own account details. Super Admin reviews the request in Payments → MoonPay merchant onboarding.</p>{onboarding.company_id&&<dl className="mt-3 space-y-2"><div><dt className="text-slate-500">Requested Merchant ID</dt><dd className="break-all font-mono text-xs">{onboarding.company_id}</dd></div><div><dt className="text-slate-500">Requested receiving wallet</dt><dd className="break-all font-mono text-xs">{onboarding.settlement_wallet}</dd></div></dl>}</div>:null}
        {needsReverification?<p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">This account was reviewed previously, but the current connection no longer matches a verified account and wallet. Ask Super Admin to check and verify the saved connection again. If your account details changed, submit an updated request above.</p>:onboarding?.status==='linked'&&<p className="mt-4 flex items-start gap-2 text-sm text-emerald-900"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>Account connection reviewed. Card approval and the checkout activation settings below still determine whether payments are available.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3"><Button type="button" variant="outline" disabled={!!busy} onClick={refresh}>{busy==='refresh'?'Refreshing…':'Refresh onboarding status'}</Button><p className="text-xs text-slate-600">Account details are saved for review; no API keys are collected in this form.</p></div>
      </div>
    </div>
  </section>;
}
