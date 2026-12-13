import WalletLogin from '@/components/auth/WalletLogin';
import { useEffect } from 'react';

export default function Login(){
 useEffect(() => { window.scrollTo(0, 0); }, []);
 return <main className="min-h-[70vh] bg-slate-950 px-4 py-10 sm:py-16">
  <div className="mx-auto max-w-sm space-y-6">
   <WalletLogin/>
   <p className="text-center text-sm text-slate-300">New to openTILL? <a className="font-medium text-emerald-300 underline underline-offset-4" href="/Signup">Create an account</a></p>
   <div className="flex flex-wrap justify-center gap-x-5 text-sm font-semibold text-emerald-300">
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/CustomerPortal">Customer PIN sign-in</a>
    <a className="inline-flex min-h-12 items-center underline underline-offset-4" href="/posdemo">Try the POS demo</a>
   </div>
  </div>
 </main>;
}
