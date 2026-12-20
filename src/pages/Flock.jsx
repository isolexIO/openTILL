import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, Bird, Check, ChevronDown, Server, ShieldCheck, Wallet } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';

const operatorLogin = 'https://main.opentill.io/Login?flock=1';
const invite = 'mailto:jason@opentill.io?subject=' + encodeURIComponent('Request an openTILL Flock invitation') +
  '&body=' + encodeURIComponent('I’d like to host a storefront node.\n\nMy invitation email is\nMy hosting region is\nMy planned hosting setup is\n');
const format = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 4 });
const steps = [
  [Server, 'Bring a host', 'Use a computer or VPS you control with Node.js 22 or newer and a reliable internet connection. Your node connects out over HTTPS. No incoming ports are needed.'],
  [ShieldCheck, 'Pass the hosting check', 'Sign in to openTILL and get an enrollment code from your Flock dashboard. openTILL checks that your node returns the correct public storefront data before assigning merchants.'],
  [Wallet, 'Track your DUC', 'Check your home and temporary merchant counts, verified activity and eligible volume. Follow approved rewards through to payment in your verified wallet.']
];

function useFlockSummary() {
  const [summary, setSummary] = useState(undefined);
  useEffect(() => {
    let controller;
    let timer;
    async function refresh() {
      clearTimeout(timer);
      controller?.abort();
      controller = null;
      if (document.hidden) return;
      const request = new AbortController();
      controller = request;
      const timeout = setTimeout(() => request.abort(), 10000);
      try {
        const response = await fetch('/api/public/flock', { credentials:'omit', cache:'no-store', signal:request.signal });
        const data = response.ok ? await response.json() : null;
        if (controller === request) setSummary(data?.success ? data : null);
      } catch {
        if (controller === request) setSummary(null);
      } finally {
        clearTimeout(timeout);
        if (controller === request) timer = setTimeout(refresh, 30000);
      }
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      clearTimeout(timer);
      controller?.abort();
      controller = null;
    };
  }, []);
  return summary;
}

function NodeCount({ summary }) {
  const { online_nodes: online, approved_nodes: total } = summary || {};
  const known = Number.isSafeInteger(online) && Number.isSafeInteger(total) && online >= 0 && total >= online;
  const dot = known && online > 0 ? 'bg-emerald-300' : 'bg-slate-400';
  return <p role="status" aria-atomic="true" data-flock-count=""
    className="inline-flex items-center gap-2 rounded-full border border-cyan-200/30 bg-slate-950/50 px-3 py-1.5 text-sm font-medium text-slate-100 tabular-nums">
    <span aria-hidden="true" className={'h-2 w-2 rounded-full ' + dot} />
    {known ? <span><strong className="text-cyan-200">{format(online)}</strong> {online === 1 ? 'node' : 'nodes'} online · <strong className="text-cyan-200">{format(total)}</strong> approved</span>
      : summary === undefined ? 'Checking nodes…' : 'Node count unavailable'}
  </p>;
}

function RateExample({ terms }) {
  const [volume, setVolume] = useState(25000);
  const current = terms?.rewards_enabled && Number(terms.rate_duc)>0;
  const rate = current ? Number(terms.rate_duc) : 10;
  return <section id="rewards" className="grid gap-8 border-y border-slate-200 py-12 md:grid-cols-2 md:items-center md:gap-14 lg:py-20">
    <div>
      <p className="mb-3 text-sm font-bold uppercase tracking-[0.15em] text-teal-700">Node rewards</p>
      <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">What counts toward a reward?</h2>
      <p className="mt-5 leading-7 text-slate-700">A merchant’s eligible net USD processing counts while your node provides verified service. Flock uses consecutive successful hosting checks up to 75 seconds apart. The rate applies per $1,000, with smaller amounts counted proportionally.</p>
      <p className="mt-4 leading-7 text-slate-700">Only qualifying openTILL PAY, PayPal and MoonPay Commerce payments count. Demo transactions and payments flagged for refunds, reversals or disputes are excluded.</p>
      <p className="mt-4 text-sm leading-6 text-slate-600">Each reward needs manual review and approval. Optional automatic payments require a verified wallet and a funded budget. The daily UTC limit includes DUC transfer fees. Estimates can change and payments are never guaranteed.</p>
    </div>
    <div className="rounded-3xl bg-[#081c38] p-6 text-white shadow-lg sm:p-9">
      <div className="mb-6 flex items-center gap-3"><img src="/duc-token.png" width="44" height="44" alt="" loading="lazy" />
        <div><h3 className="font-bold text-cyan-100">{current?'Current rate':'Illustrative example'}</h3>
        <p className="text-sm text-slate-200">{format(rate)} DUC per $1,000</p></div>
      </div>
      <label htmlFor="flock-volume" className="block text-sm text-slate-200">Eligible net processing</label>
      <div className="mt-1 text-3xl font-bold tabular-nums">${format(volume)}</div>
      <input className="my-3 h-8 w-full cursor-pointer accent-cyan-300" type="range" min="0" max="100000" step="250" id="flock-volume" value={volume}
        aria-valuetext={'$'+format(volume)} onChange={e=>setVolume(Number(e.target.value))}/>
      <div className="border-t border-white/20 pt-5">
        <p className="text-sm text-slate-200">{current?'Estimated reward':'Example reward'}</p>
        <output htmlFor="flock-volume" className="block break-words text-3xl font-bold tabular-nums text-cyan-200 sm:text-4xl">{format(volume*rate/1000)} DUC</output>
      </div>
      <p className="mt-4 text-sm leading-6 text-slate-300">{current?'This example assumes the same rate throughout the hosting period.':terms?'Reward accrual is currently off. This sample rate is for illustration only.':'A live rate is unavailable. This sample rate is for illustration only.'}</p>
    </div>
  </section>;
}

export default function Flock() {
  const {user} = useAuth();
  const summary = useFlockSummary();
  return <main className="bg-white text-slate-950">
    <section className="relative isolate overflow-hidden bg-[#031638] text-white">
      <img src="/flock-flight.webp" alt="The green DUC duck in sunglasses leads a flock over the city at sunset" width="1881" height="836"
        fetchPriority="high" className="relative -z-20 h-auto w-full object-cover object-[74%_center] max-md:aspect-[1.68] md:absolute md:inset-0 md:h-full" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,transparent_16%,#031638_35%)] md:bg-[linear-gradient(90deg,#031638_0%,rgba(3,22,56,.94)_21%,rgba(3,22,56,.78)_47%,rgba(3,22,56,0)_66%)] lg:bg-[linear-gradient(90deg,#031638_0%,rgba(3,22,56,.94)_21%,rgba(3,22,56,.73)_37%,rgba(3,22,56,0)_65%)]" />
      <div className="mx-auto max-w-7xl px-6 pb-12 max-md:-mt-4 md:flex md:min-h-[clamp(500px,44vw,710px)] md:items-center md:py-12 lg:px-10">
        <div className="md:w-[49%]">
          <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="flex items-center gap-2 text-lg font-semibold tracking-wide text-cyan-200"><Bird aria-hidden="true" />openTILL Flock</p>
            <NodeCount summary={summary} />
          </div>
          <h1 className="text-[clamp(2.6rem,5.35vw,5.3rem)] font-black leading-[1.02] tracking-[-0.045em]">Birds of a<br/>feather ... <br/><span className="text-cyan-200">right!?</span></h1>
          <p className="mt-5 max-w-md text-lg leading-7 text-slate-100">Host a storefront node for openTILL merchants and earn DUC for verified service as their customers pay.</p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
            <a className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-cyan-200 px-5 py-3 font-bold text-slate-950 hover:bg-white" href={user?.flock_operator ? operatorLogin : '#join'}>
              {user?.flock_operator ? 'Open Flock dashboard' : 'Join the flock'}<ArrowRight className="h-5 w-5" aria-hidden="true" />
            </a>
            {!user?.flock_operator && <a href={operatorLogin} className="inline-flex min-h-12 items-center gap-1 font-semibold text-white hover:text-cyan-200">Sign in to openTILL <ArrowUpRight className="h-4 w-4" aria-hidden="true" /></a>}
            <a href="#rewards" className="inline-flex min-h-12 items-center gap-1 font-semibold text-white hover:text-cyan-200">Explore rewards <ChevronDown className="h-4 w-4" /></a>
          </div>
        </div>
      </div>
    </section>
    <div className="mx-auto max-w-7xl px-6 lg:px-10">
      <section className="py-12 lg:py-20">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">One node, many storefronts</h2>
        <p className="mt-4 max-w-3xl text-lg leading-8 text-slate-700">Your node keeps copies of public shop names and menus. When a shopper opens a menu, openTILL checks your copy against the merchant’s current catalog. If it’s missing or out of date, the main server steps in.</p>
        <ol className="mt-9 grid gap-7 md:grid-cols-3 md:gap-10">{steps.map(([Icon,title,body])=><li className="border-t border-slate-200 pt-6" key={title}>
          <Icon aria-hidden="true" className="mb-4 h-7 w-7 text-teal-700"/><h3 className="text-xl font-bold">{title}</h3><p className="mt-2 leading-7 text-slate-600">{body}</p>
        </li>)}</ol>
        <div className="mt-10 grid gap-6 rounded-2xl bg-slate-50 p-6 md:grid-cols-2 md:gap-10 md:p-8">
          <div>
            <h3 className="text-xl font-bold">One place to sign in</h3>
            <p className="mt-2 leading-7 text-slate-700">Everyone signs up and signs in at <a href="https://main.opentill.io" className="font-semibold text-teal-800 underline underline-offset-4">main.opentill.io</a>. openTILL selects the node that serves your storefront only after you sign in. The main server keeps the home assignment and handles any temporary switch. Operators never receive your wallet signature, login session, staff PINs or payment details.</p>
          </div>
          <div>
            <h3 className="text-xl font-bold">When a host goes offline</h3>
            <p className="mt-2 leading-7 text-slate-700">Flock measures round-trip times from the main server and chooses the least busy standby within 50 ms of the fastest available node. The standby earns rewards for its verified service until the merchant returns home automatically. If no host is available, the main server takes over and no node earns rewards.</p>
          </div>
        </div>
      </section>
      <RateExample terms={summary}/>
      <section id="join" className="grid gap-8 py-12 md:grid-cols-2 md:gap-16 lg:py-20">
        <div><h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Ready to host?</h2>
          <p className="mt-4 leading-7 text-slate-700">Email us your hosting region, the computer you’ll run and the address where you’d like your invitation. Use your existing openTILL email if you have an account. You can also start with a new address.</p>
          <div className="mt-6 flex flex-wrap items-center gap-5"><a href={invite} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-slate-950 px-5 font-semibold text-white hover:bg-teal-800">Request an invitation <ArrowUpRight className="h-5 w-5"/></a>
            <a href="/UserGuide" className="font-semibold text-teal-800 underline underline-offset-4">Read the User Guide</a></div>
          <p className="mt-4 text-sm leading-6 text-slate-600">Already have a wallet linked to the invited account? <a href={operatorLogin} className="font-semibold text-teal-800 underline underline-offset-4">Sign in to openTILL</a> to open your Flock dashboard.</p>
          <p className="mt-3 text-sm leading-6 text-slate-600">New to openTILL or still need to link a wallet? Open the latest invitation email and connect your wallet within 24 hours. This single-use link activates your access. If it’s missing or expired, request a resend. Keep your link, enrollment code and recovery words private.</p>
        </div>
        <ul className="space-y-5 rounded-2xl bg-slate-50 p-6 md:p-8">
          {['Eligible merchants join healthy nodes with the lightest load. Each node can serve up to 100 merchants.', 'Your dashboard shows aggregate activity. Customer records, payment details and staff PINs stay with openTILL.', 'You cover your own hosting costs. Running a node requires no DUC deposit.'].map(line=><li key={line} className="flex gap-3 leading-7 text-slate-700"><Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-teal-700"/>{line}</li>)}
        </ul>
      </section>
    </div>
  </main>;
}
