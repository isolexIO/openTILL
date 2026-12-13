import { useState } from 'react';
import { ArrowRight, Check, Coffee, Pizza, ShoppingBag, Store } from 'lucide-react';
import { demoMoney, demoTotals } from '@/components/demo/posDemoModel.mjs';

const counter = demoTotals([{ id: 'cappuccino', quantity: 2 }, { id: 'croissant', quantity: 1 }]);
const pickup = demoTotals([{ id: 'cheese-pizza', quantity: 1 }]);

function SampleOrder() {
  const [online, setOnline] = useState(false);
  const order = online ? pickup : counter;
  const Artwork = online ? Pizza : Coffee;
  const choice = selected => `flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${selected ? 'bg-cyan-300 text-slate-950' : 'text-slate-200 hover:bg-white/10'}`;

  return (
    <div className="relative mx-auto w-full max-w-md">
      <div className="mb-4 flex gap-1 rounded-2xl border border-white/15 bg-slate-950/60 p-1" role="group" aria-label="Choose a sample sale">
        <button type="button" className={choice(!online)} aria-pressed={!online} onClick={() => setOnline(false)}>
          <Store aria-hidden="true" className="h-4 w-4 shrink-0" /> At the counter
        </button>
        <button type="button" className={choice(online)} aria-pressed={online} onClick={() => setOnline(true)}>
          <ShoppingBag aria-hidden="true" className="h-4 w-4 shrink-0" /> Online pickup
        </button>
      </div>
      <div aria-live="polite" aria-atomic="true" className="overflow-hidden rounded-2xl bg-white text-slate-950 shadow-2xl">
        <div className="flex items-center gap-4 border-b border-slate-200 px-5 py-5 sm:px-7">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-lime-200">
            <Artwork className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Sample order</p>
            <h3 className="text-xl font-bold">openTILL Demo Café</h3>
          </div>
        </div>
        <div className="px-5 py-5 tabular-nums sm:px-7">
          <ul className="min-h-16 space-y-2">
            {order.items.map(item => (
              <li key={item.id} className="flex justify-between gap-3">
                <span><span className="mr-2 font-mono text-slate-500">{item.quantity}×</span>{item.name}</span>
                <span>{demoMoney(item.lineCents)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-between text-sm text-slate-600"><span>Sample tax</span>{demoMoney(order.taxCents)}</div>
          <div className="mt-4 flex items-center justify-between border-t-2 border-dashed border-slate-200 pt-4 text-2xl font-extrabold"><span>Total</span>{demoMoney(order.totalCents)}</div>
        </div>
        <div className="flex min-h-24 gap-3 bg-cyan-50 px-5 py-5 text-sm leading-6 text-cyan-950 sm:px-7">
          <Check className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
          {online
            ? <p><strong>Ready for the kitchen.</strong> Accept the pickup order at the register and send the ticket to the kitchen without typing it in again.</p>
            : <p><strong>Two coffees, one regular.</strong> Select your customer at checkout. They can see past orders and track $DUC rewards in the Customer Portal.</p>}
        </div>
      </div>
    </div>
  );
}

export default function ShopOverview({ signupUrl }) {
  return (
    <section aria-labelledby="shop-overview-title" className="relative isolate overflow-hidden bg-[#08152b] text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10" style={{background:'radial-gradient(ellipse at 81% 55%, #164565 0%, transparent 55%)'}} />
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-14 sm:px-8 sm:py-20 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
        <div className="mx-auto max-w-xl">
          <p className="mb-5 flex items-center gap-3 text-xs font-bold uppercase tracking-[0.2em] text-cyan-300"><span className="h-0.5 w-8 bg-cyan-300" /> Why openTILL</p>
          <h2 id="shop-overview-title" className="text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-5xl">
            Start with a free POS. <span className="text-lime-300">Build the rest around your shop.</span>
          </h2>
          <p className="mt-6 text-lg leading-8 text-slate-200">Ring up a sale, check what’s left on the shelf and see which customers keep coming back. Your register, inventory, customer records and sales reports are included.</p>
          <p className="mt-4 leading-7 text-slate-300">Start with cash. Add online pickup, a kitchen display or wallet payments when you’re ready. Pick the features you need as Chips in the Marketplace, where independent builders publish new tools for your business.</p>
          <p className="mt-4 leading-7 text-slate-300">An openTILL ambassador can help you get set up. Your regulars can sign in with a wallet to track their $DUC rewards.</p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4">
            <a href={signupUrl} className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-lime-300 px-5 py-3 font-bold text-slate-950 hover:bg-lime-200 focus-visible:outline focus-visible:outline-offset-4 focus-visible:outline-lime-300">Start with the free POS <ArrowRight className="h-5 w-5" aria-hidden="true" /></a>
            <a href="/Marketplace" className="inline-flex min-h-11 items-center gap-2 font-semibold text-cyan-200 underline underline-offset-4 hover:text-white">Explore Chips</a>
          </div>
          <p className="mt-4 text-sm leading-6 text-slate-300">Optional Chips, payment processing and hardware may cost extra.</p>
        </div>
        <SampleOrder />
      </div>
    </section>
  );
}
