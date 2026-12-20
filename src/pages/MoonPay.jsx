import QuickGuide from '@/components/support/QuickGuide';
import JupiterQuote from '@/components/smpf/JupiterQuote';
import {authHref} from '@/lib/canonicalAuth';
import {useEffect, useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {authDestination} from '@/lib/authDestination';
import MoonPayRamps from '@/components/payments/MoonPayRamps';
import {ArrowLeft, ArrowUpRight, Loader2} from 'lucide-react';

export default function MoonPay() {
  const [user, setUser] = useState(null), [loading, setLoading] = useState(true);
  useEffect(() => { let active = true; openTILL.auth.me().then(value => { if (active) setUser(value); }).catch(() => {}).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, []);
  const returning = new URLSearchParams(window.location.search).get('moonpay_return') === '1';
  return <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:py-12">
    <div className="mx-auto max-w-3xl space-y-6">
      <a href={user ? authDestination(user) : '/Home'} className="inline-flex items-center gap-2 text-sm font-semibold text-violet-800"><ArrowLeft className="h-4 w-4"/>{user ? 'Back to dashboard' : 'Back to openTILL'}</a>
      <header className="rounded-3xl bg-slate-950 p-7 text-white sm:p-10">
        <p className="text-xs font-bold uppercase tracking-widest text-teal-300">SMPF wallet · Solana</p>
        <h1 className="mt-3 text-3xl font-black sm:text-4xl">Fund your wallet <QuickGuide topic="moonpay_ramps" /></h1>
        <p className="mt-4 max-w-xl text-base leading-7 text-slate-300">Buy SOL or USDC through Stripe, then check your balance. Available services depend on your region and account.</p>
      </header>
      {returning && <section role="status" className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-sm leading-6 text-blue-950"><h2 className="font-bold">Welcome back from MoonPay</h2><p className="mt-1">Check your transaction in MoonPay and refresh your wallet. This return does not confirm a completed purchase, sale or openTILL payment.</p><div className="mt-3 flex flex-wrap gap-4"><a href="/SMPFWallet" className="font-semibold underline">Open SMPF wallet</a><a href={authHref('/CustomerPortal')} className="font-semibold underline">Open customer wallet</a></div></section>}
      {loading ? <p role="status" className="flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin"/>Loading your account…</p> : user?.is_impersonating || user?.demo_session ? <p className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">Exit preview or demo mode and sign in to your own account to fund your wallet.</p> : user ? <><MoonPayRamps/><JupiterQuote/></> : <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"><h2 className="text-xl font-bold">Use your own wallet</h2><p className="text-sm leading-6 text-slate-600">Sign in to connect your verified Solana wallet. If you use a customer PIN, open My wallet in the Customer Portal to fund your wallet.</p><div className="flex flex-wrap gap-3"><a href={authHref('/Login')} className="rounded-xl bg-violet-800 px-5 py-3 font-semibold text-white">Sign in to openTILL</a><a href={authHref('/CustomerPortal')} className="rounded-xl border border-slate-300 px-5 py-3 font-semibold">Customer Portal</a></div></section>}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600"><h2 className="font-bold text-slate-900">Looking for merchant card payments?</h2><p className="mt-1">Set up openTILL PAY for merchant card processing. MoonPay Commerce is a separate option for eligible online merchants seeking USDC settlement.</p><a href="/OpenTILLPayments" className="mt-2 inline-flex items-center gap-1 font-semibold text-violet-800">Merchant payments <ArrowUpRight className="h-4 w-4"/></a></section>
    </div>
  </main>;
}
