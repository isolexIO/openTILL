import {NorthBrand} from '@/components/payment/NorthLogo';
import NorthPaymentReversal from '@/components/payment/NorthPaymentReversal';
import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
const money=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(v)||0);
export default function NorthPaymentReport({merchantId}){
 return <NorthPaymentReportView key={merchantId||'unlinked'} merchantId={merchantId}/>;
}
function NorthPaymentReportView({merchantId}){
 const [days,setDays]=useState(30),[page,setPage]=useState(1),[data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
 const [paymentUser,setPaymentUser]=useState(null);
 useEffect(()=>{let active=true;openTILL.auth.me().then(user=>{if(active)setPaymentUser(user);}).catch(()=>{if(active)setPaymentUser(null);});return()=>{active=false;};},[merchantId]);
 const reversalStatus=(attemptId,result)=>setData(current=>current?{...current,items:current.items.map(attempt=>{
  if(attempt.id!==attemptId)return attempt;
  const states={dispatching:'reversal_pending',uncertain:'reversal_uncertain',declined:'reversal_declined',needs_attention:'reversal_pending',reversed:'reversed'};
  return {...attempt,reversal_status:result.status,state:states[result.status]||attempt.state,local_paid:result.status==='reversed'?false:attempt.local_paid};
 })}:current);
 useEffect(()=>{
  let active=true;
  setData(null);setError('');
  if(!merchantId){setBusy(false);return;}
  setBusy(true);
  openTILL.functions.invoke('getNorthPaymentReport',{merchant_id:merchantId,days,page})
   .then(({data:r})=>{if(active){if(r?.success!==true)throw new Error('North report could not be loaded');setData(r);}})
   .catch(e=>{if(active){setData(null);setError(e.response?.data?.error||e.message||'North report could not be loaded');}})
   .finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[merchantId,days,page,refresh]);
 return <section className="space-y-4"><div className="flex flex-wrap items-center gap-3 justify-between"><h2 className="text-lg font-semibold"><NorthBrand>Payment reporting</NorthBrand></h2><div className="flex items-center gap-2"><label className="text-sm">Period <select className="border rounded bg-white text-gray-900 p-2 ml-1" value={days} onChange={e=>{setDays(Number(e.target.value));setPage(1);}}>{[7,30,90,365].map(d=><option value={d} key={d}>Last {d} days</option>)}</select></label><Button variant="outline" disabled={busy||!merchantId} onClick={()=>setRefresh(value=>value+1)}>Refresh</Button></div></div>{error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}{busy&&<p role="status">Loading report…</p>}{data&&<><div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[['Checkout attempts',data.summary.attempts],['Verified approvals',data.summary.approved],['Gross approved',money(data.summary.approved_amount)],['Needs reconciliation',data.summary.needs_reconciliation]].map(([label,value])=><div key={label} className="border rounded-lg p-3 bg-white text-gray-900"><p className="text-sm text-gray-600">{label}</p><p className="text-2xl font-bold">{value}</p></div>)}</div><p className="text-xs text-gray-600 dark:text-gray-300">openTILL-recorded North attempts, based on server verification. Gross approvals exclude fees, refunds and settlement adjustments. North Hub remains the source for deposits and settlement statements. No payment is marked paid by this report.</p><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Date (UTC)','Order / invoice','Amount','North status','Local record','Reference','Payment reversal'].map(h=><th key={h} className="p-2 whitespace-nowrap">{h}</th>)}</tr></thead><tbody>{data.items.map(a=><tr key={a.id} className="border-t"><td className="p-2 whitespace-nowrap">{new Date(a.created_at).toISOString().slice(0,19).replace('T',' ')}</td><td className="p-2 font-mono text-xs">{a.target_key}<br/><span className="text-gray-500">{a.id}</span></td><td className="p-2 whitespace-nowrap">{money(a.amount)}</td><td className="p-2">{a.state}{a.needs_reconciliation&&<span className="block text-amber-800 dark:text-amber-200 font-semibold">Reconcile</span>}</td><td className="p-2">{a.state==='reversed'?'Payment reversed':a.local_paid?'Paid':'Not recorded paid'}</td><td className="p-2 font-mono text-xs">{a.receipt_reference||'—'}</td><td className="p-2"><NorthPaymentReversal user={paymentUser} merchantId={merchantId} attempt={a} preview={openTILL.auth.isMerchantPreview?.()===true} onStatus={result=>reversalStatus(a.id,result)}/></td></tr>)}</tbody></table>{!data.items.length&&<p className="py-5 text-gray-600 dark:text-gray-300">No North payment attempts in this period.</p>}</div><div className="flex items-center gap-3"><Button variant="outline" disabled={busy||page<=1} onClick={()=>setPage(p=>p-1)}>Previous</Button><span className="text-sm">Page {page}</span><Button variant="outline" disabled={busy||page*50>=data.summary.attempts} onClick={()=>setPage(p=>p+1)}>Next</Button></div></>}</section>;
}
