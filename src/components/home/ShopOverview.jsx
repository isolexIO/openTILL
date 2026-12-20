import { useState } from 'react';
import {
  ArrowRight, ArrowUpRight, Check, Coffee, CreditCard, Heart, Package,
  Pizza, Play, ReceiptText, ShoppingBag, Store,
} from 'lucide-react';
import { demoMoney, demoTotals } from '@/components/demo/posDemoModel.mjs';

const counter = demoTotals([{ id: 'cappuccino', quantity: 2 }, { id: 'croissant', quantity: 1 }]);
const pickup = demoTotals([{ id: 'cheese-pizza', quantity: 1 }]);
const samples = [
  {
    id: 'counter', label: 'Counter', icon: Store, art: Coffee, time: '8:15 AM',
    title: 'Morning rush', order: counter, note: 'A familiar face.',
    detail: 'Find your regular at checkout and add the sale to their history. They can check their rewards in the Customer Portal.',
  },
  {
    id: 'pickup', label: 'Pickup', icon: ShoppingBag, art: Pizza, time: '12:30 PM',
    title: 'Online pickup', order: pickup, note: 'Skip the double entry.',
    detail: 'A customer orders from your online menu. Accept the order and send the ticket to the kitchen without retyping it.',
  },
  {
    id: 'closeout', label: 'Closeout', icon: ReceiptText, art: ReceiptText, time: '6:00 PM',
    title: 'End of day', note: 'Both sales, accounted for.',
    detail: 'See what came in by channel and payment method. Match the cash in your drawer to the cash sales before you close.',
  },
];

function SampleOrder() {
  const [sample, setSample] = useState(samples[0]);
  const { art: Artwork, order } = sample;

  return (
    <div className="mx-auto w-full max-w-md">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold">A day at the Demo Café</h3>
        <span className="text-sm text-cyan-200">Sample sales</span>
      </div>
      <div className="mb-4 flex gap-1 rounded-2xl border border-white/15 bg-slate-950/60 p-1" role="group" aria-label="Choose a moment in the café’s day">
        {samples.map(item => {
          const Icon = item.icon;
          const selected = item === sample;
          return <button type="button" key={item.id} aria-pressed={selected} onClick={() => setSample(item)}
            className={'flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 sm:flex-row sm:gap-2 ' +
              (selected ? 'bg-cyan-300 text-slate-950' : 'text-slate-200 hover:bg-white/10')}>
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{item.label}
          </button>;
        })}
      </div>
      <div aria-live="polite" aria-atomic="true" className="overflow-hidden rounded-2xl bg-white text-slate-950 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-5 sm:px-7">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-lime-200">
            <Artwork className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="mb-0.5 text-xs font-bold uppercase tracking-widest text-slate-600">{sample.time}</p>
            <h4 className="text-xl font-bold">{sample.title}</h4>
          </div>
        </div>
        <div className="px-5 py-5 tabular-nums sm:px-7">
          {order ? <>
            <ul className="min-h-16 space-y-2">
              {order.items.map(item => (
                <li key={item.id} className="flex justify-between gap-3">
                  <span><span className="mr-2 font-mono text-slate-500">{item.quantity}×</span>{item.name}</span>
                  <span>{demoMoney(item.lineCents)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex justify-between text-sm text-slate-600"><span>Sample tax</span>{demoMoney(order.taxCents)}</div>
          </> : <>
            <ul className="min-h-16 space-y-2">
              <li className="flex justify-between gap-3"><span>Counter · Cash</span><span>{demoMoney(counter.totalCents)}</span></li>
              <li className="flex justify-between gap-3"><span>Online pickup · Card</span><span>{demoMoney(pickup.totalCents)}</span></li>
            </ul>
            <div className="mt-2 flex justify-between text-sm text-slate-600"><span>Tax included</span><span>{demoMoney(counter.taxCents + pickup.taxCents)}</span></div>
          </>}
          <div className="mt-4 flex items-center justify-between gap-2 border-t-2 border-dashed border-slate-200 pt-4 text-xl font-extrabold sm:text-2xl">
            <span>{order ? 'Total' : 'Collected'}</span>
            <span>{demoMoney(order ? order.totalCents : counter.totalCents + pickup.totalCents)}</span>
          </div>
        </div>
        <div className="flex min-h-32 gap-3 bg-cyan-50 px-5 py-5 text-sm leading-6 text-cyan-950 sm:px-7">
          <Check className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
          <p><strong>{sample.note}</strong> {sample.detail}</p>
        </div>
      </div>
    </div>
  );
}

const benefits = [
  [Package, 'Know what’s selling.', 'Spot bestsellers, check stock before you reorder and track staff hours in the same place.'],
  [Heart, 'Give regulars a reason to return.', 'Reward repeat visits and share a menu QR code so customers can order ahead.'],
  [CreditCard, 'Choose how you get paid.', 'Take cash, connect a compatible card reader or let customers scan a Solana Pay QR code.'],
];

function Participation({ signupUrl }) {
  // Reuse the same four-role artwork as the signup page.
  const paths = [
    {
      label: 'Merchants', href: signupUrl, left: '-100%', top: '-100%',
      copy: 'Open your free POS, take orders in store and online, and see every sale in one place.',
    },
    {
      label: 'Customers', href: '/CustomerPortal', left: '0', top: '-100%',
      copy: 'See purchases and loyalty rewards in the Customer Portal. Check DUC in your SMPF wallet.',
    },
    {
      label: 'Ambassadors', href: '/DealerLanding', left: '-100%', top: '0',
      copy: 'Help shops get started and earn USDC on eligible Chip subscriptions and card processing.',
    },
    {
      label: 'Builders', href: '/Builders', left: '0', top: '0',
      copy: 'Turn a merchant’s idea into a Chip, submit it for review and earn DUC from eligible sales.',
    },
    {
      label: 'Flock operators', href: '/Flock', image: '/flock-flight.webp',
      copy: 'Host public menus by invitation and qualify for DUC rewards based on verified service.',
    },
  ];

  return (
    <div className="bg-slate-50 text-slate-950 dark:bg-slate-900 dark:text-white">
      <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-12 sm:px-8 sm:py-16 md:grid-cols-2 lg:gap-16">
        <div>
          <p className="mb-4 text-xs font-bold uppercase tracking-[0.18em] text-teal-800 dark:text-cyan-300">The openTILL community</p>
          <h3 className="text-balance text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">What if your next POS feature started with you?</h3>
          <p className="mt-4 text-base leading-7 text-slate-700 dark:text-slate-200">
            Imagine a bakery that needs to track cake flavors, inscriptions and pickup dates. A builder could turn that checklist into a <strong>Chip</strong>, an app for openTILL. Once it’s approved and published, other bakeries can use it too.
          </p>
          <a className="mt-3 inline-flex min-h-11 items-center gap-2 font-bold text-blue-800 underline underline-offset-4 hover:text-blue-600 dark:text-cyan-300" href="/Marketplace">
            Explore Chips in the Marketplace <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </a>
          <div className="mt-5 flex items-start gap-4 border-t border-slate-200 pt-6 dark:border-white/15">
            <img src="/duc-token.png" width="64" height="64" loading="lazy" decoding="async" alt="" className="h-12 w-12 shrink-0 sm:h-16 sm:w-16" />
            <div>
              <h4 className="text-lg font-bold">Where $DUC fits in</h4>
              <p className="mt-1 text-sm leading-6 text-slate-700 dark:text-slate-200">
                You decide which extras are worth adding. Use Digital Utility Credit (DUC), openTILL’s Solana token, for paid Chips, support plans and ads. You can also earn DUC for verified solutions in the <a href="/Community" className="font-semibold underline underline-offset-2">support forum</a>.
              </p>
              <a href="https://cmd.opentill.io/" className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-bold text-blue-800 hover:underline dark:text-cyan-300">Read the SMPF whitepaper <ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0" /></a>
            </div>
          </div>
        </div>
        <div>
          <h4 className="text-xl font-bold">Find your place in openTILL</h4>
          <ul className="mt-2 divide-y divide-slate-200 dark:divide-white/15">
            {paths.map(path => <li key={path.label}>
              <a href={path.href} className="group flex items-center gap-3 rounded-xl py-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-500 lg:gap-5">
                <span aria-hidden="true" className="relative h-14 w-14 shrink-0 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 lg:h-[72px] lg:w-[72px]">
                  {path.image
                    ? <img src={path.image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-[76%_center]" />
                    : <img src="/roles/ecosystem-people.png" alt="" loading="lazy" decoding="async" width="1254" height="1254" className="absolute h-[200%] w-[200%] max-w-none" style={{ left: path.left, top: path.top }} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold group-hover:underline group-hover:underline-offset-4">{path.label}</span>
                  <span className="mt-0.5 block text-sm leading-6 text-slate-700 dark:text-slate-300">{path.copy}</span>
                </span>
                <ArrowUpRight className="h-5 w-5 shrink-0 text-teal-700 dark:text-cyan-300" aria-hidden="true" />
              </a>
            </li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function ShopOverview({ signupUrl }) {
  return (
    <section id="why-opentill" aria-labelledby="shop-overview-title" className="scroll-mt-40 bg-[#08152b] text-white">
      <div className="bg-[radial-gradient(ellipse_at_81%_55%,#164565_0%,transparent_55%)]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-14 sm:px-8 sm:py-20 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
          <div>
            <p className="mb-5 flex items-center gap-3 text-xs font-bold uppercase tracking-[0.2em] text-cyan-300"><span className="h-0.5 w-8 bg-cyan-300" /> Why openTILL</p>
            <h2 id="shop-overview-title" className="text-[clamp(1.5rem,8.25vw,3rem)] font-extrabold leading-[1.08] tracking-tight lg:text-[clamp(2.5rem,4.08vw,3rem)]">
              Run your whole shop.<br /><span className="text-lime-300">Start with a free POS.</span>
            </h2>
            <p className="mt-5 text-lg leading-8 text-slate-200">
              Your pickup orders land at the same register you use for walk-ins. At close, one report brings together counter sales, online orders and paid invoices.
            </p>
            <a href="/Marketplace?filter=included" className="mt-2 inline-flex min-h-11 items-center gap-2 font-semibold text-cyan-200 underline underline-offset-4 hover:text-white">
              See all 14 tools included for $0 a month <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
            </a>
            <ul className="mt-4 space-y-4">
              {benefits.map(([Icon, title, copy]) => <li key={title} className="flex gap-3">
                <Icon aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-cyan-300" />
                <p className="leading-6 text-slate-200"><strong className="text-white">{title}</strong> {copy}</p>
              </li>)}
            </ul>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2">
              <a href={signupUrl} className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-lime-300 px-5 py-3 font-bold text-slate-950 hover:bg-lime-200 focus-visible:outline focus-visible:outline-offset-4 focus-visible:outline-lime-300">
                Start with the free POS <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </a>
              <a href="/posdemo" className="inline-flex min-h-11 items-center gap-2 font-semibold text-cyan-200 hover:text-white hover:underline">
                <Play className="h-4 w-4" aria-hidden="true" /> Try the POS demo
              </a>
            </div>
            <p className="mt-4 text-sm leading-6 text-slate-300">
              Optional Chips, hardware and processing may cost extra. Card payments require provider approval and setup.
            </p>
          </div>
          <SampleOrder />
        </div>
      </div>
      <Participation signupUrl={signupUrl} />
    </section>
  );
}
