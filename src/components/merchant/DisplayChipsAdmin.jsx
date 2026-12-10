import React,{useCallback,useEffect,useState} from 'react';

// Read-only consolidated administration view for the two display Chips.
// merchantId must come from the authenticated merchant context.
const modules=[
 {id:'kitchen_display',name:'Kitchen Display',actions:'kitchen_start, kitchen_complete'},
 {id:'customer_display',name:'Customer Display',actions:'mark_sent, approve'}
];
export default function DisplayChipsAdmin({merchantId}){
 const [data,setData]=useState({loading:false,error:'',permissions:[]});
 const [revision,setRevision]=useState(0);
 const refresh=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{
  if(!merchantId){setData({loading:false,error:'Select a merchant',permissions:[]});return;}
  const abort=new AbortController();
  setData(s=>({...s,loading:true,error:''}));
  fetch(`/api/merchant/chips/permissions?merchant_id=${encodeURIComponent(merchantId)}`,{
   credentials:'include',cache:'no-store',signal:abort.signal
  }).then(async response=>{
   if(!response.ok)throw new Error(`Unable to load permissions (${response.status})`);
   return response.json();
  }).then(result=>{
   if(!abort.signal.aborted)setData({loading:false,error:'',permissions:Array.isArray(result.permissions)?result.permissions:[]});
  }).catch(error=>{
   if(!abort.signal.aborted)setData({loading:false,error:error.message,permissions:[]});
  });
  return()=>abort.abort();
 },[merchantId,revision]);
 return <section aria-label="Display Chips administration">
  <h2>Display module administration</h2>
  <p>Entitlement status is informational. POS enforcement is controlled separately on the server.</p>
  <button type="button" disabled={!merchantId||data.loading} onClick={refresh}>Refresh permissions</button>
  {data.loading&&<p role="status">Loading display modules…</p>}
  {data.error&&<p role="alert">{data.error}</p>}
  {!data.loading&&!data.error&&<ul>{modules.map(module=>{
   const item=data.permissions.find(p=>p.chip_id===module.id);
   return <li key={module.id}>
    <h3>{module.name}</h3>
    <p>Protected actions: {module.actions}</p>
    <p>Entitlement: {item?.entitlement_active?'Recorded as active':'Not active'}</p>
    <p>Integration: {item?.feature_enabled?'Reported enabled':'Not reported enabled'}</p>
    <p>Reason: {item?.reason||'No status returned'}</p>
   </li>;
  })}</ul>}
 </section>;
}
