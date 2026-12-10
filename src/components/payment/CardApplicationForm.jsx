import {useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {validateApplication} from '../../../shared/card-gateway-policy';

const fields=[
 ['legal_name','Legal business name',true],['dba','Trading name / DBA'],['contact_name','Contact name',true],
 ['email','Business email',true,'email'],['phone','Phone',true,'tel'],['website','Website',false,'url'],
 ['address','Business street address'],['city','City',true],['state','State / region',true],['postal_code','Postal code'],['country','Country code',true],
 ['business_type','Business type',true],['monthly_volume','Estimated monthly card volume (USD)',false,'number'],['average_ticket','Average sale (USD)',false,'number'],
 ['locations','Number of locations',false,'number'],['terminals','Number of terminals',false,'number'],['current_provider','Current processor'],['terminal_model','Existing terminal make / model'],['requested_start','Preferred start date',false,'date'],
];
export const cardButton='rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 disabled:cursor-not-allowed';
export const cardPanel='rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
export function paymentError(e){return e.response?.data?.error||e.message||'The request could not be saved. Please try again.';}
export default function CardApplicationForm({provider='shift4',kind='merchant_processing',merchantId=null,application=null,onSubmitted,supportRequest=false}){
 const [details,setDetails]=useState(application?.details||{country:'US'}),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const dealer=kind==='ambassador_dealer',name=provider==='shift4'?'Shift4':'CardPointe';
 async function submit(e){e.preventDefault();setError('');setNotice('');setBusy(true);try{
   const b=validateApplication({provider,kind,merchant_id:merchantId,details,contact_consent:consent});
   const {data}=await openTILL.functions.invoke(application?'updateCardApplication':'submitCardApplication',application?{id:application.id,version:application.version,details:b.details,contact_consent:consent}:b);
   if(!data?.success)throw Error('Application could not be saved.');
   setNotice(data.already_submitted?'Your existing request is already in the review queue.':'Sent to Super Admin. Your referral attribution is attached automatically.');
   onSubmitted?.(data.application);
 }catch(e){setError(paymentError(e));}finally{setBusy(false);}}
 return <form onSubmit={submit} className="space-y-5">
  <div><h3 className="text-lg font-bold">{dealer?'Request Shift4 dealer / sub-agent signup':supportRequest?'Ask for Shift4 application help':provider==='shift4'?'Start a Shift4 merchant application':'Request a CardPointe terminal connection'}</h3><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{dealer?'Tell us about your business so Super Admin can coordinate your Shift4 partner application.':supportRequest?'Share the business details and support you need in the openTILL setup process. Submit the application itself in your Shift4 dealer portal.':'Provide the business and terminal details Super Admin needs to begin setup.'} Final underwriting, agreements and sensitive verification happen directly with {name}.</p></div>
  <div className="grid gap-4 sm:grid-cols-2">{fields.filter(([k])=>!dealer||!['monthly_volume','average_ticket','locations','terminals','current_provider','terminal_model'].includes(k)).map(([key,label,required,type='text'])=><label key={key} className="block text-sm font-medium">{label}{required?' *':''}<input required={!!required} type={type} value={details[key]||''} onChange={e=>setDetails(d=>({...d,[key]:key==='country'?e.target.value.toUpperCase():e.target.value}))} maxLength={key==='country'?2:key==='website'?500:254} min={type==='number'?'0':undefined} step={type==='number'?['locations','terminals'].includes(key)?'1':'0.01':undefined} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"/></label>)}</div>
  <p className="rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">Do not enter card numbers, bank details, Social Security / tax IDs, passwords or API keys. This form is an internal setup request, not a processing agreement or account approval.</p>
  <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} required className="mt-1 h-4 w-4"/><span>I have permission to share these business details and request contact from openTILL about {name} setup.</span></label>
  {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}{notice&&<p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">{notice}</p>}
  <button className={cardButton} disabled={busy||!consent}>{busy?'Sending…':application?'Send updated information':'Send to Super Admin'}</button>
 </form>;
}
