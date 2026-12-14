import WalletLogin from '@/components/auth/WalletLogin';
import { useEffect } from 'react';

export default function Login(){
 const query = new URLSearchParams(window.location.search);
 const fromNode = /^(?:[2-9]|1\d|20)$/.test(query.get('flock_entry') || '');
 const flock = query.get('flock') === '1';
 const activating = flock && Boolean(new URLSearchParams(window.location.hash.slice(1)).get('invite'));
 useEffect(() => { window.scrollTo(0, 0); }, []);
 return <main className="min-h-[70vh] bg-slate-950 px-4 py-10 sm:py-16">
  <div className="mx-auto max-w-sm space-y-6">
   {flock ? <section className="space-y-2 rounded-xl border border-cyan-400/30 bg-cyan-950/50 p-4 text-sm leading-6 text-cyan-50">
    <h1 className="text-lg font-semibold text-cyan-200">{activating ? 'Activate Flock access' : 'Open your Flock dashboard'}</h1>
    {activating ? <p>If you’re new to openTILL, this creates your customer account with Flock access. Review the terms and connect the wallet you’ll use to sign in. Your private setup link works once and expires 24 hours after the invitation.</p> : <>
     <p>Sign in with the wallet linked to your invited openTILL account.</p>
     <p>New to openTILL or need to link a wallet? Open your latest invitation email and use the single-use setup link within 24 hours.</p>
    </>}
   </section> : fromNode && <p className="rounded-xl border border-cyan-400/30 bg-cyan-950/50 p-4 text-sm text-cyan-50">Sign in or create your account here on main.opentill.io. Your store’s Flock assignment stays in place.</p>}
   <WalletLogin/>
   {flock ? <div className="flex flex-wrap justify-center gap-x-5 text-sm font-semibold text-cyan-200">
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/Flock#join">Request an invitation</a>
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/Login">Back to sign-in</a>
   </div> : <>
   <p className="text-center text-sm text-slate-300">New to openTILL? <a className="font-medium text-emerald-300 underline underline-offset-4" href="/Signup">Create an account</a></p>
   <div className="flex flex-wrap justify-center gap-x-5 text-sm font-semibold text-emerald-300">
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/CustomerPortal">Customer PIN sign-in</a>
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/posdemo">Try the POS demo</a>
    <a className="inline-flex min-h-12 items-center text-cyan-200 underline underline-offset-4" href="https://main.opentill.io/Login?flock=1">Open Flock dashboard</a>
   </div>
   </>}
  </div>
 </main>;
}
