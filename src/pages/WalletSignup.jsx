import QuickGuide from '@/components/support/QuickGuide';
import {signupReferral,clearReferral,referralHomeUrl,removeSignupReferral,isReferralSignupError} from '@/lib/referralEntry';
import {walletEntryTarget} from '@/lib/canonicalAuth';
import MainAuthRedirect from '@/components/auth/MainAuthRedirect';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useWallet } from '@solana/wallet-adapter-react';
import SolanaWalletOptions from '@/components/auth/SolanaWalletOptions';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import RoleTermsConsent from '@/components/auth/RoleTermsConsent';
import { useSignupTerms } from '@/lib/useSignupTerms';
import { openTILL } from '@/api/openTILLClient';
import { authDestination } from '@/lib/authDestination';
import { authenticatePhantomPopup } from '@/lib/browserWalletLogin';
import { signupWithSelectedWallet } from '@/lib/walletSignupFlow';
import SignupReferralBanner from '@/components/onboarding/SignupReferralBanner';
import SignupLocation from '@/components/onboarding/SignupLocation';
import SignupWelcome, { SignupCommunity } from '@/components/onboarding/SignupWelcome';
import { ArrowLeft, ArrowUpRight, Code2, ShoppingBag, Store, Users, Wallet } from 'lucide-react';
const labels = { builder: 'Builder', ambassador: 'Ambassador', merchant_owner: 'Merchant', customer: 'Customer' };
const roleChoices = [
  { role: 'merchant_owner', icon: Store, detail: 'Run your business' },
  { role: 'customer', icon: ShoppingBag, detail: 'Shop and connect' },
  { role: 'ambassador', icon: Users, detail: 'Grow your network' },
  { role: 'builder', icon: Code2, detail: 'Create and contribute' },
];
function Form({ defaultRole }) {
  const initial = defaultRole || new URLSearchParams(window.location.search).get('role') || 'customer';
  const [form, setForm] = useState({...signupReferral(), role: labels[initial] ? initial : 'customer', name: '', email: '', company: '' });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [accountConflict,setAccountConflict]=useState(false);
  const [referralConflict,setReferralConflict]=useState(false);
  const terms = useSignupTerms(form.role);
  const { publicKey, connected, signMessage, wallet } = useWallet();
  const current = useRef(null); current.current = connected ? publicKey?.toBase58() : null;
  const currentWallet=useRef(null);currentWallet.current=wallet?.adapter.name;
  const inFlight = useRef(false);
  const validForm = form.role==='merchant_owner' || Boolean(form.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email) && (form.role === 'customer' || form.company.trim()));
  const done = user => {clearReferral();window.location.replace(user.role==='merchant_owner'?'/MerchantSetup':authDestination(user));};
  const showSignupError = e => {
    const referral=isReferralSignupError(e);
    setError(e.message);setReferralConflict(referral);setAccountConflict(e.status===409&&!referral);
  };
  const continueWithoutReferral = () => {
    if(busy)return;
    setForm(currentForm=>removeSignupReferral(currentForm));setError('');setReferralConflict(false);setAccountConflict(false);
  };
  async function signupPhantom() {
    if(inFlight.current||busy||!validForm||!terms.ready)return;
    inFlight.current=true;setBusy(true);setError('');setAccountConflict(false);setReferralConflict(false);
    try{
      if(!window.phantom?.solana&&!window.solana?.isPhantom&&/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)){
        window.location.assign('https://phantom.app/ul/browse/'+encodeURIComponent(location.href)+'?ref='+encodeURIComponent(location.origin));return;
      }
      const result=await authenticatePhantomPopup({createChallenge:openTILL.auth.createWalletChallenge,verifyChallenge:openTILL.auth.verifyWalletChallenge,purpose:'signup',registration:form.role==='merchant_owner'?{...form,wallet_first:true}:form,termsAcceptance:terms.acceptance});done(result.user);
    }catch(e){showSignupError(e);}finally{inFlight.current=false;setBusy(false);}
  }
  async function signup(e) {
    e.preventDefault(); if (inFlight.current || busy) return;
    if (!terms.ready) { setError('Review and accept the current terms before signing.'); return; }
    inFlight.current = true; setBusy(true); setError(''); setAccountConflict(false); setReferralConflict(false); const address = current.current;
    try {
      const walletName=wallet?.adapter.name;
      const data = await signupWithSelectedWallet({walletName,address,signMessage,registration:form.role==='merchant_owner'?{...form,wallet_first:true}:form,termsAcceptance:terms.acceptance,isCurrent:()=>current.current===address&&currentWallet.current===walletName,
        authenticateWallet:openTILL.auth.authenticateWallet,
        authenticatePhantom:options=>authenticatePhantomPopup({...options,createChallenge:openTILL.auth.createWalletChallenge,verifyChallenge:openTILL.auth.verifyWalletChallenge})});
      done(data.user);
    } catch (e) { showSignupError(e); } finally { inFlight.current = false; setBusy(false); }
  }
  const field = (key, label, type = 'text') => <label className="block space-y-2"><span className="text-sm font-medium text-slate-200">{label}</span><input type={type} required autoComplete={key === 'email' ? 'email' : key === 'name' ? 'name' : 'organization'} maxLength={key === 'email' ? 254 : 160} className="min-h-12 w-full rounded-xl border border-slate-600 bg-[#080f20] px-4 py-3 text-base text-white outline-none transition-colors focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/25 disabled:opacity-60" value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} disabled={busy}/></label>;
  return <main className="relative isolate min-h-screen overflow-hidden bg-[#080f20] text-white">
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10" style={{ backgroundImage: 'radial-gradient(ellipse at 0% 0%, rgba(34,211,238,.08), transparent 50%), radial-gradient(ellipse at 100% 80%, rgba(163,230,53,.04), transparent 45%)' }} />
    <header className="border-b border-white/10">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <a href={referralHomeUrl(form)} aria-label="openTILL home" className="flex shrink-0 items-center gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">
          <img src="/duc-token.png" alt="" width="40" height="40" className="h-10 w-10 object-contain" />
          <span className="text-2xl font-bold tracking-tight">openTILL</span>
        </a>
        <Link to="/Login" className="inline-flex min-h-12 touch-manipulation items-center gap-2 rounded-xl border border-slate-600 px-3 py-2 text-sm font-semibold hover:border-cyan-300 hover:text-cyan-200 active:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">Sign in <ArrowUpRight className="h-4 w-4" aria-hidden="true" /></Link>
      </div>
    </header>

    <SignupWelcome />
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10 lg:py-12">
      <div className="min-w-0 space-y-5">
        <SignupReferralBanner dealerId={form.dealer_id} referralCode={form.referral_code}/>
        <section aria-labelledby="signup-title" className="rounded-3xl border border-white/15 bg-[#101b31] p-5 shadow-xl shadow-black/15 sm:p-8">
          <p className="mb-3 text-xs font-bold uppercase tracking-[.18em] text-cyan-300">Make yourself at home</p>
          <h1 id="signup-title" className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl">Create your {labels[form.role]} account <QuickGuide topic="signup" /></h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">Choose your role, review the terms, and connect your Solana wallet. Sign a fee-free message to create your account.</p>

          <form onSubmit={signup} className="mt-7 space-y-6">
            <fieldset disabled={busy}>
              <legend className="mb-3 text-sm font-semibold text-slate-100">I’m joining as a…</legend>
              <div className="grid grid-cols-2 gap-3">
                {roleChoices.map(({ role, icon: Icon, detail }) => <label key={role} className="relative cursor-pointer">
                  <input type="radio" name="account-role" value={role} checked={form.role === role} onChange={() => setForm({ ...form, role })} className="peer sr-only" />
                  <span className="flex h-full min-h-24 flex-col gap-2 rounded-xl border border-slate-600 bg-[#080f20] p-3 text-slate-200 transition-colors hover:border-slate-400 peer-checked:border-cyan-300 peer-checked:bg-cyan-300/10 peer-checked:text-cyan-200 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cyan-300 peer-disabled:cursor-wait peer-disabled:opacity-60 sm:p-4">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-bold"><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{labels[role]}</span>
                    <span className="text-xs leading-relaxed text-slate-300">{detail}</span>
                  </span>
                </label>)}
              </div>
            </fieldset>

            {form.role === 'merchant_owner' ? <div className="rounded-xl border border-cyan-300/20 bg-cyan-300/5 p-4 text-sm leading-relaxed text-slate-200"><p className="font-semibold text-cyan-200">Connect first. Set up at your pace.</p><p className="mt-1">Accept the merchant agreement and connect your wallet. Your setup wizard will guide you through business details and payments after you sign in.</p></div> : <div className="space-y-4">{field('name', 'Your name')}{field('email', 'Contact email', 'email')}{form.role !== 'customer' && field('company', form.role === 'builder' ? 'Company or project name' : 'Business name')}<p className="text-xs leading-relaxed text-slate-300">Email is for notifications and invitations. Your wallet is your login.</p></div>}

            <SignupLocation
              value={form.signup_location}
              onChange={place => setForm(current => ({ ...current, signup_location: place || undefined }))}
              disabled={busy}
            />
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-100">Review your agreement</h2>
              <RoleTermsConsent state={terms} disabled={busy}/>
              <p className="text-xs leading-relaxed text-slate-300">Your wallet will show a short confirmation with a unique reference to this agreement. Signing is free.</p>
            </div>

            <div className="space-y-4 border-t border-white/10 pt-6">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Wallet className="h-4 w-4 text-cyan-300" aria-hidden="true" /> Connect your wallet</h2>
              <p className="text-sm leading-relaxed text-slate-300"><span className="font-semibold text-lime-300">Jupiter Mobile is recommended.</span> Solflare and supported Solana mobile wallets also work.</p>
              <div className="[&_.text-slate-500]:text-slate-300 [&_.text-red-600]:text-red-300 [&_button:focus-visible]:outline [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-cyan-300"><SolanaWalletOptions disabled={busy}/></div>
              {connected && <p role="status" className="break-words rounded-xl border border-lime-300/20 bg-lime-300/5 px-4 py-3 text-sm text-lime-200">Selected: {wallet?.adapter.name} · {publicKey?.toBase58().slice(0,4)}…{publicKey?.toBase58().slice(-4)}</p>}
              <button type="submit" disabled={busy || !validForm || !terms.ready || !publicKey || !signMessage} className="min-h-12 w-full rounded-xl bg-lime-300 px-4 py-3.5 text-base font-bold text-slate-950 transition-colors hover:bg-lime-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lime-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300">{busy ? 'Approve in your wallet…' : connected ? `Create account with ${wallet?.adapter.name}` : 'Connect a wallet to continue'}</button>
            </div>
            {error && <p role="alert" className="break-words rounded-xl border border-red-400/40 bg-red-950/30 p-4 text-sm text-red-200">{error}</p>}
            {referralConflict && <div className="rounded-xl border border-amber-300/30 bg-amber-300/5 p-4 text-sm text-amber-100"><p>Your referral has not been changed. You can contact your referring ambassador, or choose to create an independent account. Continuing without the referral removes it and requires a new signup signature.</p><button type="button" disabled={busy} onClick={continueWithoutReferral} className="mt-3 min-h-11 rounded-lg border border-amber-300 px-4 py-2 font-semibold hover:bg-amber-300/10 disabled:opacity-50">Continue without this referral</button></div>}
            {accountConflict && <a href="/Login" className="block rounded-xl border border-cyan-300 px-4 py-3 text-center font-semibold text-cyan-200 hover:bg-cyan-300/10">Sign in to my existing account</a>}
          </form>
          <div className="mt-6 space-y-3 border-t border-white/10 pt-6 text-sm leading-relaxed text-slate-300">
            <p>Already registered? <a href="/Login" className="font-semibold text-cyan-300 underline underline-offset-4 hover:text-cyan-200">Sign in with your wallet</a></p>
            <p className="text-xs">Staff: use the QR invitation from your business to activate your wallet.</p>
          </div>
        </section>
        <SignupCommunity className="rounded-2xl border border-white/10 bg-[#101b31] p-5 sm:p-8" />
        <a href={referralHomeUrl(form)} className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm text-slate-300 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to openTILL</a>
      </div>
    </div>
  </main>;
}
export default function WalletSignup(props) {
  const target = walletEntryTarget('signup');
  return target ? <MainAuthRedirect target={target} /> : <SolanaWalletProvider><Form {...props}/></SolanaWalletProvider>;
}
