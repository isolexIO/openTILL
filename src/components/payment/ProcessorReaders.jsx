import {STRIPE_INTERNET_READERS} from '../../../shared/stripe-merchant-policy.js';
import {readerCatalogName} from '../../../shared/device-shop';
import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription} from '@/components/ui/dialog';
import {signupReferral} from '@/lib/referralEntry';
import {TERMINAL_MSPS, externalDeviceUrl, terminalStatusLabel, terminalInquiryUrl} from '../../../shared/terminal-catalog';

export default function ProcessorReaders({processor,canBuy=false,country}) {
  const [open, setOpen] = useState(false);
  const name = Object.hasOwn(TERMINAL_MSPS, processor) && TERMINAL_MSPS[processor];
  const {data, isLoading, error, refetch} = useQuery({
    queryKey: ['processorReaders', processor],
    enabled: open && !!name,
    queryFn: async () => {
      const result = await openTILL.publicCatalog(readerCatalogName(processor));
      if (!Array.isArray(result.items)) throw Error('Reader list unavailable');
      return result.items.filter(p => p.is_active && p.category === 'card_readers' && p.provider === processor);
    }
  });
  if (!name) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="inline-flex min-h-11 items-center text-sm font-semibold text-indigo-700 underline underline-offset-4 dark:text-indigo-300">
        {processor==='stripe'&&canBuy?'Buy a Stripe reader':name+' reader options'}
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] w-[94vw] max-w-2xl flex-col rounded-xl p-5">
        <DialogTitle className="pe-6">{name} reader options</DialogTitle>
        <DialogDescription>Confirm the exact model, account eligibility and provisioning with {name} before ordering. Check each integration status before taking payments.</DialogDescription>
        {processor==='stripe'&&canBuy&&<p className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-950">Use your Stripe business account{country?' in '+country:''}. Check the exact model, local availability, taxes and shipping in Stripe’s shop. If your Express account has no shop, request a quote below. No order is placed by requesting a quote.</p>}
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Reader models">
          {isLoading && <p role="status">Checking models…</p>}
          {error && <p role="alert">Unable to load models. <button className="underline" onClick={() => refetch()}>Try again</button></p>}
          {data?.length === 0 && <p>Contact {name} for current model availability.</p>}
          {data?.map(p => (
            <article key={p.id} className="rounded-lg border p-4 text-sm leading-6">
              <div className="flex items-center gap-3">
                {p.image_url && <img className="h-16 w-16 shrink-0 rounded bg-white object-contain" loading="lazy" src={p.image_url} alt=""/>}
                <div><h3 className="font-bold">{p.name}</h3><p>{p.integration_path}</p></div>
              </div>
              <p className="mt-2 font-semibold text-amber-800 dark:text-amber-300">{terminalStatusLabel(p)}</p>
              <p>{p.integration_note || p.description}</p>
              <div className="mt-2 flex flex-wrap gap-x-4 font-semibold text-indigo-700 dark:text-indigo-300 [&_a]:underline">
                {processor==='stripe'&&canBuy&&Object.hasOwn(STRIPE_INTERNET_READERS,p.device_type)&&<>
                  <a className="inline-flex min-h-11 items-center rounded-lg bg-indigo-700 px-4 text-white" href="https://dashboard.stripe.com/terminal/shop" target="_blank" rel="noopener noreferrer">Buy from Stripe ↗</a>
                  <a className="inline-flex min-h-11 items-center" href={'/Support?reader='+encodeURIComponent(p.device_type)}>Request a quote for {p.name}</a>
                </>}
                {externalDeviceUrl(p.compatibility_source) && <a href={externalDeviceUrl(p.compatibility_source)} target="_blank" rel="noopener noreferrer">Hardware details</a>}
                {externalDeviceUrl(p.lifecycle_source) && <a href={externalDeviceUrl(p.lifecycle_source)} target="_blank" rel="noopener noreferrer">Support lifecycle</a>}
                <a href={terminalInquiryUrl(p, signupReferral())}>Ask about compatibility</a>
              </div>
            </article>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
