import WalletLogin from '@/components/auth/WalletLogin';
import { useEffect } from 'react';

export default function Login(){
 const fromNode = /^(?:[2-9]|1\d|20)$/.test(new URLSearchParams(window.location.search).get('flock_entry') || '');
 useEffect(() => { window.scrollTo(0, 0); }, []);
 return <main className="min-h-[70vh] bg-slate-950 px-4 py-10 sm:py-16">
  <div className="mx-auto max-w-sm space-y-6">
   {fromNode && <p className="rounded-xl border border-cyan-400/30 bg-cyan-950/50 p-4 text-sm text-cyan-50">Sign in or create your account here on main.opentill.io. Your store’s Flock assignment stays in place.</p>}
   <WalletLogin/>
   <p className="text-center text-sm text-slate-300">New to openTILL? <a className="font-medium text-emerald-300 underline underline-offset-4" href="/Signup">Create an account</a></p>
   <div className="flex flex-wrap justify-center gap-x-5 text-sm font-semibold text-emerald-300">
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/CustomerPortal">Customer PIN sign-in</a>
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/posdemo">Try the POS demo</a>
    <a className="inline-flex min-h-12 items-center text-cyan-200 underline underline-offset-4" href="https://main.opentill.io/FlockLogin">Flock operator sign-in</a>
   </div>
  </div>
 </main>;
}
