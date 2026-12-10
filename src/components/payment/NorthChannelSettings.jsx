import usePaymentGateways from '@/hooks/usePaymentGateways';
import {NorthBrand} from '@/components/payment/NorthLogo';
import {useEffect,useRef,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
export default function NorthChannelSettings({merchantId,admin=false,historyOnly=false}){
 const gateways=usePaymentGateways();
 const recordsOnly=historyOnly||(!admin&&!gateways.enabled('north'));
 return <NorthChannelSettingsForm key={`${merchantId || 'unlinked'}:${admin}:${recordsOnly}`} merchantId={merchantId} admin={admin} historyOnly={recordsOnly}/>;
}
function NorthChannelSettingsForm({merchantId,admin,historyOnly}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[agreements,setAgreements]=useState([]);
 const active=useRef(true),loadVersion=useRef(0),saving=useRef(false);
 async function load(){
  const version=++loadVersion.current;
  try{
   const r=historyOnly?{success:true}:(await openTILL.functions.invoke('getNorthChannels',{merchant_id:merchantId})).data;
   if(!active.current||version!==loadVersion.current)return false;
   if(r?.success!==true)throw new Error('North channels could not be loaded');
   setData(r);setError('');
   if(!admin){
    const {data:a}=await openTILL.functions.invoke('manageNorthRecurring',{merchant_id:merchantId,action:'list'});
    if(!active.current||version!==loadVersion.current)return false;
    setAgreements(Array.isArray(a?.agreements)?a.agreements:[]);
   }
   return true;
  }catch(e){if(active.current&&version===loadVersion.current)setError(e.response?.data?.error||e.message||'North channels could not be loaded');return false;}
 }
 useEffect(()=>{active.current=true;if(merchantId)load();return()=>{active.current=false;loadVersion.current++;};},[merchantId,admin]);
 async function save(){
  if(!admin||!data||!merchantId||saving.current||!active.current)return;
  saving.current=true;setBusy(true);setError('');setNotice('');
  try{
   const {data:result}=await openTILL.functions.invoke('saveNorthChannels',{
    merchant_id:merchantId,recurring_approved:data.recurring_approved===true,storage_approved:data.storage_approved===true,
    terminal_approved:false,terminal_device_id:data.terminal_device_id||'',
    approval_reference:data.approval_reference||''
   });
   if(!active.current)return;
   if(result?.success!==true)throw new Error('Could not save channel settings');
   const refreshed=await load();
   if(active.current)setNotice(refreshed?'North channel settings saved.':'North channel settings were saved, but the latest status could not be reloaded. Refresh before making another change.');
  }catch(e){if(active.current)setError(e.response?.data?.error||e.message||'Could not save channel settings');}
  finally{saving.current=false;if(active.current)setBusy(false);}
 }
 async function cancel(invoiceId){
  if(saving.current||!active.current)return;
  saving.current=true;setBusy(true);setError('');setNotice('');
  try{
   const {data:result}=await openTILL.functions.invoke('manageNorthRecurring',{merchant_id:merchantId,invoice_id:invoiceId,action:'cancel'});
   if(!active.current)return;
   if(result?.success!==true)throw new Error('Cancellation could not be recorded');
   const refreshed=await load();
   if(active.current)setNotice(refreshed?'Future recurring charges cancelled.':'Cancellation was recorded, but the latest status could not be reloaded. Refresh to check it.');
  }catch(e){if(active.current)setError(e.response?.data?.error||e.message||'Cancellation could not be recorded');}
  finally{saving.current=false;if(active.current)setBusy(false);}
 }
 return <section className="border rounded-xl p-4 space-y-4">
  <h3 className="text-lg font-semibold"><NorthBrand>{historyOnly?'Recurring authorizations':'Payment channels'}</NorthBrand></h3>
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {!data&&!error&&<p role="status">{merchantId?'Loading North channels…':'Select a merchant to view payment channels.'}</p>}
  {data&&<>
   {!historyOnly && <><div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
    {[
     ['Email invoice payments',data.email_invoices&&data.smtp_configured],
     ['Online card payments',data.online_payments],
     ['Automatic recurring billing',data.recurring_ready],
     ['In-person Ingenico SI Cloud',false]
    ].map(([label,ready])=><div key={label} className="border rounded p-3"><strong>{label}</strong><p>{label==='In-person Ingenico SI Cloud'?'Integration and terminal certification pending':ready?'Ready':'Awaiting configuration / North approval'}</p></div>)}
   </div>
   <p className="text-sm">{data.terminal_reason||'North in-person payments require the direct Ingenico SI Cloud integration and certification with a provisioned test terminal. The Embedded Checkout terminal bridge is not available for production.'}</p>
   <p className="text-xs">All card details stay with North. Recurring charges require explicit customer authorization of the fixed amount and interval, followed by card storage verification. Declines or uncertain responses pause billing; charges are not automatically retried.</p>
   {!admin&&!data.recurring_ready&&<p className="text-sm">{data.storage_reason||'Automatic recurring billing is awaiting separate card storage setup and North approval.'}</p>}
   {admin&&<fieldset disabled={busy} className="space-y-4">
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={data.recurring_approved===true} onChange={e=>setData({...data,recurring_approved:e.target.checked,...(!e.target.checked?{storage_approved:false}:{})})}/>North has approved recurring merchant-initiated token payments for this account</label>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={data.storage_approved===true} disabled={!data.recurring_approved||(data.storage_configuration_ready!==true&&data.storage_approved!==true)} onChange={e=>setData({...data,storage_approved:e.target.checked})}/>North has separately certified the $0.00 STORAGE enrollment for this account</label>
    <p className="text-sm" role="status">Card storage checkout: {data.storage_configuration_ready===true?'Dedicated Fields checkout configured':data.storage_reason||'A dedicated Fields checkout must be configured and certified for this merchant.'}</p>
    <p className="text-xs">Card storage requires a separate North Embedded Fields checkout for this merchant. Configure its merchant ID, checkout, profile and private key securely on the server using NORTH_STORAGE_CONFIG_FILE. Keep the existing Form checkout for online sales.</p>
    <p className="text-xs">Keep STORAGE approval off until customer-consented card storage passes sandbox testing and North approves it for this merchant. Online sales certification alone does not approve recurring enrollment.</p>
    {data.terminal_device_id&&<p className="text-sm">Previously recorded terminal device: <code>{data.terminal_device_id}</code>. This does not activate in-person payments.</p>}
    <label className="block text-sm">North recurring / STORAGE approval reference<Input value={data.approval_reference||''} onChange={e=>setData({...data,approval_reference:e.target.value})}/></label>
    <Button disabled={busy} onClick={save}>Save North channel settings</Button>
   </fieldset>}
   </>}
   {historyOnly&&!admin&&!agreements.length&&<p className="text-sm">No recurring authorizations are recorded for this merchant.</p>}
   {!admin&&agreements.length>0&&<div className="overflow-x-auto"><h4 className="font-semibold">Recurring authorizations</h4><table className="w-full text-sm text-left"><thead><tr><th>Invoice</th><th>Amount / frequency</th><th>State / next due</th><th>Action</th></tr></thead><tbody>{agreements.map(a=><tr key={a.invoice_id} className="border-t"><td className="p-2 text-xs">{a.invoice_id}</td><td className="p-2">${a.amount.toFixed(2)} / {a.frequency}</td><td className="p-2">{a.state}<br/>{a.next_due?.slice(0,10)||'—'}</td><td><Button variant="outline" size="sm" disabled={busy||a.state==='cancelled'} onClick={()=>cancel(a.invoice_id)}>Cancel future charges</Button></td></tr>)}</tbody></table></div>}
  </>}
 </section>;
}
