import React,{useState} from 'react';
import ChipsDashboardLink from './ChipsDashboardLink.jsx';

// Mount inside an existing authenticated merchant page, passing merchantId
// from the trusted session. Not a replacement for app navigation.
export default function ChipsAccessPanel({merchantId}){
 const [chipId,setChipId]=useState('kitchen_display');
 const [result,setResult]=useState(null);
 const [loading,setLoading]=useState(false);
 const chips=['online_ordering','kitchen_display','customer_display',
  'stripe_payments','paypal','solana_pay','doordash','uber_eats',
  'external_terminals','ai_website_generator'];
 async function check(){
  if(!merchantId)return;
  setLoading(true);setResult(null);
  try{
   const response=await fetch(`/api/merchant/${encodeURIComponent(merchantId)}/chips/${chipId}/access`,
    {credentials:'include',cache:'no-store'});
   const data=await response.json();
   setResult({allowed:response.ok&&data.authorized===true,reason:data.reason||data.error||'Access permitted'});
  }catch(error){setResult({allowed:false,reason:'Network error'});}
  finally{setLoading(false)}
 }
 return <section aria-label="Chips access management">
  <ChipsDashboardLink merchantId={merchantId}/>
  <label>Check integration permission
   <select value={chipId} onChange={e=>{setChipId(e.target.value);setResult(null)}}>
    {chips.map(id=><option key={id} value={id}>{id.replaceAll('_',' ')}</option>)}
   </select>
  </label>
  <button type="button" disabled={!merchantId||loading} onClick={check}>
   {loading?'Checking…':'Check access'}
  </button>
  {result&&<p role="status">{result.allowed?'Permission verified':'Unavailable'}: {result.reason}</p>}
  <p>Permission verification does not activate integrations.</p>
 </section>;
}
