import React,{useEffect,useState} from 'react';

// Read-only merchant view. Does not imply activation or provide purchase controls.
export default function ChipsModuleManager({merchantId}){
 const [state,setState]=useState({loading:true,error:'',items:[]});
 useEffect(()=>{
  if(!merchantId){setState({loading:false,error:'Select a merchant',items:[]});return;}
  const abort=new AbortController();
  setState({loading:true,error:'',items:[]});
  fetch(`/api/merchant/chips/permissions?merchant_id=${encodeURIComponent(merchantId)}`,{
   credentials:'include',cache:'no-store',signal:abort.signal
  }).then(async r=>{if(!r.ok)throw new Error(`Unable to load modules (${r.status})`);return r.json()})
   .then(data=>setState({loading:false,error:'',items:data.permissions||[]}))
   .catch(e=>{if(!abort.signal.aborted)setState({loading:false,error:e.message,items:[]})});
  return()=>abort.abort();
 },[merchantId]);
 return <section aria-label="Merchant Chips"><h2>Chips modules</h2>
  <p>Module permissions are informational. Integrations are not yet activated.</p>
  {state.loading?<p>Loading modules…</p>:state.error?<p role="alert">{state.error}</p>:
   <ul>{state.items.map(item=><li key={item.chip_id}>
    <strong>{item.name}</strong>: {item.entitlement_active?'Entitlement recorded':'No active entitlement'}
    {' · '}{item.feature_enabled?'Enabled':'Integration unavailable'}
   </li>)}</ul>}
 </section>;
}
