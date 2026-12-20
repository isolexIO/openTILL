import {useEffect,useState} from 'react';
import {CheckCircle2,CreditCard,LifeBuoy} from 'lucide-react';
import {adCommerceRequest} from '@/lib/adCommerceApi';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {formatUSD} from '@/lib/ducPricing';
import DUCPrice from '@/components/shared/DUCPrice';

export default function Subscriptions(){
 const [user,setUser]=useState(null),[merchant,setMerchant]=useState(null),[plans,setPlans]=useState([]);
 const [error,setError]=useState(''),[busy,setBusy]=useState(''),[loading,setLoading]=useState(true);
 const [billing,showBilling]=useState(null),[canceling,stop]=useState(false);
 async function cancel(){
   if(!window.confirm('Stop future monthly charges? Your paid support continues through the current period.'))return;
   stop(true);setError('');
   try{showBilling(await adCommerceRequest('/api/site-commerce/support',{action:'cancel',attempt:billing.attempt}));}
   catch(e){setError(e.message||'Cancellation is not confirmed. Refresh or contact support.');}
   finally{stop(false);}
 }
 const [stripe,setStripe]=useState(false);
 useEffect(()=>{
   let open=true;
   async function load(){
     try{
       const u=await openTILL.auth.me();
       const id=u.merchant_id||u.profile?.merchant_id||u.profile?.merchantId;
       const [response,merchants]=await Promise.all([
         fetch('/api/public/support-plans',{cache:'no-store'}),
         id?openTILL.entities.Merchant.filter({id}):Promise.resolve([])
       ]);
       if(!response.ok)throw Error();
       const catalog=await response.json();
       if(!Array.isArray(catalog.plans))throw Error();
       if(open){
         setUser(u);setMerchant(merchants?.[0]||null);setPlans(catalog.plans);
         setStripe(catalog.stripe_available===true);
         if(id&&!merchants?.[0]?.is_demo&&['merchant_owner','merchant_admin'].includes(u.role)){
           const result=await adCommerceRequest('/api/site-commerce/support',{action:'status'});
           if(open)showBilling(result);
         }
       }
     }catch(e){if(open)setError(e.response?.data?.error||'Unable to load subscriptions. Refresh and try again.');}
     finally{if(open)setLoading(false);}
   }
   load();
   return()=>{open=false;};
 },[]);
 async function checkout(plan){
   if(busy)return;
   setBusy(plan.plan_id);setError('');
   try{
     const {data}=await openTILL.functions.invoke('generateSubscriptionInvoice',{merchantId:merchant.id,newPlan:plan.plan_id});
     if(!data?.invoice?.id||!data.invoice.pay_token)throw Error();
     window.location.assign('/PayInvoice?'+new URLSearchParams({invoice:data.invoice.id,token:data.invoice.pay_token}));
   }catch(e){setError(e.response?.data?.error||'Unable to prepare the support invoice.');setBusy('');}
 }
 const authorized=merchant&&!merchant.is_demo&&['merchant_owner','merchant_admin'].includes(user?.role);
 const active=plans.find(p=>p.plan_id===merchant?.subscription_plan);
 return <main className="mx-auto max-w-5xl space-y-6 rounded-2xl bg-white p-4 text-slate-900 sm:p-7">
   <header className="space-y-3 border-b border-slate-200 pb-5">
     <div className="flex items-center gap-2 font-semibold text-blue-800"><LifeBuoy className="size-5"/>openTILL support</div>
     <h1 className="text-3xl font-bold tracking-tight">Support subscriptions</h1>
     <p>Choose a plan to review your invoice. Pay for one month at a time or opt in to monthly Stripe billing when eligible.</p>
     {stripe&&<p className="flex items-start gap-2 rounded-xl bg-indigo-50 p-3 text-sm font-medium text-indigo-950">
       <CreditCard className="size-5 shrink-0"/>Pay by card with Stripe in USD or choose DUC at checkout. No merchant Stripe account is needed.
     </p>}
   </header>
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   {loading?<p role="status">Loading support plans…</p>:<>
     {!merchant?<p>Sign in to your linked merchant account to manage support.</p>:<>
       <p>Current plan <strong>{active?.name||merchant.subscription_plan||'Free'}</strong></p>
       {merchant.is_demo?<p>Demo accounts cannot make subscription payments.</p>:!authorized&&<p>A merchant owner or administrator can manage this subscription.</p>}
     </>}
     {billing&&billing.state!=='none'&&<section className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50 p-5 text-indigo-950">
       <h2 className="font-semibold">Stripe monthly support · {formatUSD(billing.amount_cents/100)} USD</h2>
       <p role="status">{billing.state==='starting'?'Checkout in progress. Reopen your support invoice to finish or cancel.':billing.state==='ending'?'Automatic renewal stopped.':billing.state==='attention'?'Payment needs attention. Contact support before paying again.':'Automatic renewal is on.'}</p>
       {billing.end&&<p>{billing.state==='active'?'Next billing date':'Paid through'} {new Date(billing.end).toLocaleString()}</p>}
       {['active','attention'].includes(billing.state)&&<button type="button" disabled={canceling} onClick={cancel} className="min-h-11 rounded-lg border border-indigo-700 bg-white px-4 font-semibold text-indigo-900">{canceling?'Checking with Stripe…':'Stop automatic renewal'}</button>}
     </section>}
     {!plans.length&&!error&&<p>No support plans are currently available.</p>}
     <div className={plans.length===1?'max-w-xl':'grid gap-5 sm:grid-cols-2'}>
       {plans.map(plan=>{
         const renew=merchant?.subscription_plan===plan.plan_id;
         return <section key={plan.plan_id} className="flex flex-col gap-4 rounded-2xl border border-slate-200 p-5 shadow-sm">
           <h2 className="text-xl font-semibold">{plan.name}</h2>
           {plan.description&&<p className="whitespace-pre-line text-sm text-slate-700">{plan.description}</p>}
           <div><strong className="text-3xl">{formatUSD(plan.price_monthly)}</strong> USD / month
             {plan.price_monthly>0&&<div className="mt-1 text-sm text-slate-600"><DUCPrice usd={plan.price_monthly} estimateOnly/></div>}
           </div>
           <ul className="flex-1 space-y-2">{plan.features.filter(f=>f.included).map((f,i)=><li key={i} className="flex gap-2"><CheckCircle2 className="mt-0.5 size-5 shrink-0 text-teal-700"/>{f.text}</li>)}</ul>
           {plan.price_monthly>0?<Button className="min-h-12 w-full bg-blue-700 text-white hover:bg-blue-800" disabled={!!busy||!authorized||!['starting','none'].includes(billing?.state)||billing?.state==='starting'&&billing.plan!==plan.plan_id} onClick={()=>checkout(plan)}>
             {busy===plan.plan_id?'Preparing invoice…':billing?.state==='starting'?(billing.plan===plan.plan_id?'Resume checkout':'Checkout in progress'):billing?.state==='ending'?'Paid period in progress':billing?.state==='active'?'Renews automatically':renew?'Renew plan':'Choose plan'}
           </Button>:<p className="text-sm">Contact your administrator about free plan eligibility.</p>}
         </section>;
       })}
     </div>
   </>}
 </main>;
}
