import React,{useEffect,useState} from 'react';
const chips=['online_ordering','kitchen_display','customer_display','stripe_payments',
 'paypal','solana_pay','doordash','uber_eats','external_terminals','ai_website_generator'];
export default function ChipsConfigurationPreview({merchantId}){
 const [chipId,setChipId]=useState('kitchen_display');
 const [data,setData]=useState(null);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(false);
 useEffect(()=>{
  if(!merchantId){setData(null);setError('Merchant session required');return;}
  const controller=new AbortController();
  setLoading(true);setData(null);setError('');
  fetch(`/api/merchant/chips/configuration-preview?merchant_id=${encodeURIComponent(merchantId)}&chip_id=${encodeURIComponent(chipId)}`,{
   credentials:'include',cache:'no-store',signal:controller.signal
  }).then(async response=>{
   if(!response.ok)throw new Error(`Configuration preview unavailable (${response.status})`);
   return response.json();
  }).then(result=>{if(!controller.signal.aborted)setData(result);})
   .catch(err=>{if(!controller.signal.aborted)setError(err.message);})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[merchantId,chipId]);
 return <section aria-label="Chip configuration preview">
  <h2>Module configuration preview</h2>
  <label>Chip <select value={chipId} onChange={e=>setChipId(e.target.value)}>
   {chips.map(id=><option value={id} key={id}>{id.replaceAll('_',' ')}</option>)}
  </select></label>
  {loading&&<p role="status">Checking configuration readiness…</p>}
  {error&&<p role="alert">{error}</p>}
  {data&&!loading&&<div>
   <p>Authorization: {data.entitlement_and_readiness?.allowed?'Ready for further integration':'Not ready'}</p>
   <p>Reason: {data.entitlement_and_readiness?.reason||'unspecified'}</p>
   <p>Activation: unavailable until integration-specific validation is implemented.</p>
  </div>}
 </section>;
}
