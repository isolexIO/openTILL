import ProcessorReaders from '@/components/payment/ProcessorReaders';
import {useEffect,useState} from 'react';
import {stripeMerchantRequest,openStripeURL} from '@/lib/stripeMerchantClient';
import {stripeSetupControls} from '@/lib/stripeSetupVisibility';
import {SUPPORTED_MERCHANT_CURRENCIES} from '../../../shared/currency.js';
import {STRIPE_INTERNET_READERS,stripeInternetReaderName} from '../../../shared/stripe-merchant-policy.js';
import StripePOSPINSetup from './StripePOSPINSetup';
import StripeProcessingRates from './StripeProcessingRates';
import StripeSurchargeSetup from './StripeSurchargeSetup';

const secondary='rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-medium text-slate-900 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const primary='rounded-lg bg-violet-700 px-4 py-2.5 font-semibold text-white hover:bg-violet-800 disabled:opacity-50';
const field='mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
const muted='text-sm text-slate-600 dark:text-slate-300';
const panel='space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700';

export default function StripeMerchantSetup({merchantId}){
  const [status,setStatus]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[refreshing,setRefreshing]=useState(true),[readers,setReaders]=useState([]),[readerError,setReaderError]=useState('');
  const [code,setCode]=useState(''),[label,setLabel]=useState(''),[currency,setCurrency]=useState(''),[confirm,setConfirm]=useState(false);
  async function refresh(signal){
    setRefreshing(true);setError('');setReaderError('');
    try{
      const data=await stripeMerchantRequest('status',{merchant_id:merchantId},{signal});
      if(signal?.aborted)return;
      setStatus(data);setCurrency(data.catalog_currency||data.account_currency?.toUpperCase()||'');setConfirm(false);setReaders([]);
      if(data.connected){try{const devices=await stripeMerchantRequest('readers',{merchant_id:merchantId},{signal});if(!signal?.aborted)setReaders(devices.readers||[]);}catch(failure){if(!signal?.aborted)setReaderError(failure.message);}}
    }catch(failure){if(!signal?.aborted)setError(failure.message);}finally{if(!signal?.aborted)setRefreshing(false);}
  }
  useEffect(()=>{const controller=new AbortController();setStatus(null);setReaders([]);setCode('');setLabel('');setMessage('');if(merchantId)refresh(controller.signal);return()=>controller.abort();},[merchantId]);
  async function action(name,extra={}){
    setBusy(true);setError('');setMessage('');
    try{
      const result=await stripeMerchantRequest(name,{merchant_id:merchantId,...extra});
      if(result.url){openStripeURL(result.url);return;}
      if(name==='terminal/register'){setCode('');setMessage('Reader registered. Check its connection status below.');}
      else if(name==='terminal/location')setMessage('Terminal location is ready. Generate a registration code on your reader to connect it.');
      else if(name==='routing')setMessage('openTILL PAY selected for new card payments. Existing payments retain their original provider.');
      else if(name==='surcharge')setMessage(extra.enabled?'In-person credit card surcharge limit saved.':'In-person credit card surcharge turned off.');
      else if(name==='currency')setMessage('Catalog currency confirmed. Existing numeric prices were not converted.');
      await refresh();
    }catch(failure){setError(failure.message);}finally{setBusy(false);}
  }
  const controls=stripeSetupControls(status),disabled=busy||refreshing,online=readers.filter(reader=>reader.ready===true).length;
  const callbackQuery=new URLSearchParams(window.location.search),needsFreshLink=callbackQuery.get('tab')==='stripe'&&callbackQuery.get('refresh')==='1';
  return <section className="space-y-6 rounded-2xl border border-violet-200 bg-white p-4 text-slate-950 dark:border-violet-900 dark:bg-slate-900 dark:text-white sm:p-6">
    <header className="flex items-start gap-4"><img src="/chips/stripe_payments.svg" alt="" className="h-14 w-14 shrink-0"/><div><p className="text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">Powered by Stripe</p><h2 className="mt-1 text-2xl font-bold">openTILL PAY</h2><p className={muted}>Connect your business account and internet card readers. Available to eligible merchants in the United States and other supported countries; Stripe determines country and account approval.</p></div></header>
    <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={disabled} onClick={()=>refresh()} className={secondary}>{refreshing?'Checking setup…':'Refresh account & readers'}</button><ProcessorReaders processor="stripe" canBuy={!!status?.can_manage} country={status?.country}/><a href="/UserGuide" className="font-semibold text-violet-700 underline dark:text-violet-300">Setup guide</a></div>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
    {message&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">{message}</p>}
    {!status?<p role="status" className={muted}>{refreshing?'Loading account and payment setup…':'Setup could not be loaded. Use Refresh account & readers to retry.'}</p>:<>
      <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-100 p-4 dark:bg-slate-800"><p className={muted}>Account</p><p className="font-semibold">{status.connected?'Connected to Stripe':'Not connected'}</p><p className={muted}>{status.country||'Business country not set'}</p></div><div className="rounded-xl bg-slate-100 p-4 dark:bg-slate-800"><p className={muted}>Card payments</p><p className="font-semibold">{status.ready?'Account ready':'Setup required'}</p><p className={muted}>{status.environment?`${status.environment==='live'?'Live':'Test'} environment`:'Platform connection required'}</p></div><div className="rounded-xl bg-slate-100 p-4 dark:bg-slate-800"><p className={muted}>Compatible readers online</p><p className="text-xl font-bold">{readerError?'Unavailable':online}</p><p className={muted}>Device status is separate from account approval.</p></div></div>
      {status.reason&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">{status.reason}</p>}
      {!status.country&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">Add your legal business country and address before connecting Stripe. <a href="/MerchantSetup" className="font-semibold underline underline-offset-4">Complete your business details</a>, then return here and refresh account status.</p>}
      {!status.can_manage&&<p className={muted}>The merchant owner manages the account connection, catalog currency, readers and payment routing.</p>}
      <StripeProcessingRates rates={status.processing_rates}/>
      <section className={panel}><h3 className="font-semibold">1. Connect your Stripe account</h3><p className={muted}>Complete business verification and payout details directly with Stripe. Return here and refresh your status when finished.</p>{needsFreshLink&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">Your Stripe setup link expired or was already used. Select Continue Stripe verification to request a fresh secure link.</p>}<div className="flex flex-wrap gap-3"><button disabled={disabled||!controls.canConnect} onClick={()=>action('onboarding')} className={primary}>{status.connected||needsFreshLink?'Continue Stripe verification':'Connect Stripe'}</button>{status.connected&&<button disabled={disabled||!controls.canConnect} onClick={()=>action('dashboard')} className={secondary}>Open Stripe dashboard</button>}</div>{status.requirements_due_count>0&&<p className={muted}>Stripe has {status.requirements_due_count} verification requirement{status.requirements_due_count===1?'':'s'} awaiting completion.</p>}</section>
      {status.connected&&<>
        <fieldset className={panel} disabled={disabled||!controls.canConnect}><legend className="px-1 font-semibold">2. Confirm catalog currency</legend><p className={muted}>Choose the currency your existing prices already represent. No prices are converted. Terminal payments require the Stripe account’s local settlement currency; historical orders retain their original currency.</p><label className="block text-sm font-medium">Catalog currency<select className={field} value={currency} onChange={event=>{setCurrency(event.target.value);setConfirm(false);}}><option value="">Choose currency</option>{SUPPORTED_MERCHANT_CURRENCIES.map(value=><option key={value}>{value}</option>)}</select></label><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={event=>setConfirm(event.target.checked)} className="mt-1"/>My catalog prices are already in {currency||'the selected currency'}; I am not requesting conversion.</label><button disabled={disabled||!controls.canConnect||!confirm||!currency} onClick={()=>action('currency',{currency,expected_currency:status.catalog_currency||'USD',confirm_catalog_values:true})} className={primary}>Confirm currency</button></fieldset>
        <section id="opentill-pay-readers" className={panel}><h3 className="font-semibold">3. Buy or connect a card reader</h3><p className={muted}>Use a Stripe-provisioned {Object.values(STRIPE_INTERNET_READERS).join(', ')} supported in your business country. The POS sends the total through Stripe; card details stay on the payment device. Bluetooth readers, Reader M2 and WisePad devices do not connect through this browser integration.</p>{status.can_manage&&<p className={muted}>Select <strong>Buy a Stripe reader</strong> above to compare models and open the Stripe shop. If your account has no shop, request a quote for a specific model.</p>}<ol className="list-decimal space-y-2 pl-5 text-sm"><li>Connect the reader to the internet and complete its on-device setup.</li><li>Create the Terminal location from your saved business address.</li><li>Generate the reader’s registration code on its settings screen, enter it below, then refresh until the reader reports online.</li></ol>
          {!status.location_id?<button disabled={disabled||!controls.canConnect} onClick={()=>action('terminal/location')} className={primary}>Create Terminal location</button>:<><p className={muted}>Terminal location configured for this merchant.</p><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Reader registration code<input value={code} onChange={event=>setCode(event.target.value)} maxLength={100} autoComplete="off" spellCheck={false} disabled={disabled||!controls.canRegister} className={field}/></label><label className="text-sm font-medium">Reader name (optional)<input value={label} onChange={event=>setLabel(event.target.value)} maxLength={100} disabled={disabled||!controls.canRegister} placeholder="Front counter" className={field}/></label></div><button disabled={disabled||!controls.canRegister||!code.trim()} onClick={()=>action('terminal/register',{registration_code:code.trim(),...(label.trim()?{label:label.trim()}:{})})} className={primary}>Register reader</button></>}
          {readerError&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">Reader status could not be checked: {readerError}</p>}{!readerError&&!readers.length&&<p className={muted}>No readers registered at this location yet.</p>}
          <ul className="space-y-2">{readers.map(reader=><li key={reader.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-100 p-3 dark:bg-slate-800"><div><p className="font-semibold">{reader.label||stripeInternetReaderName(reader)}</p><p className={muted}>{stripeInternetReaderName(reader)}</p></div><span className={`rounded-full px-3 py-1 text-sm font-semibold ${reader.ready?'bg-emerald-100 text-emerald-900':'bg-amber-100 text-amber-950'}`}>{reader.supported===false?'Unsupported in openTILL PAY':reader.status==='online'?'Online':'Offline'}</span></li>)}</ul>
        </section>
        <section className={panel}><h3 className="font-semibold">4. Select payment routing</h3><p className={muted}>POS: {status.terminal_provider==='stripe'?'openTILL PAY':status.terminal_provider||'Automatic'} · Online: {status.online_provider==='stripe'?'openTILL PAY':status.online_provider||'Automatic'}</p><p className={muted}>Use openTILL PAY for new POS, online-order and invoice card payments. The POS requires a supported online reader. Existing payments stay with their original provider.</p><button disabled={disabled||!controls.canRoute} onClick={()=>action('routing',{terminal_version:status.terminal_version,online_version:status.online_version})} className={primary}>Use openTILL PAY for POS &amp; online checkout</button></section>
        <StripeSurchargeSetup key={merchantId+':'+status.surcharge?.version} status={status} disabled={disabled} action={action}/>
        {status.can_manage&&<StripePOSPINSetup merchantId={merchantId}/>}
      </>}
      <p className={muted}>Registering a reader or seeing “Online” does not test a transaction. Use the POS cashier PIN and confirm the payment result before completing a sale. Online orders and invoices use Stripe-hosted checkout. You can pay your own support invoices with Stripe when offered or with DUC. You do not need a connected account for those purchases.</p>
    </>}
  </section>;
}
