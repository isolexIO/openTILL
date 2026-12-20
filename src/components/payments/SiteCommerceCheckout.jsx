import {useEffect,useRef,useState} from 'react';
import {adCommerceRequest} from '@/lib/adCommerceApi';

// No hosted charge URL, invoice access token or signing material is saved in browser storage.
let readiness;
const stripe='stripe_site',moon='moonpay_site';
function enabled(){
  if(!readiness||readiness.until<Date.now()){
    const check=path=>adCommerceRequest('/api/site-commerce/'+path).catch(()=>({available:false}));
    readiness={until:Date.now()+15000,fetch:Promise.all([check('cards'),check('availability')])};
  }
  return readiness.fetch;
}
export default function SiteCommerceCheckout({kind,details,planAmount,existing=false,disabled=false,api=adCommerceRequest,onPaid,onExpired,onPending}){
  const [methods,offer]=useState({}),[checkout,set]=useState(null),[error,warn]=useState(''),[busy,loading]=useState(false);
  const [eligible,allowRenew]=useState(false),[auto,chooseRenew]=useState(false);
  const cents=Math.round(Number(planAmount)*100);
  const current=useRef(),inFlight=useRef(false),key=JSON.stringify(details);
  current.current={key,details,api,onPaid,onExpired,onPending};
  async function request(action,provider=checkout?.provider){
    if(inFlight.current)return;
    inFlight.current=true;loading(true);warn('');
    try{
      const consent=kind==='plan'&&action==='start'&&provider===stripe&&auto&&eligible
        ?{auto_renew:true,consent_version:'support-monthly-v1',consent_cents:cents}:{};
      const data=await current.current.api('/api/site-commerce/checkout',{...details,kind,action,provider,...consent,...(action==='cancel'?{attempt_id:checkout.id}:{})});
      if(current.current?.key!==key)return;
      if(data.status==='paid'){set(data);current.current.onPaid();return;}
      if(data.status==='expired'||((existing||checkout?.id)&&!data.status)){chooseRenew(false);set(null);current.current.onExpired?.();return;}
      if(data.id&&!checkout?.id)current.current.onPending?.();
      set(data.id?data:null);if(action==='cancel'&&data.status==='open')warn('Stripe still shows this session as open. Check the payment before trying again.');
    }catch(e){if(current.current?.key===key)warn(e.message||'Check the original payment before retrying.');}
    finally{inFlight.current=false;loading(false);}
  }
  useEffect(()=>{
    let stopped=false;set(null);warn('');offer({});allowRenew(false);chooseRenew(false);
    if(kind==='plan'&&Number.isSafeInteger(cents)&&cents>=50&&localStorage.getItem('opentill_access_token')){
      api('/api/site-commerce/support',{action:'status'}).then(result=>{if(!stopped)allowRenew(!!result.eligible);}).catch(()=>{});
    }
    enabled().then(([card,commerce])=>{
      if(stopped)return;
      offer({cards:kind==='chip'?card.chips:card.available,commerce:commerce.available});
      if(existing||['plan','invoice'].includes(kind)&&(card.configured||commerce.configured))
        request('status',card.configured?stripe:moon);
    });
    return()=>{stopped=true;};
  },[key,existing,kind,cents]);
  useEffect(()=>{
    if(!checkout?.id||['paid','review'].includes(checkout.status))return;
    const poll=()=>{if(!document.hidden)request('status');};
    const timer=setInterval(poll,15000);
    window.addEventListener('focus',poll);
    return()=>{clearInterval(timer);window.removeEventListener('focus',poll);};
  },[checkout?.id,checkout?.status,key]);
  if(!existing&&!checkout&&!methods.cards&&!methods.commerce&&!error)return null;
  const url=checkout?.checkout_url,isStripe=checkout?.provider===stripe,name=isStripe?'Stripe':'MoonPay';
  const safe=url&&Date.parse(checkout.expires_at)>Date.now()&&(isStripe
    ?/^https:\/\/checkout\.stripe\.com\/[cg]\/pay\/cs_live_[A-Za-z0-9]+(?:[?#][^\s\\]*)?$/.test(url)
    :/^https:\/\/app\.hel\.io\/charge\/[a-f0-9-]{36}\?cardonly=true$/.test(url));
  const primary='flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-700 px-4 py-3 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50';
  return <div className="my-3 w-full max-w-md space-y-3 rounded-xl border border-indigo-200 bg-white p-4 text-left text-sm text-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-semibold">Pay by card</span>
      <span className="text-xs font-medium text-slate-600">Isolex Corporation</span>
    </div>
    {!checkout&&!existing?<><p>{kind==='plan'?'Pay for one month or opt in to automatic renewal when available.':'One payment in USD. No automatic renewals.'}{kind==='chip'?' You’ll still need SOL to sign the NFT transaction with your SMPF wallet.':''}</p>
      {methods.cards&&eligible&&kind==='plan'&&<label className="flex items-start gap-3 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-950">
        <input type="checkbox" className="mt-1 size-5 shrink-0" disabled={busy||disabled} checked={auto} onChange={e=>chooseRenew(e.target.checked)}/>
        <span>I authorize Isolex Corporation to charge my card ${(cents/100).toFixed(2)} USD today and each month through Stripe until I cancel. I can stop future charges in Subscriptions before the next billing date.</span>
      </label>}
      {methods.cards&&<button type="button" disabled={disabled||busy} onClick={()=>request('start',stripe)} className={primary}>{auto?'Review monthly Stripe subscription':'Review Stripe checkout'}</button>}
      {methods.commerce&&!auto&&<button type="button" disabled={disabled||busy} onClick={()=>request('start',moon)} className={primary}>Review MoonPay checkout</button>}
      {busy&&<p role="status">Checking your purchase…</p>}</>:<>
      {checkout&&<p className="text-lg font-semibold">${(checkout.amount_cents/100).toFixed(2)} USD{checkout.auto_renew?' / month until canceled':''} · {name}</p>}
      {checkout?.status==='paid'?<p role="status">Payment verified.</p>:<>
        {safe?<a className={primary} target="_blank" rel="noopener noreferrer" href={url}>Continue to {name}</a>:null}
        <p role="status">{checkout?.status==='review'?'This payment needs review. Contact support with the reference below.':safe?'After payment, return here for confirmation.':'Checking your existing checkout. Do not pay again.'}</p>
        <button type="button" className="font-semibold text-violet-800 underline" disabled={busy} onClick={()=>request('status')}>Check payment</button>
        {isStripe&&checkout.status==='open'&&<button type="button" disabled={busy} className="ml-3 min-h-10 text-slate-700 underline" onClick={()=>request('cancel')}>Cancel unpaid checkout</button>}
        {checkout?.id&&<p className="break-all text-xs text-slate-600">Reference {checkout.id}</p>}
      </>}
    </>}
    {error&&<p role="alert" className="text-red-800">{error}</p>}
  </div>;
}
