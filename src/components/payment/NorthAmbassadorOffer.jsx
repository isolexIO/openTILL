import {useEffect,useState} from 'react';

function TokenLabel({symbol, children}) {
 return <span className="inline-flex items-center gap-3 text-sm font-semibold text-slate-100">
  <img src={symbol === 'USDC' ? '/tokens/usdc.png' : '/duc-token.png'} alt="" width="32" height="32" className="h-8 w-8 shrink-0 object-contain" />
  {children || symbol}
 </span>;
}

export default function NorthAmbassadorOffer(){
 const [offer,setOffer]=useState(null),[error,setError]=useState(false);
 useEffect(()=>{const controller=new AbortController();async function load(){try{const r=await fetch('/api/public/north-ambassador-offer',{signal:controller.signal,cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();setOffer(d.offer);setError(false);}catch(e){if(e.name!=='AbortError'){setOffer(null);setError(true);}}}load();const timer=setInterval(load,60000);const refresh=()=>{if(!document.hidden)load();};document.addEventListener('visibilitychange',refresh);return()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};},[]);
 return <section className="mx-auto max-w-7xl px-6 pb-16 sm:pb-20" aria-label="Ambassador commissions and bonuses">
  <div className="rounded-3xl border border-lime-300/25 bg-[#111c31] p-7 sm:p-10 text-white">
   <h2 className="text-2xl sm:text-3xl font-bold">Ambassador commissions &amp; signup bonuses</h2>
   <p className="mt-4 text-lg font-semibold text-cyan-200">Commissions are paid in USDC on Solana.</p>
   <p className="mt-2 text-slate-300">Approved processing residual shares and platform commissions settle in native USDC. Qualifying merchant signup bonuses include USDC plus an additional DUC bonus.</p>
   {offer?.enabled ? <>
    <p className="mt-5 text-slate-300">Refer a merchant who signs their processing agreement and is approved for a merchant account. The current default ambassador offer includes:</p>
    <div className="grid gap-4 sm:grid-cols-3 mt-6">
     <div className="rounded-xl border border-slate-600 bg-slate-800 p-5">
      <TokenLabel symbol="USDC">Commissions paid in USDC</TokenLabel>
      <p className="mt-4 text-3xl font-bold text-lime-300">{offer.residual_percent}%</p>
      <p className="mt-2 text-sm text-slate-200">Share of agency net processing residuals</p>
     </div>
     <div className="rounded-xl border border-slate-600 bg-slate-800 p-5">
      <TokenLabel symbol="USDC">USDC signup bonus</TokenLabel>
      <p className="mt-4 text-3xl font-bold text-lime-300 break-words">{Number(offer.upfront_bonus_usd).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} <span className="text-xl">USDC</span></p>
      <p className="mt-2 text-sm text-slate-200">Upfront bonus per qualifying account</p>
     </div>
     <div className="rounded-xl border border-slate-600 bg-slate-800 p-5">
      <TokenLabel symbol="DUC">DUC signup bonus</TokenLabel>
      <p className="mt-4 text-3xl font-bold text-lime-300 break-words">{Number(offer.upfront_bonus_duc).toLocaleString('en-US',{maximumFractionDigits:2})} <span className="text-xl">DUC</span></p>
      <p className="mt-2 text-sm text-slate-200">Additional bonus per qualifying account</p>
     </div>
    </div>
    <p className="mt-5 text-sm leading-relaxed text-slate-300">Both USDC and DUC bonuses are offered together. The USDC amount reflects the published USD-denominated bonus. Commission and USDC bonus payouts require identity and earnings verification and a verified Solana payout wallet. DUC bonuses are paid in DUC. A confirmed referral, signed agreement, approved account and $1,000 in cumulative net settled USD card batches are required. Both bonuses apply once per merchant across openTILL PAY, North, Shift4 and CardPointe credit/debit processing. PayPal and MoonPay processing are excluded. Payment follows verification. Referring ambassadors can also earn commissions on verified paid Chip subscriptions and renewals, including the PayPal Chip, independently of card volume. Individual written terms may differ.</p>
    <p className="mt-3 text-sm leading-relaxed text-slate-200">One new processing merchant every 90 days keeps you eligible for new USDC bonuses. If a merchant cancels or goes 90 days without processing in the first 12 months, the full USDC bonus can be recovered from your future processing residuals. DUC stays separate. <a className="font-semibold text-lime-300 underline" href="/TermsOfService#ambassador-bonuses">Read the activity and clawback terms</a>.</p>
   </> : <p className="mt-5 text-slate-300">{error ? 'Current ambassador offers are temporarily unavailable. Please contact us for the latest terms.' : offer ? 'Ask us about the current processing residual share and USDC + DUC merchant signup bonuses. Default amounts have not been published yet.' : 'Loading current ambassador offers…'}</p>}
  </div>
 </section>;
}
