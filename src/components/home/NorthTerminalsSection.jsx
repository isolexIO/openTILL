import {Monitor, ArrowRight} from 'lucide-react';
import {createPageUrl} from '@/utils';

export default function CounterHardware() {
  return (
    <section id="north-terminals" aria-labelledby="counter-title" className="scroll-mt-40 border-b border-slate-200 bg-white text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-5 py-7 sm:flex-nowrap sm:gap-6">
        <Monitor aria-hidden="true" className="hidden h-10 w-10 shrink-0 text-blue-700 dark:text-cyan-200 sm:block"/>
        <div className="flex-1 basis-full">
          <h2 id="counter-title" className="text-xl font-bold">Set up your counter</h2>
          <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">Compare workstations, printers, scanners and accessories. Choose your card reader through your payment processor.</p>
        </div>
        <a href={createPageUrl('DeviceShop')} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-current px-4 font-semibold text-blue-800 hover:bg-blue-50 dark:text-cyan-200 dark:hover:bg-slate-800">
          Device Shop <ArrowRight aria-hidden="true" className="h-4 w-4"/>
        </a>
      </div>
    </section>
  );
}
