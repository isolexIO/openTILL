import {gatewayName} from '../../../shared/referral-gateways';
import {useEffect,useState} from 'react';

function TokenLabel({symbol, children}) {
 return <span className="inline-flex items-center gap-3 text-sm font-semibold text-slate-100">
  <img src={symbol === 'USDC' ? '/tokens/usdc.png' : '/duc-token.png'} alt="" width="32" height="32" className="h-8 w-8 shrink-0 object-contain" />
  {children || symbol}
 </span>;
}

export default function NorthAmbassadorOffer(){
 const [offer,setOffer]=useState(null),[error,setError]=useState(false);
 useEffect(()=>{const controller=new AbortController();async function load(){try{const r=await fetch('/api/public/north-ambassador-offer',{signal:controller.signal,cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();setOffer(d.offers);setError(false);}catch(e){if(e.name!=='AbortError'){setOffer(null);setError(true);}}}load();const timer=setInterval(load,60000);const refresh=()=>{if(!document.hidden)load();};document.addEventListener('visibilitychange',refresh);return()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};},[]);
 return <section className="mx-auto max-w-7xl px-6 pb-16 sm:pb-20" aria-label="Ambassador commissions and bonuses">
  <div className="rounded-3xl border border-lime-300/25 bg-[#111c31] p-7 sm:p-10 text-white">
   <h2 className="text-2xl sm:text-3xl font-bold">Ambassador commissions &amp; signup bonuses</h2>
   <p className="mt-4 text-lg font-semibold text-cyan-200">Commissions are paid in USDC on Solana.</p>
   <p className="mt-2 text-slate-300">Compare the published defaults by processor. Your individual agreement may differ.</p>
   {offer?.length ? <>
    <div className="mt-6 grid gap-3 sm:grid-cols-2">
     {offer.map(t=><article key={t.gateway} className="rounded-2xl border border-slate-600 bg-slate-800 p-5">
       <h3 className="text-xl font-bold text-white">{gatewayName(t.gateway)}</h3>
       <div className="mt-4 flex flex-wrap items-baseline gap-x-3">
        <strong className="text-3xl font-bold tabular-nums text-lime-300">{Number(t.residual_percent)}%</strong>
        <span className="text-sm text-slate-200">of agency net processing residuals</span>
       </div>
       <div className="mt-4 space-y-2 border-t border-slate-600 pt-4">
        <p className="text-sm text-slate-300">Upfront bonus per qualifying merchant</p>
        {Number(t.upfront_bonus_usd)>0&&<div><TokenLabel symbol="USDC">{Number(t.upfront_bonus_usd).toLocaleString('en-US',{minimumFractionDigits:2})} USDC</TokenLabel></div>}
        {Number(t.upfront_bonus_duc)>0&&<div><TokenLabel symbol="DUC">{Number(t.upfront_bonus_duc).toLocaleString('en-US')} DUC</TokenLabel></div>}
        {!Number(t.upfront_bonus_usd)&&!Number(t.upfront_bonus_duc)&&<p className="text-sm">No upfront bonus</p>}
       </div>
     </article>)}
    </div>
    <p className="mt-5 text-sm leading-relaxed text-slate-300">One upfront award per merchant uses the verified gateway on the approved account. A confirmed referral, signed agreement and $1,000 in combined net settled USD card batches through openTILL PAY, North, Shift4 or CardPointe are required. PayPal and MoonPay processing are excluded. Each residual uses its own processor’s rate. USDC payments require identity and earnings verification and a verified Solana payout wallet. DUC is handled separately. Verified paid Chip subscriptions and renewals, including the PayPal Chip, can earn commissions independently of card volume.</p>
    <p className="mt-3 text-sm leading-relaxed text-slate-200">One new processing merchant every 90 days keeps you eligible for new USDC bonuses. If a merchant cancels or goes 90 days without processing in the first 12 months, the full USDC bonus can be recovered from your future processing residuals. DUC stays separate. <a className="font-semibold text-lime-300 underline" href="/TermsOfService#ambassador-bonuses">Read the activity and clawback terms</a>.</p>
   </> : <p className="mt-5 text-slate-300">{error ? 'Current ambassador offers are temporarily unavailable. Please contact us for the latest terms.' : offer ? 'Contact us for current gateway terms.' : 'Loading current ambassador offers…'}</p>}
  </div>
 </section>;
}


