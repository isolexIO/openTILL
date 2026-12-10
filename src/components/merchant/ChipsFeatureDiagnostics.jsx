import React,{useEffect,useState} from 'react';

// Read-only authenticated merchant feature checks. No activation or writes.
const chipIds=['online_ordering','kitchen_display','customer_display','stripe_payments',
 'paypal','solana_pay','doordash','uber_eats','external_terminals','ai_website_generator'];
export default function ChipsFeatureDiagnostics({merchantId}){
 const [state,setState]=useState({loading:false,items:[],error:''});
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  if(!merchantId){setState({loading:false,items:[],error:'Merchant session required'});return;}
  const abort=new AbortController();
  setState({loading:true,items:[],error:''});
  (async()=>{
   const items=[];
   for(const chipId of chipIds){
    const url=`/api/merchant/chips/feature-check?merchant_id=${encodeURIComponent(merchantId)}&chip_id=${encodeURIComponent(chipId)}`;
    const response=await fetch(url,{credentials:'include',cache:'no-store',signal:abort.signal});
    if(!response.ok)throw new Error(`Permission check failed (${response.status})`);
    const result=await response.json();
    items.push({chipId,allowed:result.allowed===true,reason:String(result.reason||'unspecified')});
   }
   if(!abort.signal.aborted)setState({loading:false,items,error:''});
  })().catch(error=>{
   if(!abort.signal.aborted)setState({loading:false,items:[],error:error.message});
  });
  return()=>abort.abort();
 },[merchantId,revision]);
 return <section aria-label="Chips feature diagnostics">
  <h2>Feature diagnostics</h2>
  <p>Checks server-side authorization and integration readiness. Does not enable a Chip.</p>
  <button type="button" disabled={state.loading||!merchantId} onClick={()=>setRevision(v=>v+1)}>Run checks</button>
  {state.loading&&<p role="status">Checking feature permissions…</p>}
  {state.error&&<p role="alert">{state.error}</p>}
  {!state.loading&&!state.error&&<ul>{state.items.map(item=>
   <li key={item.chipId}><strong>{item.chipId.replaceAll('_',' ')}</strong>:
    {' '}{item.allowed?'Allowed':'Not available'} ({item.reason})</li>
  )}</ul>}
 </section>;
}
