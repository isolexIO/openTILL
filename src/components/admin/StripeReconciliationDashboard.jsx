import React, { useCallback, useEffect, useState } from 'react';

// Embed in an existing platform-admin-only route. Server endpoints enforce auth.
export default function StripeReconciliationDashboard() {
  const [status,setStatus]=useState('open');
  const [merchant,setMerchant]=useState('');
  const [filter,setFilter]=useState('');
  const [page,setPage]=useState(0);
  const [data,setData]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const limit=25;
  const load=useCallback(async(signal)=>{
    setLoading(true);setError('');
    const params=new URLSearchParams({status,limit:String(limit),offset:String(page*limit)});
    if(filter)params.set('merchant_id',filter);
    try {
      const response=await fetch(`/api/admin/stripe/reconciliation-dashboard?${params}`,{
        credentials:'include',headers:{Accept:'application/json'},signal
      });
      if(!response.ok)throw new Error(response.status===401||response.status===403?'Administrator login required':`Request failed (${response.status})`);
      const json=await response.json();
      if(!signal?.aborted)setData(json);
    } catch(e) {if(e.name!=='AbortError')setError(e.message)}
    finally {if(!signal?.aborted)setLoading(false)}
  },[status,filter,page]);
  useEffect(()=>{const controller=new AbortController();load(controller.signal);return()=>controller.abort()},[load]);
  const submit=(e)=>{e.preventDefault();setPage(0);setFilter(merchant.trim())};
  const date=value=>value?new Date(value).toLocaleString():'Not yet';
  return <section aria-label="Stripe reconciliation" style={{padding:24,maxWidth:1300,margin:'auto'}}>
    <h1>Stripe payment reconciliation</h1>
    <p>Read-only investigation dashboard. No refunds, captures, or order-state changes.</p>
    <p><strong>Last completed:</strong> {date(data?.job?.last_completed_at)} · <strong>Last checked:</strong> {data?.job?.last_checked ?? 'Unknown'} · <strong>Worker error:</strong> {data?.job?.last_error || 'None reported'}</p>
    <form onSubmit={submit} style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:18}}>
      <label>Status <select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="open">Needs review</option><option value="resolved">Resolved</option><option value="all">All</option></select></label>
      <label>Merchant ID <input value={merchant} onChange={e=>setMerchant(e.target.value)} placeholder="Filter merchant" /></label>
      <button type="submit">Apply filter</button><button type="button" onClick={()=>load()}>Refresh</button>
    </form>
    {error&&<p role="alert" style={{color:'crimson'}}>{error}</p>}
    {loading&&<p>Loading findings…</p>}
    {!loading&&data&&<><p>{data.total} findings · page {page+1}</p>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse'}}>
        <thead><tr>{['Order','Merchant','Payment intent','Finding','Stripe','Local','Last checked'].map(x=><th key={x} scope="col" style={{padding:10,textAlign:'left',borderBottom:'1px solid #777'}}>{x}</th>)}</tr></thead>
        <tbody>{data.findings.map(f=><tr key={f.order_id}>{[f.order_id,f.merchant_id,f.payment_intent_id,f.reconciliation_status,f.stripe_status||'Unknown',f.local_payment_status,date(f.last_checked_at)].map((v,i)=><td key={i} style={{padding:10,borderBottom:'1px solid #555'}}>{v}</td>)}</tr>)}</tbody>
      </table></div>
      {data.findings.length===0&&<p>No findings for this filter.</p>}
      <div style={{display:'flex',gap:12,marginTop:16}}><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><button disabled={(page+1)*limit>=data.total} onClick={()=>setPage(p=>p+1)}>Next</button></div>
    </>}
  </section>;
}
