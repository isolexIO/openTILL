import { ArrowUpRight } from 'lucide-react';
import CommunityLinks from '@/components/shared/CommunityLinks';

const communityRoles = [
  { name: 'Builders', left: '0', top: '0' },
  { name: 'Ambassadors', left: '-100%', top: '0' },
  { name: 'Customers', left: '0', top: '-100%' },
  { name: 'Merchants', left: '-100%', top: '-100%' },
];

export function SignupCommunity({ className = '' }) {
  return <section aria-label="Join the openTILL community" className={className}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-white">Find your people.</h2>
      <a href="/Community" className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-cyan-300 hover:text-cyan-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">
        Explore the community <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </a>
    </div>
    <CommunityLinks className="!justify-start [&_a]:min-h-10 [&_a]:border-slate-600 [&_a]:bg-slate-800 [&_a]:text-slate-100 [&_a:hover]:border-cyan-300 [&_a:hover]:bg-slate-700 [&_a:hover]:text-white [&_a:focus-visible]:outline [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-cyan-300" />
  </section>;
}

export default function SignupWelcome() {
  return <section aria-labelledby="signup-welcome-title" className="border-b border-white/10 px-4 py-7 sm:px-6 sm:py-10 lg:px-8">
    <div className="mx-auto max-w-5xl text-center">
      <p className="flex items-center justify-center gap-2 text-[10px] font-bold uppercase tracking-[.2em] text-cyan-300 sm:text-xs">
        <span className="h-2 w-2 rounded-full bg-lime-300" aria-hidden="true" /> One community. Every role.
      </p>
      <h2 id="signup-welcome-title" className="mx-auto mt-4 max-w-4xl text-3xl font-black leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
        Great things start <span className="text-lime-300">together.</span>
      </h2>
      <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
        Run your business. Build what’s next. Connect your community. Discover your place in openTILL.
      </p>

      <div className="relative mx-auto mt-5 max-w-[880px] sm:mt-7" aria-label="Builders, ambassadors, customers, and merchants connected by DUC">
        <div aria-hidden="true" className="absolute inset-x-8 top-1/2 border-t border-cyan-300/20 sm:inset-x-16" />
        <div className="relative grid grid-cols-[1fr_1fr_.7fr_1fr_1fr] items-center gap-2 sm:gap-6">
          {communityRoles.map((role, index) => <div key={role.name} className="min-w-0 text-center" style={{ gridColumn: index < 2 ? index + 1 : index + 2, gridRow: 1 }}>
            <div className="relative aspect-square overflow-hidden">
              <img src="/roles/ecosystem-people.png" alt="" width="1254" height="1254" className="absolute h-[200%] w-[200%] max-w-none" style={{ left: role.left, top: role.top }} />
            </div>
            <span className="relative hidden rounded-full border border-white/15 bg-[#101b31] px-3 py-1 text-xs font-semibold text-slate-200 sm:inline-block">{role.name}</span>
          </div>)}
          <div aria-hidden="true" className="col-start-3 row-start-1 mx-auto flex aspect-square w-full max-w-24 items-center justify-center rounded-full border border-cyan-300/25 bg-[#080f20] p-1 sm:p-2">
            <img src="/duc-token.png" alt="" className="h-full w-full object-contain" />
          </div>
        </div>
      </div>
    </div>
  </section>;
}
