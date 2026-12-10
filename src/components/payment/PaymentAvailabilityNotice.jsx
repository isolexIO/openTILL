import usePaymentGateways from '@/hooks/usePaymentGateways';
import {usePaymentAvailability} from '@/hooks/usePaymentAvailability';

export default function PaymentAvailabilityNotice({className='',merchantOnly=false}) {
  const availability=usePaymentAvailability();
  const gateways=usePaymentGateways();
  if (merchantOnly) {
    if (!gateways.ready || gateways.isError) return null;
    const labels={solana_pay:'Solana Pay',paypal:'PayPal',moonpay_commerce:'MoonPay Commerce · USDC',north:'North',shift4:'Shift4',cardpointe:'CardPointe',non_integrated_terminal:'Standalone terminal'};
    const options=Object.entries(labels).filter(([id])=>gateways.enabled(id));
    return <div className={`rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white ${className}`}><div className="flex flex-wrap gap-2 text-sm font-semibold" aria-label="Enabled payment gateways">{options.map(([id,label])=><span key={id} className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100">{label}</span>)}{availability.ebtAvailable&&<span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-950">EBT / SNAP</span>}</div><p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">{options.length||availability.ebtAvailable?'These gateways are enabled for merchant setup. Processing still requires the applicable merchant account, approval, credentials, hardware and feature Chip.':'No payment gateways are enabled for setup right now.'} Cash remains available where enabled by the merchant.</p></div>;
  }
  return <div className={`rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white ${className}`}>
    <div className="flex flex-wrap gap-2 text-sm font-semibold" aria-label="Payment availability">
      <span className="rounded-full bg-emerald-100 px-3 py-1 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">Solana Pay</span>
      <span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100">Cards → USDC · Commerce approval required</span>
      <span className="rounded-full bg-blue-100 px-3 py-1 text-blue-950 dark:bg-blue-950 dark:text-blue-200">PayPal checkout · Chip + merchant setup</span>
      <span className="rounded-full bg-slate-200 px-3 py-1 text-slate-800 dark:bg-slate-700 dark:text-slate-100">North credit / debit · {availability.cardsAvailable?'Merchant approval required':'Coming soon'}</span>
      <span className="rounded-full bg-slate-200 px-3 py-1 text-slate-800 dark:bg-slate-700 dark:text-slate-100">EBT / SNAP · {availability.ebtAvailable?'Merchant setup required':'Coming soon'}</span>
    </div>
    <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">Start with Solana Pay. Approved MoonPay Commerce merchants can offer card checkout settled in USDC, without customers buying DUC. You can also add PayPal checkout with an active PayPal Chip and your own verified Live PayPal configuration. Credit and debit options depend on PayPal eligibility. Cash remains available where enabled by the merchant.</p>
  </div>;
}
