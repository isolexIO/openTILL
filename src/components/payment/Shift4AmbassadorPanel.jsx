import {useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {SHIFT4_DEALER_URL} from '../../../shared/card-gateway-policy';
import CardApplicationForm,{cardButton,cardPanel,paymentError} from './CardApplicationForm';
import CardApplications from './CardApplications';
export default function Shift4AmbassadorPanel(){
 const [kind,setKind]=useState('ambassador_dealer'),cache=useQueryClient();
 const q=useQuery({queryKey:['card-gateways'],queryFn:async()=>{const {data}=await openTILL.functions.invoke('getCardGateways',{});return data;},staleTime:15000,refetchInterval:30000});
 const enabled=!q.isError&&q.data?.gateways?.find(p=>p.id==='shift4')?.enabled===true;
 return <div className="space-y-6">
  <section className={cardPanel}>
   <div className="flex flex-wrap items-start justify-between gap-4">
    <div><p className="text-xs font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300">Your own Shift4 dealer account</p><h2 className="mt-2 text-2xl font-bold">Submit directly to Shift4</h2><p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">Use your issued dealer login to prepare and send your merchant applications in Shift4. You do not need to send each application through openTILL first.</p></div>
    <a href={SHIFT4_DEALER_URL} className={cardButton}>Log in to Shift4 Dealer portal ↗</a>
   </div>
   <ol className="mt-6 grid list-inside list-decimal gap-4 text-sm md:grid-cols-3">
    <li className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800"><strong>Sign in with your account.</strong><p className="mt-2 leading-relaxed text-slate-600 dark:text-slate-300">The link takes you to dealer-portal.shift4.com. Shift4 issues your login and controls your submission permissions.</p></li>
    <li className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800"><strong>Create the merchant application.</strong><p className="mt-2 leading-relaxed text-slate-600 dark:text-slate-300">Complete the required business and processing details in Shift4. Confirm the dealer attribution there before submitting.</p></li>
    <li className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800"><strong>Submit and track it in Shift4.</strong><p className="mt-2 leading-relaxed text-slate-600 dark:text-slate-300">Follow any requests from Shift4 and coordinate approved devices with openTILL. A submitted application does not activate a POS payment connection.</p></li>
   </ol>
   <p className="mt-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">The official portal opens in this browser tab and requires a separate Shift4 sign-in. Save any openTILL drafts before leaving. North applications continue to use your assigned AppSubmit profile in the North AppSubmit &amp; residuals tab.</p>
  </section>
  <details className={cardPanel}>
   <summary className="cursor-pointer text-lg font-bold">Need dealer access or application help?</summary>
   <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">Send a setup or support request to Super Admin. This does not create a Shift4 account or submit an application to Shift4. Your signed-in ambassador account is attached automatically.</p>
   <div className="my-5 flex flex-wrap gap-2" role="group" aria-label="Shift4 support request type">{[['ambassador_dealer','Request dealer access'],['merchant_processing','Application help']].map(([value,label])=><button type="button" key={value} aria-pressed={kind===value} onClick={()=>setKind(value)} className={kind===value?cardButton:'rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800'}>{label}</button>)}</div>
   {q.isLoading?<p>Loading availability…</p>:q.isError?<p role="alert">{paymentError(q.error)}</p>:enabled?<CardApplicationForm key={kind} kind={kind} supportRequest onSubmitted={()=>cache.invalidateQueries({queryKey:['card-applications']})}/>:<p className="rounded-lg bg-amber-50 p-4 text-amber-950">Super Admin has paused new openTILL Shift4 setup requests. Existing requests remain visible below. Your issued dealer account is managed by Shift4.</p>}
  </details>
  <section className="space-y-3"><h3 className="text-lg font-bold">Your openTILL setup &amp; support requests</h3><p className="text-sm text-slate-600 dark:text-slate-300">These are internal openTILL requests. Check the Shift4 portal for the status of applications you submitted there.</p><CardApplications/></section>
 </div>;
}
