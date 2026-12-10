import React,{useState} from 'react';

// Platform-admin-only UI. Server remains authoritative for authorization.
// Manual records are NOT NFT ownership or DUC purchases.
const chipIds=['stripe_payments','paypal','solana_pay','online_ordering',
 'kitchen_display','customer_display','doordash','uber_eats',
 'external_terminals','ai_website_generator'];
export default function ChipsProvisioningPanel(){
 const [merchantId,setMerchantId]=useState('');
 const [chipId,setChipId]=useState('kitchen_display');
 const [action,setAction]=useState('grant');
 const [confirm,setConfirm]=useState(false);
 const [busy,setBusy]=useState(false);
 const [result,setResult]=useState(null);
 async function submit(event){
  event.preventDefault();
  if(!confirm||busy)return;
  setBusy(true);setResult(null);
  try{
   const response=await fetch('/api/admin/chips/provision',{
    method:'POST',credentials:'include',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({merchant_id:merchantId.trim(),chip_id:chipId,action})
   });
   const data=await response.json();
   setResult({ok:response.ok,text:response.ok
    ?`Recorded ${action} for ${chipId} (${merchantId.trim()}). No feature activated.`
    :data.error||`Request failed (${response.status})`});
   if(response.ok)setConfirm(false);
  }catch(error){setResult({ok:false,text:'Network error. No success confirmed.'});}
  finally{setBusy(false);}
 }
 return <section aria-label="Manual Chips provisioning">
  <h2>Manual Chips provisioning</h2>
  <p>Platform administrators only. Changes internal records, not on-chain tokens or payment status.</p>
  <form onSubmit={submit}>
   <label>Merchant ID
    <input required maxLength={100} pattern="[A-Za-z0-9_-]+" value={merchantId}
     onChange={e=>{setMerchantId(e.target.value);setConfirm(false)}}/>
   </label>
   <label>Chip
    <select value={chipId} onChange={e=>{setChipId(e.target.value);setConfirm(false)}}>
     {chipIds.map(id=><option key={id} value={id}>{id.replaceAll('_',' ')}</option>)}
    </select>
   </label>
   <label>Action
    <select value={action} onChange={e=>{setAction(e.target.value);setConfirm(false)}}>
     <option value="grant">Grant internal entitlement</option>
     <option value="revoke">Revoke internal entitlement</option>
    </select>
   </label>
   <label><input type="checkbox" checked={confirm}
    onChange={e=>setConfirm(e.target.checked)}/>
    I confirm this merchant and manual entitlement change.</label>
   <button type="submit" disabled={!confirm||busy||!merchantId.trim()}>
    {busy?'Saving…':action==='grant'?'Record grant':'Record revocation'}
   </button>
  </form>
  {result&&<p role={result.ok?'status':'alert'}>{result.text}</p>}
 </section>;
}
