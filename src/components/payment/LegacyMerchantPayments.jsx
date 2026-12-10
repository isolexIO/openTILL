import React,{useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';

const roles=new Set(['merchant_owner','merchant_admin','merchant_manager','super_admin','root_admin','admin']);
const fmt=n=>n==null?'—':String(n);

function OperationsReports({merchantId,adminMode}){
 const [trends,setTrends]=useState([]);
 const [lifecycle,setLifecycle]=useState(null);
 const [status,setStatus]=useState('all');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!adminMode)return;
  let active=true;
  const q=new URLSearchParams();if(merchantId)q.set('merchant_id',merchantId);
  fetch(`/api/admin/payment-insights/case-lifecycle?${q}`,{credentials:'include',cache:'no-store'})
   .then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||`Lifecycle unavailable (${r.status})`);return d})
   .then(d=>{if(active)setLifecycle(d.analytics)})
   .catch(e=>{if(active){setLifecycle(null);setError(e.message)}});
  fetch(`/api/admin/payment-insights/case-trends?${q}`,{credentials:'include',cache:'no-store'})
   .then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||`Trends unavailable (${r.status})`);return d})
   .then(d=>{if(active){setTrends(d.trends||[]);setError('')}})
   .catch(e=>{if(active)setError(e.message)});
  return()=>{active=false};
 },[merchantId,adminMode]);
 async function exportCases(){
  setBusy(true);setError('');
  try{
   const q=new URLSearchParams({status});if(merchantId)q.set('merchant_id',merchantId);
   const r=await fetch(`/api/admin/payment-insights/cases.csv?${q}`,{credentials:'include',cache:'no-store'});
   if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||`Export failed (${r.status})`)}
   const blob=await r.blob();const url=URL.createObjectURL(blob);
   const a=document.createElement('a');a.href=url;a.download='opentill-investigations.csv';
   document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 if(!adminMode)return null;
 return <section className="border rounded p-4 space-y-3" aria-label="Operational reporting">
  <h2 className="font-semibold">Operational reporting</h2>
  <div className="flex flex-wrap gap-2 items-center">
   <label>Export status <select className="border rounded p-2" value={status} onChange={e=>setStatus(e.target.value)}>
    {['all','open','investigating','resolved','dismissed'].map(x=><option key={x} value={x}>{x}</option>)}
   </select></label>
   <button className="border rounded px-3 py-2" type="button" disabled={busy} onClick={exportCases}>
    {busy?'Preparing…':'Export investigation CSV'}
   </button>
  </div>
  {error&&<p role="alert" className="text-red-600">{error}</p>}
  {lifecycle&&<div className="space-y-2">
   <h3 className="font-semibold">Case lifecycle and aging</h3>
   <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
    {[
     ['Active cases',lifecycle.active],
     ['Resolved cases',lifecycle.resolved],
     ['Median first resolution (minutes)',lifecycle.median_minutes_to_first_resolution??'N/A'],
     ['Active, no update ≥72h',lifecycle.aging_since_last_update?.over72h??0]
    ].map(([label,value])=><div key={label} className="border rounded p-2">
     <strong>{value}</strong><div className="text-sm">{label}</div></div>)}
   </div>
   <h3 className="font-semibold">Recorded status transitions</h3>
   <ul>{(lifecycle.transitions||[]).map(t=><li key={t.transition}>{t.transition}: {t.count}</li>)}</ul>
   <p className="text-sm text-slate-500">Resolution duration uses first resolved note for cases currently resolved. Aging uses last update; no Stripe settlement checks.</p>
  </div>}
  <div className="overflow-x-auto"><table className="w-full text-sm text-left">
   <thead><tr><th>Created month</th><th>Current status</th><th>Cases</th></tr></thead>
   <tbody>{trends.map(t=><tr className="border-t" key={`${t.month}:${t.status}`}>
    <td>{t.month}</td><td>{t.status}</td><td>{t.count}</td></tr>)}</tbody>
  </table></div>
  <p className="text-sm text-slate-500">Monthly cohorts grouped by current case status, not historical resolution events. CSV excludes investigation notes and is capped at 1,000 cases.</p>
 </section>;
}

export default function MerchantPayments(){
 const [merchantId,setMerchantId]=useState('');
 const [adminMode,setAdminMode]=useState(false);
 const [adminMerchants,setAdminMerchants]=useState([]);
 const [adminError,setAdminError]=useState('');
 const [summary,setSummary]=useState(null);
 const [orders,setOrders]=useState([]);
 const [exceptions,setExceptions]=useState([]);
 const [filter,setFilter]=useState('all');
 const [offset,setOffset]=useState(0);
 const [total,setTotal]=useState(0);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [revision,setRevision]=useState(0);
 const [exceptionOffset,setExceptionOffset]=useState(0);
 const [exceptionTotal,setExceptionTotal]=useState(0);
 const [exporting,setExporting]=useState(false);
 const [cases,setCases]=useState([]);
 const [caseOrder,setCaseOrder]=useState('');
 const [caseStatus,setCaseStatus]=useState('investigating');
 const [caseNote,setCaseNote]=useState('');
 const [caseSaving,setCaseSaving]=useState(false);
 const [adminCases,setAdminCases]=useState([]);
 const [adminCaseStatus,setAdminCaseStatus]=useState('all');
 const [adminCaseError,setAdminCaseError]=useState('');
 const [caseMetrics,setCaseMetrics]=useState(null);
 const [metricsError,setMetricsError]=useState('');

 const [assignmentDrafts,setAssignmentDrafts]=useState({});
 const [adminSaving,setAdminSaving]=useState('');
 async function assignCase(c){
  const assignee=(assignmentDrafts[c.id]??c.assigned_to??'').trim();
  const note=window.prompt('Reason for assignment change (required; do not enter card data):');
  if(!note?.trim())return;
  setAdminSaving(c.id);setAdminCaseError('');
  try{
   const r=await fetch('/api/merchant/payment-insights/cases',{method:'POST',credentials:'include',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({
     merchant_id:c.merchant_id,order_id:c.order_id,status:c.status,note,assigned_to:assignee
    })});
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw Error(data.error||`Assignment failed (${r.status})`);
   setRevision(x=>x+1);
  }catch(e){setAdminCaseError(e.message||'Assignment failed')}finally{setAdminSaving('')}
 }

 async function saveCase(e){
  e.preventDefault();if(!merchantId||!caseOrder||!caseNote.trim())return;
  setCaseSaving(true);setError('');
  try{
   const r=await fetch('/api/merchant/payment-insights/cases',{method:'POST',credentials:'include',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({merchant_id:merchantId,order_id:caseOrder,status:caseStatus,note:caseNote})});
   const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||`Case save failed (${r.status})`);
   setCaseNote('');setCaseOrder('');setRevision(x=>x+1);
  }catch(e){setError(e.message||'Unable to save case')}finally{setCaseSaving(false)}
 }

 async function exportExceptions(){
  if(!merchantId)return;
  setExporting(true);setError('');
  try{
   const r=await fetch(`/api/merchant/payment-insights/exceptions.csv?merchant_id=${encodeURIComponent(merchantId)}`,{credentials:'include',cache:'no-store'});
   if(!r.ok){const data=await r.json().catch(()=>({}));throw Error(data.error||`Export failed (${r.status})`)}
   const blob=await r.blob();const url=URL.createObjectURL(blob);
   const a=document.createElement('a');a.href=url;a.download='merchant-payment-exceptions.csv';
   document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
  }catch(e){setError(e.message||'Export failed')}finally{setExporting(false)}
 }

 useEffect(()=>{let active=true;
  openTILL.auth.me().then(user=>{
   if(!active)return;
   const id=String(user?.merchant_id||user?.profile?.merchant_id||user?.profile?.merchantId||'');
   if(!roles.has(user?.role))throw Error('Merchant authorization required');
   const elevated=['super_admin','root_admin','admin'].includes(user?.role);
   setAdminMode(elevated);
   if(/^[A-Za-z0-9_-]{1,100}$/.test(id))setMerchantId(id);
   else if(!elevated)throw Error('Merchant identity required');
   if(elevated){
    fetch('/api/admin/payment-insights/merchants',{credentials:'include',cache:'no-store'})
     .then(async r=>{const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'Unable to load merchant overview');return data})
     .then(data=>{if(active){setAdminMerchants(data.merchants||[]);setLoading(false)}})
     .catch(e=>{if(active){setAdminError(e.message);setLoading(false)}});
   }
  }).catch(e=>{if(active){setError(e.message||'Authentication required');setLoading(false)}});
  return()=>{active=false};
 },[]);
 useEffect(()=>{if(!adminMode)return;let active=true;
  const q=new URLSearchParams();
  if(merchantId)q.set('merchant_id',merchantId);
  fetch(`/api/admin/payment-insights/case-metrics?${q}`,{credentials:'include',cache:'no-store'})
   .then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||`Metrics failed (${r.status})`);return d})
   .then(d=>{if(active){setCaseMetrics(d.metrics);setMetricsError('')}})
   .catch(e=>{if(active){setCaseMetrics(null);setMetricsError(e.message)}});
  return()=>{active=false};
 },[adminMode,merchantId,revision]);
 useEffect(()=>{if(!adminMode)return;let active=true;
  const q=new URLSearchParams({status:adminCaseStatus});
  if(merchantId)q.set('merchant_id',merchantId);
  fetch(`/api/admin/payment-insights/cases?${q}`,{credentials:'include',cache:'no-store'})
   .then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||`Case queue failed (${r.status})`);return d})
   .then(d=>{if(active){setAdminCases(d.cases||[]);setAdminCaseError('')}})
   .catch(e=>{if(active)setAdminCaseError(e.message)});
  return()=>{active=false};
 },[adminMode,merchantId,adminCaseStatus,revision]);
 useEffect(()=>{if(!merchantId)return;let active=true;const abort=new AbortController();
  async function load(){setLoading(true);setError('');try{
   const q=encodeURIComponent(merchantId);
   const get=async path=>{const r=await fetch(path,{credentials:'include',cache:'no-store',signal:abort.signal});
    const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||`Request failed (${r.status})`);return data};
   const [s,h,e,c]=await Promise.all([
    get(`/api/merchant/payment-insights/summary?merchant_id=${q}`),
    get(`/api/merchant/payments?merchant_id=${q}&payment_status=${filter}&limit=25&offset=${offset}`),
    get(`/api/merchant/payment-insights/exceptions?merchant_id=${q}&limit=25&offset=${exceptionOffset}`),
    get(`/api/merchant/payment-insights/cases?merchant_id=${q}`)
   ]);
   if(active){setSummary(s);setOrders(h.orders||[]);setTotal(h.total||0);setExceptions(e.exceptions||[]);setExceptionTotal(e.total||0);setCases(c.cases||[])}
  }catch(e){if(active&&e.name!=='AbortError')setError(e.message)}finally{if(active)setLoading(false)}}
  load();return()=>{active=false;abort.abort()};
 },[merchantId,filter,offset,exceptionOffset,revision]);
 return <main className="p-6 max-w-6xl mx-auto space-y-5">
  <h1 className="text-2xl font-semibold">Merchant Payments</h1>
  {adminMode&&<section className="border rounded p-4" aria-label="Platform merchant payment overview">
   <h2 className="font-semibold mb-2">Platform merchant overview (local records)</h2>
   {adminError&&<p role="alert">{adminError}</p>}
   <label>Review merchant <select className="border rounded p-2 ml-2" value={merchantId}
    onChange={e=>{setMerchantId(e.target.value);setOffset(0);setExceptionOffset(0)}}>
    <option value="">Select a merchant</option>
    {adminMerchants.map(m=><option key={m.merchant_id} value={m.merchant_id}>{m.merchant_id} · {m.exception_count} exceptions · {m.total_orders} orders</option>)}
   </select></label>
   <p className="text-sm text-slate-500 mt-2">Maximum 100 merchants. Read-only diagnostic counts; no Stripe reconciliation performed.</p>
  </section>}
  <OperationsReports merchantId={merchantId} adminMode={adminMode}/>
  {adminMode&&<section className="border rounded p-4 space-y-3" aria-label="Operations reconciliation overview">
   <h2 className="font-semibold">Operations overview</h2>
   {metricsError&&<p role="alert" className="text-red-600">{metricsError}</p>}
   {caseMetrics&&<div className="grid grid-cols-2 md:grid-cols-4 gap-3">
    {[
     ['All investigations',caseMetrics.total],
     ['Open',caseMetrics.open_count],
     ['Investigating',caseMetrics.investigating_count],
     ['Resolved',caseMetrics.resolved_count],
     ['Dismissed',caseMetrics.dismissed_count],
     ['Active unassigned',caseMetrics.unassigned_active],
     ['Active, no update in 48h',caseMetrics.active_over_48h]
    ].map(([label,value])=><div key={label} className="border rounded p-3">
     <div className="text-xl font-semibold">{value??0}</div>
     <div className="text-sm text-slate-500">{label}</div>
    </div>)}
   </div>}
   <p className="text-sm text-slate-500">Metrics cover all matching local case records, independent of the queue limit. Age measures time since last case update. This is not Stripe settlement verification.</p>
  </section>}
  {adminMode&&<section className="border rounded p-4 space-y-2" aria-label="Administrative investigation queue">
   <h2 className="font-semibold">Investigation queue and assignment</h2>
   <label>Status <select className="border rounded p-2" value={adminCaseStatus}
    onChange={e=>setAdminCaseStatus(e.target.value)}>
    {['all','open','investigating','resolved','dismissed'].map(x=><option key={x} value={x}>{x}</option>)}
   </select></label>
   {adminCaseError&&<p role="alert" className="text-red-600">{adminCaseError}</p>}
   {adminCases.length===0?<p>No cases match these filters.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm">
    <thead><tr><th>Merchant</th><th>Order</th><th>Status</th><th>Notes</th><th>Assignee ID</th><th>Action</th></tr></thead>
    <tbody>{adminCases.map(c=><tr key={c.id} className="border-t">
     <td>{c.merchant_id}</td><td>{c.order_id}</td><td>{c.status}</td><td>{c.note_count}</td>
     <td><input aria-label={`Assignee for ${c.order_id}`} className="border rounded p-1"
      value={assignmentDrafts[c.id]??c.assigned_to??''}
      onChange={e=>setAssignmentDrafts(d=>({...d,[c.id]:e.target.value}))} maxLength={120}/></td>
     <td><button type="button" className="border rounded px-2 py-1"
      disabled={adminSaving===c.id} onClick={()=>assignCase(c)}>Save assignment</button></td>
    </tr>)}</tbody>
   </table></div>}
   <p className="text-sm text-slate-500">Up to 200 matching cases; narrow by merchant/status if necessary. Assignee is an identifier, not an independently verified user directory entry.</p>
  </section>}
  <p className="text-sm text-slate-500">Local payment records only. This view does not confirm Stripe settlement, payouts, or refund eligibility.</p>
  {merchantId&&<button type="button" className="border rounded px-3 py-2" onClick={()=>setRevision(x=>x+1)}>Refresh records</button>}
  {error&&<p role="alert" className="text-red-600">{error}</p>}
  {loading&&<p role="status">Loading payment records…</p>}
  {!merchantId&&adminMode&&<p>Select a merchant to review payment history and exceptions.</p>}
  {summary&&merchantId&&<section aria-label="Payment status counts" className="border rounded p-4">
   <h2 className="font-semibold mb-2">Order payment status</h2>
   <div className="flex flex-wrap gap-4">{Object.entries(summary.counts_by_status||{}).map(([status,count])=><div key={status}><strong>{count}</strong> {status}</div>)}</div>
   <p className="mt-2">Paid orders missing valid Stripe references: <strong>{summary.paid_missing_valid_stripe_reference}</strong></p>
  </section>}
  {merchantId&&<section className="border rounded p-4"><h2 className="font-semibold mb-3">Payment history</h2>
   <label>Payment status <select className="border rounded p-1" value={filter} onChange={e=>{setFilter(e.target.value);setOffset(0)}}>
    {['all','paid','unpaid','pending','failed','refunded'].map(x=><option key={x} value={x}>{x}</option>)}
   </select></label>
   <div className="overflow-x-auto"><table className="w-full text-left text-sm mt-3"><thead><tr><th>Order</th><th>Status</th><th>Total</th><th>Created</th></tr></thead><tbody>
    {orders.map(o=><tr key={o.order_id} className="border-t"><td>{o.order_id}</td><td>{o.payment_status}</td><td>{fmt(o.total)}</td><td>{fmt(o.created_date)}</td></tr>)}
   </tbody></table></div>
   <div className="flex gap-3 mt-3"><button type="button" disabled={offset===0} onClick={()=>setOffset(x=>Math.max(0,x-25))}>Previous</button>
   <span>{total?`${offset+1}–${Math.min(offset+25,total)} of ${total}`:'0 results'}</span>
   <button type="button" disabled={offset+25>=total} onClick={()=>setOffset(x=>x+25)}>Next</button></div>
  </section>}
  {merchantId&&<section className="border rounded p-4"><h2 className="font-semibold mb-2">Local record exceptions</h2>
   <button type="button" className="border rounded px-3 py-2" disabled={exporting||!merchantId} onClick={exportExceptions}>
    {exporting?'Preparing export…':'Export exceptions CSV (up to 1,000)'}
   </button>
   {exceptions.length===0?<p>No exceptions on this page.</p>:<ul className="space-y-2">{exceptions.map(e=><li key={e.order_id} className="border-t py-2"><strong>{e.order_id}</strong>: {e.reason}</li>)}</ul>}
   <div className="flex gap-3 mt-3">
    <button type="button" disabled={exceptionOffset===0} onClick={()=>setExceptionOffset(x=>Math.max(0,x-25))}>Previous</button>
    <span>{exceptionTotal?`${exceptionOffset+1}–${Math.min(exceptionOffset+25,exceptionTotal)} of ${exceptionTotal}`:'0 results'}</span>
    <button type="button" disabled={exceptionOffset+25>=exceptionTotal} onClick={()=>setExceptionOffset(x=>x+25)}>Next</button>
   </div>
   <p className="text-sm text-slate-500 mt-3">Exceptions are not proof of an incorrect charge. Investigate against Stripe before making changes.</p>
  </section>}
  {merchantId&&<section className="border rounded p-4 space-y-3" aria-label="Exception investigations">
   <h2 className="font-semibold">Investigation notes and review status</h2>
   <p className="text-sm text-slate-500">Review metadata only. Saving a case does not change order or Stripe payment status.</p>
   <form onSubmit={saveCase} className="flex flex-wrap gap-2 items-center">
    <label>Order <select className="border rounded p-2" value={caseOrder} onChange={e=>setCaseOrder(e.target.value)} required>
     <option value="">Select exception</option>
     {exceptions.map(x=><option key={x.order_id} value={x.order_id}>{x.order_id}</option>)}
    </select></label>
    <label>Status <select className="border rounded p-2" value={caseStatus} onChange={e=>setCaseStatus(e.target.value)}>
     {['open','investigating','resolved','dismissed'].map(x=><option key={x} value={x}>{x}</option>)}
    </select></label>
    <label>Note <input className="border rounded p-2" value={caseNote} maxLength={1000} required
     onChange={e=>setCaseNote(e.target.value)} placeholder="Investigation findings (no card data)" /></label>
    <button type="submit" className="border rounded px-3 py-2" disabled={caseSaving||!caseOrder||!caseNote.trim()}>
     {caseSaving?'Saving…':'Save investigation'}
    </button>
   </form>
   {cases.length===0?<p>No investigations recorded.</p>:<ul className="space-y-2">
    {cases.map(c=><li className="border-t py-2" key={c.id}><strong>{c.order_id}</strong> · {c.status}
     <span className="text-sm text-slate-500"> · {c.history?.length||0} notes</span>
     <details><summary>Review history</summary><ul>
      {(c.history||[]).map((h,i)=><li key={i}>{h.at}: {h.status} · {h.note}</li>)}
     </ul></details></li>)}
   </ul>}
  </section>}
 </main>
}
