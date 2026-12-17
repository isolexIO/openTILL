import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {ArrowUpRight, CreditCard, Cpu, RefreshCw} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {paymentGatewayCards} from '@/lib/paymentGatewayCards';
import DUCPrice from '@/components/shared/DUCPrice';

const STATUS = {
  setup_open: ['Setup available', 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200'],
  available: ['Available', 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'],
  coming_soon: ['Coming soon', 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'],
  setup_required: ['Setup required', 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'],
  sold_out: ['Sold out', 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'],
  ended: ['Offer ended', 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'],
  not_listed: ['Not listed yet', 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'],
  unknown: ['Status unavailable', 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'],
};
const polling = {staleTime: 15000, refetchInterval: 30000, refetchOnWindowFocus: true, retry: 1};

export default function PaymentGatewayChips() {
  const catalog = useQuery({
    queryKey: ['home-payment-chips'], ...polling,
    queryFn: async () => {
      const data = await openTILL.publicCatalog('chips');
      if (!Array.isArray(data?.items)) throw Error('Chip catalog unavailable');
      return data.items;
    },
  });
  const gateway = useQuery({queryKey: ['public-payment-gateways'], queryFn: openTILL.publicPaymentGateways, ...polling});
  const rows = paymentGatewayCards({
    chips: catalog.data, catalogAvailable: catalog.isSuccess && !catalog.isError,
    gatewayStatus: gateway.isError ? null : gateway.data,
  });
  const loading = catalog.isPending || gateway.isPending;
  const failed = catalog.isError || gateway.isError;
  const ebt = gateway.isError ? 'unknown' : gateway.data?.ebt?.status || 'unknown';

  return <div className="mb-12" aria-labelledby="payment-chips-title">
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
      <div>
        <p className="text-sm font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300 mb-2">Build your checkout</p>
        <h3 id="payment-chips-title" className="text-2xl sm:text-3xl font-bold text-gray-950 dark:text-white">Payment gateways</h3>
        <p className="mt-2 text-gray-600 dark:text-gray-300">Choose your payment options. See what’s available and what’s coming next.</p>
      </div>
      <a href="/marketplace" className="inline-flex shrink-0 items-center gap-2 font-semibold text-indigo-700 dark:text-indigo-300 underline underline-offset-4">Browse all Chips <ArrowUpRight className="w-4 h-4" /></a>
    </div>

    {failed && <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
      <span>We couldn’t refresh payment availability. Please check again.</span>
      <button type="button" className="inline-flex items-center gap-2 font-semibold underline" onClick={()=>{catalog.refetch();gateway.refetch();}}><RefreshCw className="w-4 h-4"/>Retry</button>
    </div>}

    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5" aria-busy={loading}>
      {rows.map(row => {
        const [label, color] = STATUS[row.status] || STATUS.unknown;
        const chipLabel = STATUS[row.chip_status]?.[0] || STATUS.unknown[0];
        const gatewayLabel = STATUS[row.gateway_status]?.[0] || STATUS.unknown[0];
        return <article key={row.id} className="flex flex-col rounded-2xl border border-gray-200 bg-gray-50 p-6 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="flex h-14 w-32 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white px-3">
              {row.logo ? <img src={row.logo} alt={row.name} loading="lazy" className="h-9 w-full object-contain"/> : <CreditCard className="h-8 w-8 text-indigo-700" aria-hidden="true"/>}
            </div>
            <span className={'rounded-full px-3 py-1.5 text-xs font-bold text-center '+color}>{(row.directSetup?gateway.isPending:loading) ? 'Checking…' : label}</span>
          </div>
          <h4 className="text-xl font-bold text-gray-950 dark:text-white">{row.name}</h4>
          <p className="mt-2 mb-5 text-sm leading-6 text-gray-600 dark:text-gray-300">{row.description}</p>
          <div className="mt-auto">
            <dl className="space-y-2 text-sm border-t border-gray-200 pt-4 dark:border-gray-600">
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-gray-600 dark:text-gray-300">{row.id === 'moonpay_commerce' ? 'Online checkout' : 'Integration'}</dt><dd className="font-semibold text-gray-900 dark:text-white">{(row.directSetup?gateway.isPending:loading) ? 'Checking…' : gatewayLabel}</dd></div>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="inline-flex items-center gap-1.5 text-gray-600 dark:text-gray-300"><Cpu className="h-4 w-4"/>{row.id==='moonpay_commerce'?'Required Chip':'Chip'}</dt><dd className="font-semibold text-gray-900 dark:text-white">{row.directSetup?'Not required':loading ? 'Checking…' : chipLabel}</dd></div>
            </dl>
            <div className="min-h-20 py-4 text-indigo-800 dark:text-indigo-200">
              {row.directSetup?<p className="text-sm text-gray-700 dark:text-gray-200">{row.setupHelp}</p>:row.chip ? <DUCPrice chip={row.chip} suffix={row.chip.billing_type === 'RECURRING' ? (['MONTH', 'MONTHLY'].includes(row.chip.interval) ? ' / month' : ['YEAR', 'YEARLY'].includes(row.chip.interval) ? ' / year' : ' / billing period') : ''}/> : <p className="text-sm text-gray-500 dark:text-gray-400">{loading ? 'Loading Chip details…' : row.chip_status === 'unknown' ? 'Chip details unavailable.' : 'No public Chip offer yet.'}</p>}
            </div>
            {row.id==='moonpay_commerce'&&<div className="mb-3">
              <p className="mb-3 text-sm leading-5 text-gray-700 dark:text-gray-200">{row.setupHelp}</p>
              <a href={row.setupHref} className="flex min-h-11 items-center justify-between rounded-lg bg-indigo-700 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-800">{row.setupLabel}<ArrowUpRight className="h-4 w-4"/></a>
            </div>}
            {row.directSetup?<a href={row.setupHref} className="flex min-h-11 items-center justify-between rounded-lg bg-indigo-700 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-800">{row.setupLabel}<ArrowUpRight className="h-4 w-4"/></a>:row.chipHref ? <a href={row.chipHref} className="flex items-center justify-between rounded-lg bg-white border border-indigo-200 px-4 py-3 text-sm font-bold text-indigo-800 hover:bg-indigo-50 dark:bg-gray-900 dark:border-indigo-700 dark:text-indigo-200 dark:hover:bg-gray-950">View Chip <ArrowUpRight className="w-4 h-4"/></a> : <div className="rounded-lg border border-dashed border-gray-300 px-4 py-3 text-sm text-gray-600 dark:border-gray-600 dark:text-gray-300">{loading ? 'Checking catalog…' : row.chip_status === 'unknown' ? 'Check back for details' : 'Watch for availability'}</div>}
          </div>
        </article>;
      })}
      <aside className="flex flex-col justify-center rounded-2xl bg-indigo-950 p-6 sm:p-8 text-white">
        <Cpu className="h-8 w-8 text-indigo-200 mb-4" aria-hidden="true"/>
        <h4 className="text-xl font-bold">Your checkout, your choices.</h4>
        <p className="mt-3 text-sm leading-6 text-indigo-100">Choose a gateway in your System Menu. Some gateways require a Chip. Each provider handles its own account approval.</p>
        <p className="mt-4 text-sm font-semibold">EBT: {loading ? 'Checking…' : (STATUS[ebt]?.[0] || STATUS.unknown[0])}</p>
        <p className="mt-4 text-xs leading-5 text-indigo-200">Prices come from the marketplace. USD prices are converted to DUC using the latest available CoinGecko rate. Availability checks every 30 seconds while this page is open.</p>
      </aside>
    </div>
  </div>;
}
