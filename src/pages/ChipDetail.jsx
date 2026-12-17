import DUCPrice from '@/components/shared/DUCPrice';
import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import ChipCheckout from '@/components/merchant/ChipCheckout';
import OpenTILLPayChipSetup from '@/components/merchant/OpenTILLPayChipSetup';

export default function ChipDetail(){
 const id=new URLSearchParams(window.location.search).get('id');
 const legacyPay=id==='opentill-feature-chain_link'||id==='stripe_payments';
 const {data:chip,isLoading,error}=useQuery({queryKey:['chip',id],queryFn:async()=>(await openTILL.publicChip(id)).item,enabled:!!id&&!legacyPay});
 if(legacyPay)return <main className="mx-auto max-w-xl space-y-4 p-6"><h1 className="text-2xl font-bold">openTILL PAY</h1>
   <p>Set up payments directly in your System Menu. No Chip is required.</p>
   <OpenTILLPayChipSetup chip={{feature_flags:['stripe_payments']}}/>
   <a className="inline-block underline" href="/UserGuide">View the setup guide</a>
 </main>;
 if(!id||error)return <main className="p-10 text-center"><h1 className="text-2xl font-bold">Chip unavailable</h1><p>{error?.message||'Choose a Chip from Marketplace.'}</p><a href="/Marketplace" className="underline">Back to Marketplace</a></main>;
 if(isLoading||!chip)return <main className="p-10">Loading Chip…</main>;
 const extension=chip.activation_type==='builder_extension';
 return <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900"><div className="mx-auto max-w-5xl">
  <a className="font-semibold text-cyan-800" href="/Marketplace">← All Chips</a>
  <div className="mt-8 grid gap-8 md:grid-cols-2">
   <div><img className="w-full rounded-2xl" src={chip.image_url||(extension?'/chips/builder.svg':'/duc-token.png')} alt={chip.name}/>
    <div className="mt-6 rounded-xl border bg-white p-5"><h2 className="font-semibold">{chip.coming_soon?'Planned features':extension?'Builder app & license':'Included capabilities'}</h2>
     {chip.coming_soon?<p className="mt-3 text-sm leading-6 text-slate-600">Publish restaurant menus and retail catalogs, update availability, hours and promotions, and manage incoming orders. Drive delivery and Reporting need separate DoorDash access.</p>:extension?<p className="mt-3 text-sm leading-6 text-slate-600">{chip.runtime_available?'Mint and activate this Chip, then select Open Chip from Motherboard to use its reviewed app. The app receives basic merchant context and can save its own data for your merchant. Follow the setup instructions below for any separate accounts or services.':'openTILL must deploy and test this Chip before it can be activated. Its listing is available to review while app setup is pending.'}</p>:<ul className="mt-3 space-y-2">{(chip.feature_flags||[]).map(f=><li key={f} className="capitalize">✓ {f.replaceAll('_',' ')}</li>)}</ul>}
     {id==='opentill-feature-doordash'&&chip.coming_soon&&<section className="mt-5 border-t pt-4"><h3 className="font-semibold">Available now for store owners</h3><p className="mt-2 text-sm leading-6 text-slate-600">Check products, save a setup draft and practice an order without activating a subscription. No data is sent to DoorDash.</p><a className="mt-3 inline-block rounded-lg bg-red-700 px-4 py-3 font-semibold text-white" href="/Settings?tab=doordash">Prepare a location →</a></section>}
    </div>
    {extension&&chip.runtime_available&&chip.setup_instructions&&<section className="mt-6 rounded-xl border bg-white p-5"><h2 className="font-semibold">App setup · {chip.app_version}</h2><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">{chip.setup_instructions}</p></section>}
   </div>
   <div className="space-y-6">
    <div><p className="font-semibold uppercase tracking-wide text-cyan-700">{chip.category} Chip</p><h1 className="mt-2 text-4xl font-bold">{chip.name}</h1>{chip.builder_id&&<a href={'/BuilderProfile?id='+encodeURIComponent(chip.builder_id)} className="mt-3 inline-block font-semibold text-cyan-800 underline underline-offset-4">By {chip.builder_name||'this builder'}</a>}<p className="mt-4 text-lg text-slate-600">{chip.short_description}</p></div>
    <div className="rounded-xl bg-cyan-50 p-5"><p className="text-3xl font-bold text-cyan-800"><DUCPrice chip={chip} showSource/></p><p>{chip.billing_type==='INCLUDED'?'Automatic core entitlement':chip.billing_type==='RECURRING'?'Per '+String(chip.interval||'period').toLowerCase().replace(/ly$/, ''):'One-time license'}</p>{!chip.coming_soon&&<p className="mt-2 text-sm">{chip.billing_type==='INCLUDED'?'No wallet signature, NFT account rent or renewal payment is required for included core access.':'Solana network fees and NFT account rent are additional, including for Free Chips.'}</p>}</div>
    {chip.feature_flags?.includes('moonpay_commerce')&&<section className="rounded-xl border border-violet-200 bg-violet-50 p-5 text-violet-950">
      <h2 className="font-bold">Connect your business first</h2>
      <p className="mt-2 text-sm leading-6">Link your MoonPay Commerce account and verify your USDC settlement wallet. After approval, activate this monthly Chip, then enable checkout in payment settings. Renew from your merchant SMPF wallet before expiry.</p>
      <a className="mt-3 inline-block font-semibold underline" href="/OpenTILLPayments?tab=commerce">Set up MoonPay</a>
    </section>}
    {chip.coming_soon?<section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950"><h2 className="font-bold">Coming soon</h2><p className="mt-2 text-sm leading-6">{chip.activation_note}</p><p className="mt-2 text-sm">No payment is due. Keep using your existing DoorDash order workflow.</p></section>:chip.billing_type==='INCLUDED'&&chip.activation_available?<section className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950"><h2 className="font-bold">Included with the core system</h2><p className="mt-2 text-sm leading-6">This Chip is automatically available to active merchant accounts. Its core entitlement is separate from wallet-held NFTs. Payment services and other integrations still require their own setup and approval.</p><a className="mt-3 inline-block font-semibold underline" href="/Motherboard">View your merchant features →</a></section>:chip.purchase_enabled?<ChipCheckout chip={chip}/>:<p>{chip.activation_note}</p>}
    {chip.feature_flags?.includes('paypal')&&<section className="rounded-xl border border-blue-200 bg-blue-50 p-5 text-blue-950"><h2 className="font-bold">Connect your own PayPal Business account</h2><p className="mt-2 text-sm leading-6">{chip.billing_type==='INCLUDED'?'The included PayPal Chip supplies the merchant feature entitlement.':'The PayPal Chip unlocks checkout for this merchant after its wallet activation.'} Next, save and verify your own Live PayPal app credentials in Payments, then enable PayPal checkout. PayPal controls available credit and debit options and account eligibility.</p><a className="mt-3 inline-block font-semibold underline" href="/OpenTILLPayments?tab=paypal">Open PayPal setup →</a></section>}
    <OpenTILLPayChipSetup chip={chip}/>
    <section><h2 className="font-bold">About this Chip</h2><p className="mt-2 whitespace-pre-wrap text-slate-600">{chip.long_description}</p></section>
   </div>
  </div>
 </div></main>;
}
