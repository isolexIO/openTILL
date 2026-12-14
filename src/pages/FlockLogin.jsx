import { ArrowLeft, Bird, BookOpen } from 'lucide-react';
import WalletLogin from '@/components/auth/WalletLogin';

export default function FlockLogin(){
  return <main className="min-h-screen bg-slate-950 text-white">
    <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-5 md:px-10">
      <a className="flex min-h-11 items-center gap-2 text-lg font-bold text-cyan-200" href="/flock"><Bird aria-hidden="true"/>openTILL Flock</a>
      <a className="flex min-h-11 items-center gap-2 text-sm text-slate-200 hover:text-white" href="/UserGuide"><BookOpen size={17} aria-hidden="true"/>User Guide</a>
    </header>
    <section className="mx-auto grid max-w-6xl gap-7 px-5 pb-12 pt-2 md:grid-cols-2 md:items-center md:gap-12 md:px-10 md:pt-14">
      <div className="min-w-0">
        <img width="1881" height="836" className="mb-5 h-32 w-full rounded-2xl object-cover object-right md:mb-8 md:h-auto" src="/flock-flight.webp" alt="The openTILL duck leading the flock"/>
        <h1 className="text-3xl font-bold tracking-tight md:text-5xl">Node operator portal</h1>
        <p className="mt-3 max-w-lg text-base leading-7 text-slate-200">Use the wallet linked to the email on your operator invitation. You can enroll a node, check its connection and review DUC rewards here.</p>
        <p className="mt-3 text-sm leading-6 text-cyan-100">Your operator session is separate from your main openTILL account. You can stay signed in to both.</p>
      </div>
      <div className="mx-auto w-full min-w-0 max-w-md">
        <WalletLogin operator />
        <p className="mt-5 text-sm leading-6 text-slate-300">Missing the invitation? If your node is assigned, you can sign in here now. You generate the enrollment code inside your dashboard.</p>
        <a href="/Login" className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-cyan-200 hover:underline"><ArrowLeft size={16} aria-hidden="true"/>Regular openTILL sign-in</a>
      </div>
    </section>
  </main>;
}
