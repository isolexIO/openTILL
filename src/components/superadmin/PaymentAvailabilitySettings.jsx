import {useEffect,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {PAYMENT_AVAILABILITY_QUERY_KEY} from '@/hooks/usePaymentAvailability';

export default function PaymentAvailabilitySettings(){
 const queryClient=useQueryClient();
 const [form,setForm]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function load(){setError('');try{const {data}=await openTILL.functions.invoke('getPaymentAvailability',{});setForm(data);}catch(e){setError(e.response?.data?.error||'Payment availability could not be loaded.');}}
 useEffect(()=>{load();},[]);
 async function save(){if(!form)return;setBusy(true);setError('');setNotice('');try{const {data}=await openTILL.functions.invoke('savePaymentAvailability',{card:form.card,ebt:form.ebt,version:form.version});setForm(data);queryClient.setQueryData(PAYMENT_AVAILABILITY_QUERY_KEY,data);await queryClient.invalidateQueries({queryKey:PAYMENT_AVAILABILITY_QUERY_KEY});setNotice('Payment availability saved. Public pages and checkout now use these settings.');}catch(e){setError(e.response?.data?.error||'Payment availability could not be saved.');}finally{setBusy(false);}}
 return <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
  <div><h2 className="text-xl font-bold">Payment availability</h2><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Set the launch status for North card processing and EBT. Use the Payment gateways switches above to control merchant setup visibility.</p></div>
  <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100"><strong>Solana Pay</strong> requires its platform gateway switch to be enabled and the merchant to configure its receiving wallet and accepted tokens. Payments still require on-chain verification.</div>
  {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  {notice&&<p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">{notice}</p>}
  {form?<><div className="grid gap-4 sm:grid-cols-2">{[['card','North credit / debit cards'],['ebt','EBT / SNAP']].map(([key,label])=><label key={key} className="space-y-2 text-sm font-semibold"><span>{label}</span><select className="block w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-white" value={form[key]} disabled={busy} onChange={e=>setForm(old=>({...old,[key]:e.target.value}))}><option value="coming_soon">Coming soon — unavailable for payment</option><option value="available">Available — requires merchant approval and setup</option></select></label>)}</div>
  <p className="text-sm text-slate-600 dark:text-slate-300">North Coming soon prevents new North payments and pauses North automatic billing. PayPal is managed per merchant below and requires its active Chip. Existing payment confirmations remain available for reconciliation. Selecting Available does not certify North, configure a terminal, or activate an EBT provider.</p>
  <div className="flex flex-wrap gap-3"><Button disabled={busy} onClick={save}>{busy?'Saving…':'Save payment availability'}</Button><Button variant="outline" disabled={busy} onClick={load}>Reload</Button></div></>:<p className="text-sm">Loading payment availability…</p>}
 </section>;
}
