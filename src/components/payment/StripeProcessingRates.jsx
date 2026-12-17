const percentage=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100?value:null;
const display=value=>new Intl.NumberFormat(undefined,{maximumFractionDigits:8}).format(value);

export default function StripeProcessingRates({rates}){
 const platform=percentage(rates?.platform_fee_percent);
 const verifiedAt=typeof rates?.verified_at==='string'?new Date(rates.verified_at):null;
 const verifiedDate=verifiedAt&&Number.isFinite(verifiedAt.getTime())?verifiedAt.toISOString().slice(0,10):null;
 const configured=rates?.configured===true&&rates.source==='stripe_connect_pricing'&&rates.scope==='default'&&platform!==null&&verifiedDate!==null;
 return <section className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-4 text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100" aria-label="openTILL PAY processing rates">
  <h3 className="font-semibold">openTILL PAY processing rates</h3>
  {configured?<>
   <dl>
    <div className="rounded-lg bg-white/80 p-4 dark:bg-slate-900"><dt className="text-sm">Default platform processing fee</dt><dd className="mt-1 text-2xl font-bold">{display(platform)+'%'}</dd></div>
   </dl>
   <p className="text-sm leading-6">Stripe processing charges follow your Stripe account pricing. The platform fee is not your total card-processing cost. Your account-specific pricing and Stripe agreement apply, including any additional fees.</p>
   <p className="text-sm leading-6">Default Stripe Connect schedule · Verified <time dateTime={verifiedAt.toISOString()}>{verifiedDate}</time> (UTC). Account-specific terms may differ from this default.</p>
  </>:<p role="status" className="text-sm leading-6">Stripe pricing has not been verified for this platform. Contact Super Admin to confirm the current rate schedule.</p>}
  <p className="text-sm leading-6">No Chip purchase or subscription is required for openTILL PAY. Processing fees and reader costs still apply.</p>
 </section>;
}
