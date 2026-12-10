import {useEffect,useRef,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

export function attributionMatches(merchant){
 const status=merchant?.attribution_status;
 return status?.required===true&&status.verified===true
  &&status.verification_source==='administrator_recorded_north_confirmation'&&status.api_verified===false;
}

export default function NorthAttributionConfirmation({merchant,onConfirmed}){
 const [reference,setReference]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const active=useRef(true),saving=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const assignment=merchant.north_referral_assignment,config=merchant.config,confirmation=assignment?.manual_confirmation;
 const referred=merchant.attribution_status?.required===true||!!(merchant.ambassador_id||assignment?.ambassador_id),matches=attributionMatches(merchant);
 const canRecord=!!(merchant.status==='active'&&referred&&assignment?.ambassador_id&&assignment?.parent_agent_id&&assignment?.north_agent_id
  &&config?.mid&&config?.checkoutId&&config?.profileId&&config?.has_private_key&&config?.environment==='production'
  &&config?.certified&&config?.approvalReference&&config?.onboardingStatus==='approved'&&!config?.enabled);
 async function record(){
  if(!canRecord||!confirmed||!reference.trim()||saving.current||!active.current)return;
  saving.current=true;setBusy(true);setError('');setNotice('');
  try{
   const {data:result}=await openTILL.functions.invoke('recordNorthMerchantAttribution',{
    merchant_id:merchant.id,version:config.version,mid:config.mid,parent_agent_id:assignment.parent_agent_id,
    north_agent_id:assignment.north_agent_id,ambassador_id:assignment.ambassador_id,
    appsubmit_source:assignment.appsubmit_source||null,provider_reference:reference.trim(),confirmed:true
   });
   if(!active.current)return;
   if(result?.success!==true)throw new Error('North attribution confirmation could not be recorded');
   setNotice('North attribution confirmation recorded. This records the evidence you checked; it is not an automated North API verification.');
   try{await onConfirmed();}catch{if(active.current)setError('The confirmation was recorded, but the latest merchant settings could not be reloaded. Use Reload before enabling checkout.');}
  }catch(e){if(active.current)setError(e.response?.data?.error||e.message||'North attribution confirmation could not be recorded');}
  finally{saving.current=false;if(active.current)setBusy(false);}
 }
 if(!referred)return null;
 return <section className="rounded-xl border p-4 space-y-4">
  <h3 className="font-semibold">Confirm North referral attribution</h3>
  <p className="text-sm">Before enabling this referred merchant, obtain North’s confirmation that its MID is credited to the ambassador’s assigned AppSubmit profile or sub-agent under your main agency account. An application link alone does not confirm residual attribution.</p>
  {!assignment?<p className="text-sm rounded-lg bg-amber-50 text-amber-950 p-3">Request North onboarding for this merchant first to reserve the ambassador’s assignment.</p>:<>
   <dl className="grid sm:grid-cols-2 gap-3 text-sm">{[
    ['Merchant MID',config?.mid],['Ambassador ID',assignment.ambassador_id],['Main agent ID',assignment.parent_agent_id],
    ['Assigned North agent ID',assignment.north_agent_id],['AppSubmit source',assignment.appsubmit_source||'Legacy sub-agent assignment']
   ].map(([label,value])=><div key={label}><dt className="text-gray-600 dark:text-gray-300">{label}</dt><dd className="font-medium break-all">{value||'Not configured'}</dd></div>)}</dl>
   {confirmation&&<div className={`rounded-lg p-3 text-sm ${matches?'bg-green-50 text-green-950':'bg-amber-50 text-amber-950'}`}>
    <p className="font-medium">{matches?'Administrator-recorded North confirmation':'Saved confirmation no longer matches this configuration'}</p>
    <p>Reference: {confirmation.provider_reference}</p><p>Recorded: {confirmation.confirmed_at||'Date unavailable'}</p>
    <p>Not verified by the North API. Changed merchant or referral details require fresh confirmation.</p>
   </div>}
   {!canRecord&&!matches&&<p className="text-sm text-amber-800 dark:text-amber-200">Save the production MID, checkout/profile IDs, private key and North approval first. Keep live checkout disabled while recording attribution.</p>}
   {canRecord&&<fieldset disabled={busy} className="space-y-3">
    <label className="block text-sm font-medium" htmlFor={`north-attribution-${merchant.id}`}>North confirmation reference
     <Input id={`north-attribution-${merchant.id}`} value={reference} onChange={e=>setReference(e.target.value)} maxLength={250} placeholder="North ticket, email or report reference" autoComplete="off"/>
    </label>
    <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} className="mt-1"/>I checked North’s confirmation for the exact MID and assignment shown above.</label>
    <Button disabled={!confirmed||!reference.trim()||busy} onClick={record}>{busy?'Recording confirmation…':'Record North attribution confirmation'}</Button>
   </fieldset>}
  </>}
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  {notice&&<p role="status" className="text-green-800 dark:text-green-300">{notice}</p>}
 </section>;
}
